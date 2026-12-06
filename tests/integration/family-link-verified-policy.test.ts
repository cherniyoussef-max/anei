import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Client } from "pg";

const url =
  process.env.TEST_DATABASE_URL ??
  (process.env.NODE_ENV !== "production" ? "postgresql://anei:anei@127.0.0.1:5432/anei" : undefined);

async function withClient(run: (client: Client) => Promise<void>) {
  if (!url) return;
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await run(client);
  } finally {
    await client.end();
  }
}

async function seedUserWithPersona(
  client: Client,
  persona: "PARENT" | "STUDENT" | "SPECIALIST" | "ADMIN",
) {
  const userId = crypto.randomUUID();
  const email = `pol-${persona.toLowerCase()}-${userId}@example.test`;
  await client.query(
    `insert into "user" (id, name, email, email_verified, role, profile_type, created_at, updated_at)
     values ($1, $2, $3, true, $4, 'learner', now(), now())`,
    [userId, `Policy ${persona}`, email, persona === "ADMIN" ? "ADMIN" : "USER"],
  );
  if (persona !== "ADMIN") {
    await client.query(
      `insert into persona_membership (id, user_id, persona, status, is_primary, created_at, updated_at)
       values ($1, $2, $3, 'ACTIVE', true, now(), now())`,
      [crypto.randomUUID(), userId, persona],
    );
  }
  return { userId, email };
}

async function cleanupUsers(client: Client, userIds: string[]) {
  if (userIds.length === 0) return;
  await client.query(`delete from audit_logs where actor_user_id = any($1)`, [userIds]);
  await client.query(
    `delete from care_access_log where actor_user_id = any($1) or student_id = any($1)`,
    [userIds],
  );
  await client.query(`delete from care_message where sender_user_id = any($1)`, [userIds]);
  await client.query(`delete from care_conversation_participant where user_id = any($1)`, [userIds]);
  await client.query(
    `delete from care_conversation where specialist_user_id = any($1) or student_user_id = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from specialist_session_note where specialist_user_id = any($1) or student_id = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from care_document where uploaded_by_user_id = any($1) or student_id = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from specialist_student_assignment where specialist_user_id = any($1) or student_user_id = any($1) or created_by = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from parent_link_invitation where parent_user_id = any($1) or student_user_id = any($1) or intended_approver_user_id = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from parent_student_link where parent_user_id = any($1) or student_user_id = any($1) or created_by = any($1)`,
    [userIds],
  );
  await client.query(`delete from notifications where user_id = any($1)`, [userIds]);
  await client.query(`delete from enrollments where user_id = any($1)`, [userIds]);
  await client.query(`delete from persona_membership where user_id = any($1)`, [userIds]);
  await client.query(`delete from user_profile where user_id = any($1)`, [userIds]);
  await client.query(`delete from "user" where id = any($1)`, [userIds]);
}

test(
  "Phase 02 DB constraints: verification_status defaults to PENDING_APPROVAL and unverified ACTIVE or missing verified_at are rejected",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const parent = await seedUserWithPersona(client, "PARENT");
      const student = await seedUserWithPersona(client, "STUDENT");
      const student2 = await seedUserWithPersona(client, "STUDENT");

      try {
        // Default column behavior on insert omitting verification_status
        const pendingId = crypto.randomUUID();
        await client.query(
          `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, created_by, created_at, updated_at)
           values ($1, $2, $3, 'MOTHER', 'PENDING', 'EXISTING_ACCOUNT', $2, now(), now())`,
          [pendingId, parent.userId, student.userId],
        );
        const { rows: pendingRows } = await client.query<{ verification_status: string }>(
          `select verification_status from parent_student_link where id = $1`,
          [pendingId],
        );
        assert.equal(pendingRows[0]?.verification_status, "PENDING_APPROVAL");

        // Attempting to mark ACTIVE without a verified/legacy status must fail CHECK constraint
        await assert.rejects(
          client.query(
            `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, created_by, created_at, updated_at)
             values ($1, $2, $3, 'MOTHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'PENDING_APPROVAL', $2, now(), now())`,
            [crypto.randomUUID(), parent.userId, student2.userId],
          ),
          /parent_student_link_active_verification_check/,
        );

        // Attempting to mark VERIFIED_* without verified_at must fail CHECK constraint
        await assert.rejects(
          client.query(
            `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
             values ($1, $2, $3, 'MOTHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', null, $2, now(), now())`,
            [crypto.randomUUID(), parent.userId, student2.userId],
          ),
          /parent_student_link_verified_timestamp_check/,
        );

        // Existing/backfilled LEGACY_UNREVIEWED ACTIVE link with null verified_at remains valid
        const legacyId = crypto.randomUUID();
        await client.query(
          `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
           values ($1, $2, $3, 'MOTHER', 'ACTIVE', 'LEGACY_BACKFILL', 'LEGACY_UNREVIEWED', null, $2, now(), now())`,
          [legacyId, parent.userId, student2.userId],
        );
        const { rows: legacyRows } = await client.query<{ status: string; verification_status: string }>(
          `select status, verification_status from parent_student_link where id = $1`,
          [legacyId],
        );
        assert.equal(legacyRows[0]?.status, "ACTIVE");
        assert.equal(legacyRows[0]?.verification_status, "LEGACY_UNREVIEWED");
      } finally {
        await cleanupUsers(client, [parent.userId, student.userId, student2.userId]);
      }
    });
  },
);

test(
  "Phase 02 policy: LEGACY_UNREVIEWED preserves existing portal/care/messaging access while verified links are required for NEW specialist requests and AI progress tool",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const {
        hasActiveParentLink,
        hasVerifiedParentLink,
        canParentAccessStudent,
        canParentAccessStudentWithVerifiedLink,
        getLinkedStudentsForParent,
        getLinkedStudentsProgressForParent,
        getActiveLinkedParentIds,
        getStudentFamilyAccessOverview,
      } = await import("../../src/server/queries/relationships");
      const {
        getChildCareTeam,
        getSharedNotesForChild,
        getSharedDocumentsForChild,
        getParentAllChildrenCareSummary,
      } = await import("../../src/server/queries/care-notes-documents");
      const { authorizeCareDocumentDownload } = await import(
        "../../src/server/services/care-notes-documents"
      );
      const { getParentCareRequests } = await import("../../src/server/queries/care-relationships");
      const { requestCareRelationship } = await import("../../src/server/services/care-relationships");
      const { sendCareMessage } = await import("../../src/server/services/care-messaging");
      const { getToolRegistry } = await import("../../src/server/tools/registry");

      const legacyParent = await seedUserWithPersona(client, "PARENT");
      const verifiedParent = await seedUserWithPersona(client, "PARENT");
      const student = await seedUserWithPersona(client, "STUDENT");
      const verifiedStudent = await seedUserWithPersona(client, "STUDENT");
      const existingSpecialist = await seedUserWithPersona(client, "SPECIALIST");
      const newSpecialist = await seedUserWithPersona(client, "SPECIALIST");

      const courseId = crypto.randomUUID();
      const orgId = crypto.randomUUID();

      try {
        // Seed course + enrollment for student so progress query + AI tool both have real data
        await client.query(
          `insert into organization (id, name, slug, status, created_at, updated_at)
           values ($1, 'Policy Org', $2, 'ACTIVE', now(), now())`,
          [orgId, `policy-org-${orgId}`],
        );
        await client.query(
          `insert into courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
             category, level, mode, trainer_name, duration_minutes, price_millimes, objectives, published, created_at, updated_at)
           values ($1, $2, 'Cours Politique', 'درس السياسة', 'sum fr', 'sum ar', 'Desc FR', 'Desc AR',
             'inclusion', 'beginner', 'online', 'Trainer', 30, 0, '{"fr":[],"ar":[]}', true, now(), now())`,
          [courseId, `policy-course-${courseId}`],
        );
        await client.query(
          `insert into enrollments (id, user_id, course_id, status, progress_percent, source, enrolled_at)
           values ($1, $2, $3, 'active', 65, 'ORGANIZATION', now())`,
          [crypto.randomUUID(), student.userId, courseId],
        );
        await client.query(
          `insert into enrollments (id, user_id, course_id, status, progress_percent, source, enrolled_at)
           values ($1, $2, $3, 'active', 80, 'ORGANIZATION', now())`,
          [crypto.randomUUID(), verifiedStudent.userId, courseId],
        );

        // 1. Seed LEGACY_UNREVIEWED link + existing specialist care team/conversation/note/doc
        const legacyLinkId = crypto.randomUUID();
        await client.query(
          `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
           values ($1, $2, $3, 'MOTHER', 'ACTIVE', 'LEGACY_BACKFILL', 'LEGACY_UNREVIEWED', null, $2, now(), now())`,
          [legacyLinkId, legacyParent.userId, student.userId],
        );

        // 2. Seed VERIFIED_BY_STUDENT link on separate child
        const verifiedLinkId = crypto.randomUUID();
        await client.query(
          `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
           values ($1, $2, $3, 'FATHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $3, now(), now())`,
          [verifiedLinkId, verifiedParent.userId, verifiedStudent.userId],
        );

        const assignmentId = crypto.randomUUID();
        await client.query(
          `insert into specialist_student_assignment (id, specialist_user_id, student_user_id, requested_by_user_id, status, consent_accepted_at, consent_version, start_date, created_by, created_at, updated_at)
           values ($1, $2, $3, $4, 'ACTIVE', now(), 'v1.0', now(), $4, now(), now())`,
          [assignmentId, existingSpecialist.userId, student.userId, legacyParent.userId],
        );
        const convId = crypto.randomUUID();
        await client.query(
          `insert into care_conversation (id, specialist_user_id, student_user_id, care_relationship_id, status, created_at, updated_at)
           values ($1, $2, $3, $4, 'OPEN', now(), now())`,
          [convId, existingSpecialist.userId, student.userId, assignmentId],
        );
        await client.query(
          `insert into care_conversation_participant (id, conversation_id, user_id, role, created_at)
           values ($1, $2, $3, 'PARENT', now()), ($4, $2, $5, 'SPECIALIST', now())`,
          [crypto.randomUUID(), convId, legacyParent.userId, crypto.randomUUID(), existingSpecialist.userId],
        );
        await client.query(
          `insert into specialist_session_note (id, assignment_id, specialist_user_id, student_id, title, content, visibility, session_date, is_addendum, created_at, updated_at)
           values ($1, $2, $3, $4, 'Note Legacy', 'Observation existante.', 'SHARED', now(), false, now(), now())`,
          [crypto.randomUUID(), assignmentId, existingSpecialist.userId, student.userId],
        );
        const docId = crypto.randomUUID();
        await client.query(
          `insert into care_document (id, assignment_id, student_id, uploaded_by_user_id, file_name, object_key, mime_type, size_bytes, title, document_type, visibility, created_at)
           values ($1, $2, $3, $4, 'legacy.pdf', $5, 'application/pdf', 120, 'Bilan Legacy', 'ASSESSMENT', 'SHARED', now())`,
          [docId, assignmentId, student.userId, existingSpecialist.userId, `care/${student.userId}/legacy.pdf`],
        );

        // --- Preserved access for LEGACY_UNREVIEWED ---
        assert.equal(await hasActiveParentLink(legacyParent.userId, student.userId), true);
        assert.equal(await canParentAccessStudent(legacyParent.userId, student.userId), true);
        assert.deepEqual(await getActiveLinkedParentIds(student.userId), [legacyParent.userId]);
        assert.equal((await getLinkedStudentsForParent(legacyParent.userId)).length, 1);
        assert.equal((await getLinkedStudentsProgressForParent(legacyParent.userId)).length, 1);
        assert.equal((await getStudentFamilyAccessOverview(student.userId)).activeGuardians.length, 1);
        assert.equal((await getParentAllChildrenCareSummary(legacyParent.userId)).length, 1);
        assert.equal((await getParentCareRequests(legacyParent.userId)).length, 1);
        assert.equal((await getChildCareTeam(student.userId, legacyParent.userId))?.length, 1);
        assert.equal((await getSharedNotesForChild(student.userId, legacyParent.userId))?.length, 1);
        assert.equal((await getSharedDocumentsForChild(student.userId, legacyParent.userId))?.length, 1);
        const dl = await authorizeCareDocumentDownload(legacyParent.userId, docId);
        assert.equal(dl.kind, "ok");
        const msgRes = await sendCareMessage({
          callerUserId: legacyParent.userId,
          conversationId: convId,
          content: "Suivi existant maintenu.",
        });
        assert.equal(msgRes.kind, "ok");

        // --- Denied NEW child-data access for LEGACY_UNREVIEWED ---
        assert.equal(await hasVerifiedParentLink(legacyParent.userId, student.userId), false);
        assert.equal(
          await canParentAccessStudentWithVerifiedLink(legacyParent.userId, student.userId),
          false,
        );

        const newCareReqLegacy = await requestCareRelationship({
          parentUserId: legacyParent.userId,
          specialistUserId: newSpecialist.userId,
          studentUserId: student.userId,
          consentAccepted: true,
          requestMessage: "Nouveau spécialiste demandé sur lien historique",
        });
        assert.equal(newCareReqLegacy.kind, "verification_required");

        // AI tool get_student_progress denies LEGACY_UNREVIEWED parent
        const legacyTools = await getToolRegistry().getAllowedTools({
          userId: legacyParent.userId,
          locale: "fr",
          requestId: crypto.randomUUID(),
          organizationId: orgId,
        });
        const legacyProgressTool = legacyTools.find((t) => t.name === "get_student_progress");
        assert.ok(legacyProgressTool);
        await assert.rejects(
          legacyProgressTool.execute(
            { userId: student.userId },
            {
              userId: legacyParent.userId,
              locale: "fr",
              requestId: crypto.randomUUID(),
              organizationId: orgId,
            },
          ),
          /Authorization failed: No self\/relationship\/teacher entitlement/i,
        );

        // --- Allowed NEW child-data access for VERIFIED_BY_STUDENT ---
        assert.equal(await hasVerifiedParentLink(verifiedParent.userId, verifiedStudent.userId), true);
        assert.equal(
          await canParentAccessStudentWithVerifiedLink(verifiedParent.userId, verifiedStudent.userId),
          true,
        );
        const newCareReqVerified = await requestCareRelationship({
          parentUserId: verifiedParent.userId,
          specialistUserId: newSpecialist.userId,
          studentUserId: verifiedStudent.userId,
          consentAccepted: true,
          requestMessage: "Demande autorisée avec lien vérifié",
        });
        assert.equal(newCareReqVerified.kind, "ok");

        const verifiedTools = await getToolRegistry().getAllowedTools({
          userId: verifiedParent.userId,
          locale: "fr",
          requestId: crypto.randomUUID(),
          organizationId: orgId,
        });
        const verifiedProgressTool = verifiedTools.find((t) => t.name === "get_student_progress");
        assert.ok(verifiedProgressTool);
        const aiResult = (await verifiedProgressTool.execute(
          { userId: verifiedStudent.userId },
          {
            userId: verifiedParent.userId,
            locale: "fr",
            requestId: crypto.randomUUID(),
            organizationId: orgId,
          },
        )) as { courses: Array<{ courseId: string }> };
        assert.equal(aiResult.courses.length, 1);
      } finally {
        await cleanupUsers(client, [
          legacyParent.userId,
          verifiedParent.userId,
          student.userId,
          verifiedStudent.userId,
          existingSpecialist.userId,
          newSpecialist.userId,
        ]);
        await client.query(`delete from courses where id = $1`, [courseId]);
        await client.query(`delete from organization where id = $1`, [orgId]);
      }
    });
  },
);

test(
  "Phase 02 admin parent link transitions require active personas and acquire family pair lock",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const { createParentStudentLink, setParentStudentLinkStatus } = await import(
        "../../src/server/services/relationships"
      );

      const admin = await seedUserWithPersona(client, "ADMIN");
      const parent = await seedUserWithPersona(client, "PARENT");
      const student = await seedUserWithPersona(client, "STUDENT");

      try {
        const created = await createParentStudentLink(admin.userId, parent.userId, student.userId, "GUARDIAN");
        assert.equal(created.kind, "ok");
        const linkId = created.id;

        // Deactivate STUDENT persona before admin tries to activate the link
        await client.query(
          `update persona_membership set status = 'SUSPENDED' where user_id = $1 and persona = 'STUDENT'`,
          [student.userId],
        );
        const blocked = await setParentStudentLinkStatus(admin.userId, linkId, "ACTIVE");
        assert.equal(blocked.kind, "invalid_persona");

        // Restore STUDENT persona -> admin activation succeeds with VERIFIED_BY_ADMIN + verified_at
        await client.query(
          `update persona_membership set status = 'ACTIVE' where user_id = $1 and persona = 'STUDENT'`,
          [student.userId],
        );
        const activated = await setParentStudentLinkStatus(admin.userId, linkId, "ACTIVE");
        assert.equal(activated.kind, "ok");

        const { rows } = await client.query<{
          status: string;
          verification_status: string;
          verified_at: Date | null;
        }>(
          `select status, verification_status, verified_at from parent_student_link where id = $1`,
          [linkId],
        );
        assert.equal(rows[0]?.status, "ACTIVE");
        assert.equal(rows[0]?.verification_status, "VERIFIED_BY_ADMIN");
        assert.ok(rows[0]?.verified_at instanceof Date);
      } finally {
        await cleanupUsers(client, [admin.userId, parent.userId, student.userId]);
      }
    });
  },
);
