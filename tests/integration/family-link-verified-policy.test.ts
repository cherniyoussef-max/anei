import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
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
  persona: "PARENT" | "STUDENT" | "SPECIALIST" | "AVS" | "ADMIN",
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
    `delete from appointment where assigned_to_user_id = any($1) or created_by_user_id = any($1) or student_user_id = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from crm_contact where linked_user_id = any($1) or created_by_user_id = any($1)`,
    [userIds],
  );
  await client.query(`delete from organization_membership where user_id = any($1)`, [userIds]);
  await client.query(
    `delete from avs_student_assignment where avs_user_id = any($1) or student_user_id = any($1) or created_by = any($1)`,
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
          `insert into specialist_student_assignment (id, specialist_user_id, student_user_id, requested_by_user_id, status, requires_verified_parent, consent_accepted_at, consent_version, start_date, created_by, created_at, updated_at)
           values ($1, $2, $3, $4, 'ACTIVE', false, now(), 'v1.0', now(), $4, now(), now())`,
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

test(
  "Phase 02 same-child isolation: verified guardian's new care relationship excludes co-linked LEGACY_UNREVIEWED guardian across conversation, request history, notes, docs, and notifications while preserving legacy access",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const {
        getCareRelationshipById,
        getParentCareRequests,
      } = await import("../../src/server/queries/care-relationships");
      const {
        getChildCareTeam,
        getSharedNotesForChild,
        getSharedDocumentsForChild,
        getParentAllChildrenCareSummary,
      } = await import("../../src/server/queries/care-notes-documents");
      const {
        createSessionNote,
        createNoteAddendum,
        registerCareDocument,
        authorizeCareDocumentDownload,
      } = await import("../../src/server/services/care-notes-documents");
      const {
        requestCareRelationship,
        acceptCareRelationship,
      } = await import("../../src/server/services/care-relationships");
      const { sendCareMessage } = await import("../../src/server/services/care-messaging");
      const { getCareConversationsForUser, getCareMessages } = await import(
        "../../src/server/queries/care-messaging"
      );
      const { resolveCareConversationAccess } = await import("../../src/server/queries/relationships");

      const legacyGuardian = await seedUserWithPersona(client, "PARENT");
      const verifiedGuardian = await seedUserWithPersona(client, "PARENT");
      const child = await seedUserWithPersona(client, "STUDENT");
      const oldSpecialist = await seedUserWithPersona(client, "SPECIALIST");
      const newSpecialist = await seedUserWithPersona(client, "SPECIALIST");

      try {
        // Co-linked guardians on the SAME child
        await client.query(
          `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
           values ($1, $2, $3, 'MOTHER', 'ACTIVE', 'LEGACY_BACKFILL', 'LEGACY_UNREVIEWED', null, $2, now(), now()),
                  ($4, $5, $3, 'FATHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $3, now(), now())`,
          [
            crypto.randomUUID(),
            legacyGuardian.userId,
            child.userId,
            crypto.randomUUID(),
            verifiedGuardian.userId,
          ],
        );

        // Established pre-policy care relationship (requires_verified_parent = false)
        const oldAssignmentId = crypto.randomUUID();
        await client.query(
          `insert into specialist_student_assignment (id, specialist_user_id, student_user_id, requested_by_user_id, status, requires_verified_parent, consent_accepted_at, consent_version, start_date, created_by, created_at, updated_at)
           values ($1, $2, $3, $4, 'ACTIVE', false, now(), 'v1.0', now(), $4, now(), now())`,
          [oldAssignmentId, oldSpecialist.userId, child.userId, legacyGuardian.userId],
        );
        const oldConvId = crypto.randomUUID();
        await client.query(
          `insert into care_conversation (id, specialist_user_id, student_user_id, care_relationship_id, status, created_at, updated_at)
           values ($1, $2, $3, $4, 'OPEN', now(), now())`,
          [oldConvId, oldSpecialist.userId, child.userId, oldAssignmentId],
        );
        await client.query(
          `insert into care_conversation_participant (id, conversation_id, user_id, role, created_at)
           values ($1, $2, $3, 'PARENT', now()), ($4, $2, $5, 'SPECIALIST', now())`,
          [crypto.randomUUID(), oldConvId, legacyGuardian.userId, crypto.randomUUID(), oldSpecialist.userId],
        );
        await client.query(
          `insert into specialist_session_note (id, assignment_id, specialist_user_id, student_id, title, content, visibility, session_date, is_addendum, created_at, updated_at)
           values ($1, $2, $3, $4, 'Note établie', 'Observation établie.', 'SHARED', now(), false, now(), now())`,
          [crypto.randomUUID(), oldAssignmentId, oldSpecialist.userId, child.userId],
        );
        const oldDocId = crypto.randomUUID();
        await client.query(
          `insert into care_document (id, assignment_id, student_id, uploaded_by_user_id, file_name, object_key, mime_type, size_bytes, title, document_type, visibility, created_at)
           values ($1, $2, $3, $4, 'established.pdf', $5, 'application/pdf', 120, 'Bilan établi', 'ASSESSMENT', 'SHARED', now())`,
          [oldDocId, oldAssignmentId, child.userId, oldSpecialist.userId, `care/${child.userId}/old.pdf`],
        );

        // Verified guardian creates a NEW care relationship
        const reqRes = await requestCareRelationship({
          parentUserId: verifiedGuardian.userId,
          specialistUserId: newSpecialist.userId,
          studentUserId: child.userId,
          consentAccepted: true,
          requestMessage: "Suivi vérifié exclusif",
        });
        assert.equal(reqRes.kind, "ok");
        const newAssignmentId = reqRes.id;

        // Before acceptance: legacy guardian must NOT see the pending request in history
        const legacyReqsPending = await getParentCareRequests(legacyGuardian.userId);
        assert.deepEqual(legacyReqsPending.map((r) => r.id), [oldAssignmentId]);
        assert.equal(await getCareRelationshipById(legacyGuardian.userId, newAssignmentId), null);

        const verifiedReqsPending = await getParentCareRequests(verifiedGuardian.userId);
        assert.equal(verifiedReqsPending.some((r) => r.id === newAssignmentId), true);

        // Specialist accepts -> only verifiedGuardian enters care_conversation_participant
        const acceptRes = await acceptCareRelationship(newSpecialist.userId, newAssignmentId);
        assert.equal(acceptRes.kind, "ok");
        const newConvId = acceptRes.conversationId;

        const { rows: newParticipants } = await client.query<{ user_id: string }>(
          `select user_id from care_conversation_participant where conversation_id = $1`,
          [newConvId],
        );
        assert.equal(newParticipants.some((p) => p.user_id === verifiedGuardian.userId), true);
        assert.equal(newParticipants.some((p) => p.user_id === newSpecialist.userId), true);
        assert.equal(newParticipants.some((p) => p.user_id === legacyGuardian.userId), false);

        // New conversation messages, SHARED note, addendum, and SHARED document on new assignment
        const msgOnNew = await sendCareMessage({
          callerUserId: newSpecialist.userId,
          conversationId: newConvId,
          content: "Message privé à l'espace vérifié.",
        });
        assert.equal(msgOnNew.kind, "ok");

        const noteOnNew = await createSessionNote(newSpecialist.userId, {
          assignmentId: newAssignmentId,
          title: "Note Nouvelle Relation",
          content: "Contenu confidentiel vérifié.",
          visibility: "SHARED",
          sessionDate: new Date(),
        });
        assert.equal(noteOnNew.kind, "ok");

        const addendumOnNew = await createNoteAddendum(newSpecialist.userId, {
          parentNoteId: noteOnNew.id,
          content: "Addendum confidentiel vérifié.",
        });
        assert.equal(addendumOnNew.kind, "ok");

        const docOnNew = await registerCareDocument(newSpecialist.userId, {
          assignmentId: newAssignmentId,
          fileName: "nouveau-bilan.pdf",
          objectKey: `care/${child.userId}/new.pdf`,
          mimeType: "application/pdf",
          sizeBytes: 256,
          title: "Nouveau Bilan",
          documentType: "ASSESSMENT",
          visibility: "SHARED",
        });
        assert.equal(docOnNew.kind, "ok");
        const newDocId = docOnNew.id;

        // Legacy guardian EXCLUDED from EVERY surface attached to newAssignmentId
        assert.deepEqual(
          (await getParentCareRequests(legacyGuardian.userId)).map((r) => r.id),
          [oldAssignmentId],
        );
        assert.deepEqual(
          (await getChildCareTeam(child.userId, legacyGuardian.userId))?.map((m) => m.assignmentId),
          [oldAssignmentId],
        );
        assert.equal(
          (await getParentAllChildrenCareSummary(legacyGuardian.userId))[0]?.careTeam.length,
          1,
        );
        assert.deepEqual(
          (await getCareConversationsForUser(legacyGuardian.userId)).map((c) => c.id),
          [oldConvId],
        );
        assert.equal(
          (await resolveCareConversationAccess(legacyGuardian.userId, newConvId)).allowed,
          false,
        );
        assert.equal(await getCareMessages(legacyGuardian.userId, newConvId), null);
        assert.equal(
          (
            await sendCareMessage({
              callerUserId: legacyGuardian.userId,
              conversationId: newConvId,
              content: "Tentative non autorisée",
            })
          ).kind,
          "forbidden",
        );
        assert.deepEqual(
          (await getSharedNotesForChild(child.userId, legacyGuardian.userId))?.map((n) => n.title),
          ["Note établie"],
        );
        assert.deepEqual(
          (await getSharedDocumentsForChild(child.userId, legacyGuardian.userId))?.map((d) => d.id),
          [oldDocId],
        );
        assert.equal(
          (await authorizeCareDocumentDownload(legacyGuardian.userId, newDocId)).kind,
          "forbidden",
        );

        // Zero notifications delivered to legacyGuardian from newAssignmentId actions
        const { rows: legacyNotifs } = await client.query<{ type: string }>(
          `select type from notifications where user_id = $1`,
          [legacyGuardian.userId],
        );
        assert.equal(legacyNotifs.length, 0);

        // Legacy guardian RETAINS established access on oldConvId/oldDocId/oldAssignmentId
        assert.equal(
          (await resolveCareConversationAccess(legacyGuardian.userId, oldConvId)).allowed,
          true,
        );
        assert.ok(await getCareMessages(legacyGuardian.userId, oldConvId));
        assert.equal(
          (
            await sendCareMessage({
              callerUserId: legacyGuardian.userId,
              conversationId: oldConvId,
              content: "Participation historique préservée",
            })
          ).kind,
          "ok",
        );
        assert.equal((await authorizeCareDocumentDownload(legacyGuardian.userId, oldDocId)).kind, "ok");

        // Verified guardian receives notifications & accesses both
        const { rows: verifiedNotifs } = await client.query<{ type: string }>(
          `select type from notifications where user_id = $1`,
          [verifiedGuardian.userId],
        );
        assert.ok(verifiedNotifs.length >= 4);
        assert.equal((await authorizeCareDocumentDownload(verifiedGuardian.userId, newDocId)).kind, "ok");
        assert.equal(
          (await getSharedNotesForChild(child.userId, verifiedGuardian.userId))?.length,
          3,
        );
        assert.equal(
          (await getSharedDocumentsForChild(child.userId, verifiedGuardian.userId))?.length,
          2,
        );
      } finally {
        await cleanupUsers(client, [
          legacyGuardian.userId,
          verifiedGuardian.userId,
          child.userId,
          oldSpecialist.userId,
          newSpecialist.userId,
        ]);
      }
    });
  },
);

test(
  "Phase 02 acceptance revalidation & revocation coordination: revocation before or during specialist acceptance prevents active assignment or conversation creation",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const { requestCareRelationship, acceptCareRelationship } = await import(
        "../../src/server/services/care-relationships"
      );
      const { revokeParentStudentLink } = await import("../../src/server/services/relationships");
      const { sendCareMessage } = await import("../../src/server/services/care-messaging");

      const parent = await seedUserWithPersona(client, "PARENT");
      const child = await seedUserWithPersona(client, "STUDENT");
      const spec1 = await seedUserWithPersona(client, "SPECIALIST");
      const spec2 = await seedUserWithPersona(client, "SPECIALIST");
      const spec3 = await seedUserWithPersona(client, "SPECIALIST");

      try {
        // 1. Revocation BEFORE specialist acceptance -> pending request transitions to CANCELLED
        const link1Id = crypto.randomUUID();
        await client.query(
          `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
           values ($1, $2, $3, 'MOTHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $3, now(), now())`,
          [link1Id, parent.userId, child.userId],
        );

        const req1 = await requestCareRelationship({
          parentUserId: parent.userId,
          specialistUserId: spec1.userId,
          studentUserId: child.userId,
          consentAccepted: true,
        });
        assert.equal(req1.kind, "ok");

        const revRes = await revokeParentStudentLink({ actorUserId: child.userId, linkId: link1Id });
        assert.equal(revRes.kind, "ok");

        const { rows: afterRevokeRows } = await client.query<{ status: string; end_reason: string | null }>(
          `select status, end_reason from specialist_student_assignment where id = $1`,
          [req1.id],
        );
        assert.equal(afterRevokeRows[0]?.status, "CANCELLED");
        assert.equal(afterRevokeRows[0]?.end_reason, "FAMILY_AUTHORIZATION_REVOKED");

        const acceptRevoked = await acceptCareRelationship(spec1.userId, req1.id);
        assert.equal(acceptRevoked.kind, "authorization_invalidated");

        const { rows: convAfterRevoke } = await client.query(
          `select id from care_conversation where care_relationship_id = $1`,
          [req1.id],
        );
        assert.equal(convAfterRevoke.length, 0);

        // 2. Inactive PARENT persona BEFORE specialist acceptance -> acceptance cancels PENDING request
        const link2Id = crypto.randomUUID();
        await client.query(
          `update parent_student_link set id = $1, status = 'ACTIVE', verification_status = 'VERIFIED_BY_STUDENT', verified_at = now(), revoked_at = null, revoked_by_user_id = null where id = $2`,
          [link2Id, link1Id],
        );
        const req2 = await requestCareRelationship({
          parentUserId: parent.userId,
          specialistUserId: spec2.userId,
          studentUserId: child.userId,
          consentAccepted: true,
        });
        assert.equal(req2.kind, "ok");

        await client.query(
          `update persona_membership set status = 'SUSPENDED' where user_id = $1 and persona = 'PARENT'`,
          [parent.userId],
        );
        const acceptInvalidPersona = await acceptCareRelationship(spec2.userId, req2.id);
        assert.equal(acceptInvalidPersona.kind, "authorization_invalidated");

        const { rows: afterInvalidRows } = await client.query<{ status: string; end_reason: string | null }>(
          `select status, end_reason from specialist_student_assignment where id = $1`,
          [req2.id],
        );
        assert.equal(afterInvalidRows[0]?.status, "CANCELLED");
        assert.equal(afterInvalidRows[0]?.end_reason, "GUARDIAN_AUTHORIZATION_INVALID");

        const { rows: convAfterInvalid } = await client.query(
          `select id from care_conversation where care_relationship_id = $1`,
          [req2.id],
        );
        assert.equal(convAfterInvalid.length, 0);

        // 3. Concurrent race DURING acceptance: overlapping revokeParentStudentLink + acceptCareRelationship
        await client.query(
          `update persona_membership set status = 'ACTIVE' where user_id = $1 and persona = 'PARENT'`,
          [parent.userId],
        );
        for (let attempt = 0; attempt < 5; attempt++) {
          const raceLinkId = crypto.randomUUID();
          await client.query(
            `update parent_student_link set id = $1, status = 'ACTIVE', verification_status = 'VERIFIED_BY_STUDENT', verified_at = now(), revoked_at = null, revoked_by_user_id = null where parent_user_id = $2 and student_user_id = $3`,
            [raceLinkId, parent.userId, child.userId],
          );
          const raceReq = await requestCareRelationship({
            parentUserId: parent.userId,
            specialistUserId: spec3.userId,
            studentUserId: child.userId,
            consentAccepted: true,
          });
          assert.equal(raceReq.kind, "ok");

          const [revokeOutcome, acceptOutcome] = await Promise.all([
            revokeParentStudentLink({ actorUserId: child.userId, linkId: raceLinkId }),
            acceptCareRelationship(spec3.userId, raceReq.id),
          ]);
          assert.equal(revokeOutcome.kind, "ok");

          const { rows: raceAssign } = await client.query<{ status: string }>(
            `select status from specialist_student_assignment where id = $1`,
            [raceReq.id],
          );
          const { rows: raceConvs } = await client.query<{ id: string }>(
            `select id from care_conversation where care_relationship_id = $1`,
            [raceReq.id],
          );

          if (acceptOutcome.kind === "authorization_invalidated") {
            assert.equal(raceAssign[0]?.status, "CANCELLED");
            assert.equal(raceConvs.length, 0);
          } else {
            assert.equal(acceptOutcome.kind, "ok");
            assert.equal(raceAssign[0]?.status, "ACTIVE");
            assert.equal(raceConvs.length, 1);
            // Revocation already committed on the link, so the parent cannot write to that conversation
            const postRaceSend = await sendCareMessage({
              callerUserId: parent.userId,
              conversationId: acceptOutcome.conversationId,
              content: "Blocked after concurrent revocation",
            });
            assert.equal(postRaceSend.kind, "forbidden");

            await client.query(
              `delete from care_conversation_participant where conversation_id = $1`,
              [acceptOutcome.conversationId],
            );
            await client.query(
              `delete from care_conversation where id = $1`,
              [acceptOutcome.conversationId],
            );
          }
          await client.query(
            `delete from specialist_student_assignment where id = $1`,
            [raceReq.id],
          );
        }
      } finally {
        await cleanupUsers(client, [parent.userId, child.userId, spec1.userId, spec2.userId, spec3.userId]);
      }
    });
  },
);

test(
  "Phase 02 AI student progress check: verified family link with inactive PARENT persona is denied",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const { canParentAccessStudentWithVerifiedLink } = await import(
        "../../src/server/queries/relationships"
      );
      const { getToolRegistry } = await import("../../src/server/tools/registry");

      const parent = await seedUserWithPersona(client, "PARENT");
      const student = await seedUserWithPersona(client, "STUDENT");
      const orgId = crypto.randomUUID();
      const courseId = crypto.randomUUID();

      try {
        await client.query(
          `insert into organization (id, name, slug, status, created_at, updated_at)
           values ($1, 'AI Persona Org', $2, 'ACTIVE', now(), now())`,
          [orgId, `ai-persona-org-${orgId}`],
        );
        await client.query(
          `insert into courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
             category, level, mode, trainer_name, duration_minutes, price_millimes, objectives, published, created_at, updated_at)
           values ($1, $2, 'Cours AI', 'درس الذكاء', 'sum fr', 'sum ar', 'Desc FR', 'Desc AR',
             'inclusion', 'beginner', 'online', 'Trainer', 30, 0, '{"fr":[],"ar":[]}', true, now(), now())`,
          [courseId, `ai-persona-course-${courseId}`],
        );
        await client.query(
          `insert into enrollments (id, user_id, course_id, status, progress_percent, source, enrolled_at)
           values ($1, $2, $3, 'active', 50, 'ORGANIZATION', now())`,
          [crypto.randomUUID(), student.userId, courseId],
        );
        await client.query(
          `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
           values ($1, $2, $3, 'FATHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $3, now(), now())`,
          [crypto.randomUUID(), parent.userId, student.userId],
        );

        // Active PARENT persona + verified link -> allowed
        assert.equal(await canParentAccessStudentWithVerifiedLink(parent.userId, student.userId), true);

        // Suspend PARENT persona while keeping parent_student_link ACTIVE + VERIFIED_BY_STUDENT
        await client.query(
          `update persona_membership set status = 'SUSPENDED' where user_id = $1 and persona = 'PARENT'`,
          [parent.userId],
        );
        assert.equal(await canParentAccessStudentWithVerifiedLink(parent.userId, student.userId), false);

        const tools = await getToolRegistry().getAllowedTools({
          userId: parent.userId,
          locale: "fr",
          requestId: crypto.randomUUID(),
          organizationId: orgId,
        });
        const progressTool = tools.find((t) => t.name === "get_student_progress");
        assert.ok(progressTool);
        await assert.rejects(
          progressTool.execute(
            { userId: student.userId },
            {
              userId: parent.userId,
              locale: "fr",
              requestId: crypto.randomUUID(),
              organizationId: orgId,
            },
          ),
          /Authorization failed: No self\/relationship\/teacher entitlement/i,
        );
      } finally {
        await cleanupUsers(client, [parent.userId, student.userId]);
        await client.query(`delete from courses where id = $1`, [courseId]);
        await client.query(`delete from organization where id = $1`, [orgId]);
      }
    });
  },
);

async function waitForFamilyPairLockWaiters(
  observerClient: Client,
  parentUserId: string,
  studentUserId: string,
  expectedWaiters: number,
) {
  const lockKey = `${parentUserId}:${studentUserId}`;
  for (let i = 0; i < 80; i++) {
    const { rows } = await observerClient.query<{ waiters: number }>(
      `select count(*)::int as waiters
       from pg_locks
       where locktype = 'advisory'
         and objsubid = 2
         and classid = hashtext('family-pair')::bit(32)::int::oid
         and objid = hashtext($1)::bit(32)::int::oid
         and granted = false`,
      [lockKey],
    );
    if ((rows[0]?.waiters ?? 0) >= expectedWaiters) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error(
    `Timed out waiting for ${expectedWaiters} advisory lock waiter(s) on ${lockKey}`,
  );
}

test(
  "Phase 02 atomic accept vs decline competition: deterministic overlap test for BOTH accept-wins and decline-wins outcomes",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const {
        requestCareRelationship,
        acceptCareRelationship,
        declineCareRelationship,
      } = await import("../../src/server/services/care-relationships");

      const parent = await seedUserWithPersona(client, "PARENT");
      const student = await seedUserWithPersona(client, "STUDENT");
      const spec1 = await seedUserWithPersona(client, "SPECIALIST");
      const spec2 = await seedUserWithPersona(client, "SPECIALIST");

      const holderClient = new Client({ connectionString: url });
      await holderClient.connect();

      try {
        await client.query(
          `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
           values ($1, $2, $3, 'MOTHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $3, now(), now())`,
          [crypto.randomUUID(), parent.userId, student.userId],
        );

        const lockKey = `${parent.userId}:${student.userId}`;

        // Outcome 1: Accept queued first, Decline overlaps -> Accept wins, Decline loses cleanly
        const req1 = await requestCareRelationship({
          parentUserId: parent.userId,
          specialistUserId: spec1.userId,
          studentUserId: student.userId,
          consentAccepted: true,
        });
        assert.equal(req1.kind, "ok");

        await client.query(`delete from notifications where user_id = $1`, [parent.userId]);
        await holderClient.query("BEGIN");
        await holderClient.query(
          `select pg_advisory_xact_lock(hashtext('family-pair'), hashtext($1))`,
          [lockKey],
        );

        const acceptFirst = acceptCareRelationship(spec1.userId, req1.id);
        await waitForFamilyPairLockWaiters(client, parent.userId, student.userId, 1);

        const declineSecond = declineCareRelationship(spec1.userId, req1.id, "Trop tard");
        await waitForFamilyPairLockWaiters(client, parent.userId, student.userId, 2);

        await holderClient.query("COMMIT");

        const [acceptRes1, declineRes1] = await Promise.all([acceptFirst, declineSecond]);
        assert.equal(acceptRes1.kind, "ok");
        assert.deepEqual(declineRes1, { kind: "invalid_status", currentStatus: "ACTIVE" });

        const { rows: req1Row } = await client.query<{ status: string }>(
          `select status from specialist_student_assignment where id = $1`,
          [req1.id],
        );
        assert.equal(req1Row[0]?.status, "ACTIVE");

        const { rows: conv1Rows } = await client.query<{ id: string }>(
          `select id from care_conversation where care_relationship_id = $1`,
          [req1.id],
        );
        assert.equal(conv1Rows.length, 1);

        const { rows: audit1Rows } = await client.query<{ action: string }>(
          `select action from audit_logs where entity_id = $1 and action in ('care.relationship.accept', 'care.relationship.decline')`,
          [req1.id],
        );
        assert.deepEqual(
          audit1Rows.map((r) => r.action),
          ["care.relationship.accept"],
        );

        const { rows: notif1Rows } = await client.query<{ type: string }>(
          `select type from notifications where user_id = $1`,
          [parent.userId],
        );
        assert.deepEqual(
          notif1Rows.map((n) => n.type),
          ["CARE_REQUEST_ACCEPTED"],
        );

        // Outcome 2: Decline queued first, Accept overlaps -> Decline wins, Accept loses cleanly with ZERO conversation/audit/notification
        const req2 = await requestCareRelationship({
          parentUserId: parent.userId,
          specialistUserId: spec2.userId,
          studentUserId: student.userId,
          consentAccepted: true,
        });
        assert.equal(req2.kind, "ok");

        await client.query(`delete from notifications where user_id = $1`, [parent.userId]);
        await holderClient.query("BEGIN");
        await holderClient.query(
          `select pg_advisory_xact_lock(hashtext('family-pair'), hashtext($1))`,
          [lockKey],
        );

        const declineFirst = declineCareRelationship(spec2.userId, req2.id, "Indisponible");
        await waitForFamilyPairLockWaiters(client, parent.userId, student.userId, 1);

        const acceptSecond = acceptCareRelationship(spec2.userId, req2.id);
        await waitForFamilyPairLockWaiters(client, parent.userId, student.userId, 2);

        await holderClient.query("COMMIT");

        const [declineRes2, acceptRes2] = await Promise.all([declineFirst, acceptSecond]);
        assert.equal(declineRes2.kind, "ok");
        assert.deepEqual(acceptRes2, { kind: "invalid_status", currentStatus: "DECLINED" });

        const { rows: req2Row } = await client.query<{ status: string }>(
          `select status from specialist_student_assignment where id = $1`,
          [req2.id],
        );
        assert.equal(req2Row[0]?.status, "DECLINED");

        const { rows: conv2Rows } = await client.query<{ id: string }>(
          `select id from care_conversation where care_relationship_id = $1`,
          [req2.id],
        );
        assert.equal(conv2Rows.length, 0);

        const { rows: audit2Rows } = await client.query<{ action: string }>(
          `select action from audit_logs where entity_id = $1 and action in ('care.relationship.accept', 'care.relationship.decline')`,
          [req2.id],
        );
        assert.deepEqual(
          audit2Rows.map((r) => r.action),
          ["care.relationship.decline"],
        );

        const { rows: notif2Rows } = await client.query<{ type: string }>(
          `select type from notifications where user_id = $1`,
          [parent.userId],
        );
        assert.deepEqual(
          notif2Rows.map((n) => n.type),
          ["CARE_REQUEST_DECLINED"],
        );
      } finally {
        await holderClient.query("ROLLBACK").catch(() => undefined);
        await holderClient.end().catch(() => undefined);
        await cleanupUsers(client, [parent.userId, student.userId, spec1.userId, spec2.userId]);
      }
    });
  },
);

test(
  "Phase 02 migration 0064 regression: empty-table rollback + ACTIVE insert + reapply sets requires_verified_parent = true, while populated rollback preserves established, verified, carried-forward PENDING, and CANCELLED rows",
  { skip: !url },
  async () => {
    const emptySchema = `mig0064_empty_${crypto.randomUUID().replace(/-/g, "")}`;
    const populatedSchema = `mig0064_pop_${crypto.randomUUID().replace(/-/g, "")}`;

    const migration0064Sql = await readFile(
      new URL("../../drizzle/0064_care_relationship_verified_policy.sql", import.meta.url),
      "utf8",
    );
    const rollback0064Sql = await readFile(
      new URL("../../drizzle/rollbacks/0064_care_relationship_verified_policy.down.sql", import.meta.url),
      "utf8",
    );

    const migClient = new Client({ connectionString: url });
    await migClient.connect();

    try {
      // Scenario 1: Empty table -> rollback 0064 -> insert ACTIVE during rollback window -> reapply 0064
      await migClient.query(`CREATE SCHEMA "${emptySchema}"`);
      await migClient.query(`SET search_path TO "${emptySchema}", public`);
      await migClient.query(
        `CREATE TABLE "specialist_student_assignment" (LIKE public."specialist_student_assignment" INCLUDING DEFAULTS INCLUDING CONSTRAINTS)`,
      );

      // Re-run 0064 on empty table first (simulating clean empty state after initial 0064 apply), then roll back
      await migClient.query(migration0064Sql);
      await migClient.query(rollback0064Sql);

      const { rows: emptySnapRows } = await migClient.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM "_anei_rollback_0064_care_classification"`,
      );
      assert.equal(Number(emptySnapRows[0]?.cnt), 0);

      const emptyWindowId = `assign_empty_${crypto.randomUUID()}`;
      await migClient.query(
        `INSERT INTO "specialist_student_assignment"
          ("id", "specialist_user_id", "student_user_id", "requested_by_user_id", "status", "start_date", "created_by", "created_at", "updated_at")
         VALUES ($1, $2, $3, $4, 'ACTIVE', now(), $4, now(), now())`,
        [emptyWindowId, `spec_${crypto.randomUUID()}`, `stu_${crypto.randomUUID()}`, `par_${crypto.randomUUID()}`],
      );

      await migClient.query(migration0064Sql);

      const { rows: afterEmptyReapply } = await migClient.query<{
        status: string;
        requires_verified_parent: boolean;
      }>(
        `SELECT "status", "requires_verified_parent" FROM "specialist_student_assignment" WHERE "id" = $1`,
        [emptyWindowId],
      );
      assert.equal(afterEmptyReapply.length, 1);
      assert.equal(afterEmptyReapply[0].status, "ACTIVE");
      assert.equal(afterEmptyReapply[0].requires_verified_parent, true);

      const { rows: emptySnapCheck } = await migClient.query<{ tbl: string | null }>(
        `SELECT to_regclass('"_anei_rollback_0064_care_classification"')::text AS tbl`,
      );
      assert.equal(emptySnapCheck[0].tbl, null);

      // Scenario 2: Populated table with pre-0064 ACTIVE + carried-forward PENDING, post-0064 verified ACTIVE + CANCELLED, rollback-window ACTIVE
      await migClient.query(`SET search_path TO public`);
      await migClient.query(`CREATE SCHEMA "${populatedSchema}"`);
      await migClient.query(`SET search_path TO "${populatedSchema}", public`);
      await migClient.query(
        `CREATE TABLE "specialist_student_assignment" (LIKE public."specialist_student_assignment" INCLUDING DEFAULTS INCLUDING CONSTRAINTS)`,
      );

      // Step down to clean pre-0064 schema with no rollback snapshot
      await migClient.query(rollback0064Sql);
      await migClient.query(`DROP TABLE "_anei_rollback_0064_care_classification"`);

      const preActiveId = `pre_active_${crypto.randomUUID()}`;
      const prePendingId = `pre_pending_${crypto.randomUUID()}`;
      const parentId = `par_${crypto.randomUUID()}`;
      const studentId = `stu_${crypto.randomUUID()}`;

      await migClient.query(
        `INSERT INTO "specialist_student_assignment"
          ("id", "specialist_user_id", "student_user_id", "requested_by_user_id", "status", "start_date", "created_by", "created_at", "updated_at")
         VALUES
          ($1, $2, $3, $4, 'ACTIVE', now(), $4, now(), now()),
          ($5, $6, $3, $4, 'PENDING', now(), $4, now(), now())`,
        [
          preActiveId,
          `spec1_${crypto.randomUUID()}`,
          studentId,
          parentId,
          prePendingId,
          `spec2_${crypto.randomUUID()}`,
        ],
      );

      // Apply 0064 cleanly -> pre-0064 ACTIVE becomes false, pre-0064 PENDING stays true
      await migClient.query(migration0064Sql);

      const postVerifiedId = `post_verified_${crypto.randomUUID()}`;
      const postCancelledId = `post_cancelled_${crypto.randomUUID()}`;
      await migClient.query(
        `INSERT INTO "specialist_student_assignment"
          ("id", "specialist_user_id", "student_user_id", "requested_by_user_id", "status", "requires_verified_parent", "start_date", "created_by", "created_at", "updated_at")
         VALUES
          ($1, $2, $3, $4, 'ACTIVE', true, now(), $4, now(), now()),
          ($5, $6, $3, $4, 'CANCELLED', true, now(), $4, now(), now())`,
        [
          postVerifiedId,
          `spec3_${crypto.randomUUID()}`,
          studentId,
          parentId,
          postCancelledId,
          `spec4_${crypto.randomUUID()}`,
        ],
      );

      // Rollback 0064 -> insert ACTIVE during rollback window -> reapply 0064
      await migClient.query(rollback0064Sql);

      const rollbackWindowId = `rb_active_${crypto.randomUUID()}`;
      await migClient.query(
        `INSERT INTO "specialist_student_assignment"
          ("id", "specialist_user_id", "student_user_id", "requested_by_user_id", "status", "start_date", "created_by", "created_at", "updated_at")
         VALUES ($1, $2, $3, $4, 'ACTIVE', now(), $4, now(), now())`,
        [rollbackWindowId, `spec5_${crypto.randomUUID()}`, studentId, parentId],
      );

      await migClient.query(migration0064Sql);

      const { rows: popRows } = await migClient.query<{
        id: string;
        status: string;
        requires_verified_parent: boolean;
      }>(
        `SELECT "id", "status", "requires_verified_parent" FROM "specialist_student_assignment" WHERE "id" = ANY($1::text[])`,
        [[preActiveId, prePendingId, postVerifiedId, postCancelledId, rollbackWindowId]],
      );

      const byId = new Map(popRows.map((r) => [r.id, r]));
      assert.equal(byId.get(preActiveId)?.requires_verified_parent, false);
      assert.equal(byId.get(preActiveId)?.status, "ACTIVE");
      assert.equal(byId.get(prePendingId)?.requires_verified_parent, true);
      assert.equal(byId.get(prePendingId)?.status, "PENDING");
      assert.equal(byId.get(postVerifiedId)?.requires_verified_parent, true);
      assert.equal(byId.get(postVerifiedId)?.status, "ACTIVE");
      assert.equal(byId.get(postCancelledId)?.requires_verified_parent, true);
      assert.equal(byId.get(postCancelledId)?.status, "CANCELLED");
      assert.equal(byId.get(rollbackWindowId)?.requires_verified_parent, true);
      assert.equal(byId.get(rollbackWindowId)?.status, "ACTIVE");

      const { rows: popSnapCheck } = await migClient.query<{ tbl: string | null }>(
        `SELECT to_regclass('"_anei_rollback_0064_care_classification"')::text AS tbl`,
      );
      assert.equal(popSnapCheck[0].tbl, null);
    } finally {
      await migClient.query(`SET search_path TO public`).catch(() => undefined);
      await migClient.query(`DROP SCHEMA IF EXISTS "${emptySchema}" CASCADE`).catch(() => undefined);
      await migClient.query(`DROP SCHEMA IF EXISTS "${populatedSchema}" CASCADE`).catch(() => undefined);
      await migClient.end().catch(() => undefined);
    }
  },
);

test(
  "Phase 03 AVS assignments and student appointments: LEGACY_UNREVIEWED preserves pre-cutover AVS & appointments while excluding new AVS & appointments across getChildCareTeam, getNextAppointmentForStudent, getNextAppointmentForParentStudent, persona deactivation, and revocation",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const { createAvsAssignment, createSpecialistAssignment } = await import(
        "../../src/server/services/relationships"
      );
      const { createAppointment } = await import("../../src/server/services/appointments");
      const { getChildCareTeam, getParentAllChildrenCareSummary } = await import(
        "../../src/server/queries/care-notes-documents"
      );
      const { getNextAppointmentForStudent, getNextAppointmentForParentStudent } = await import(
        "../../src/server/queries/appointments"
      );

      const admin = await seedUserWithPersona(client, "ADMIN");
      const legacyParent = await seedUserWithPersona(client, "PARENT");
      const verifiedParent = await seedUserWithPersona(client, "PARENT");
      const student = await seedUserWithPersona(client, "STUDENT");
      const establishedAvs = await seedUserWithPersona(client, "AVS");
      const newAvs = await seedUserWithPersona(client, "AVS");
      const establishedSpecialist = await seedUserWithPersona(client, "SPECIALIST");
      const newSpecialist = await seedUserWithPersona(client, "SPECIALIST");
      const orgId = crypto.randomUUID();
      const contactId = crypto.randomUUID();

      try {
        await client.query(
          `insert into organization (id, name, slug, status, created_at, updated_at)
           values ($1, 'Phase 03 Care Org', $2, 'ACTIVE', now(), now())`,
          [orgId, `p3-org-${orgId}`],
        );
        await client.query(
          `insert into organization_membership (id, organization_id, user_id, role, status, created_at, updated_at)
           values ($1, $2, $3, 'MANAGER', 'ACTIVE', now(), now()), ($4, $2, $5, 'STAFF', 'ACTIVE', now(), now())`,
          [crypto.randomUUID(), orgId, admin.userId, crypto.randomUUID(), establishedSpecialist.userId],
        );
        await client.query(
          `insert into crm_contact (id, organization_id, linked_user_id, first_name, last_name, status, created_by_user_id, created_at, updated_at)
           values ($1, $2, $3, 'Child', 'Phase3', 'ACTIVE', $4, now(), now())`,
          [contactId, orgId, student.userId, admin.userId],
        );

        const legacyLinkId = crypto.randomUUID();
        const verifiedLinkId = crypto.randomUUID();
        await client.query(
          `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
           values
             ($1, $2, $3, 'MOTHER', 'ACTIVE', 'LEGACY_BACKFILL', 'LEGACY_UNREVIEWED', null, $2, now(), now()),
             ($4, $5, $3, 'FATHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $3, now(), now())`,
          [legacyLinkId, legacyParent.userId, student.userId, verifiedLinkId, verifiedParent.userId],
        );

        // Pre-cutover established AVS, established specialist, and established appointment (+2 days)
        const establishedAvsAssignId = crypto.randomUUID();
        await client.query(
          `insert into avs_student_assignment (id, avs_user_id, student_user_id, status, requires_verified_parent, start_date, created_by, created_at, updated_at)
           values ($1, $2, $3, 'ACTIVE', false, now(), $4, now(), now())`,
          [establishedAvsAssignId, establishedAvs.userId, student.userId, admin.userId],
        );

        const establishedSpecAssignId = crypto.randomUUID();
        await client.query(
          `insert into specialist_student_assignment (id, specialist_user_id, student_user_id, requested_by_user_id, status, requires_verified_parent, consent_accepted_at, consent_version, start_date, created_by, created_at, updated_at)
           values ($1, $2, $3, $4, 'ACTIVE', false, now(), 'v1.0', now(), $4, now(), now())`,
          [establishedSpecAssignId, establishedSpecialist.userId, student.userId, legacyParent.userId],
        );

        const twoDaysLater = new Date(Date.now() + 48 * 60 * 60 * 1000);
        const twoDaysEnd = new Date(twoDaysLater.getTime() + 45 * 60 * 1000);
        const establishedApptId = crypto.randomUUID();
        const establishedMeetingUrl = "https://meet.jit.si/p3-est-meeting";
        await client.query(
          `insert into appointment (id, organization_id, contact_id, assigned_to_user_id, created_by_user_id, type, start_at, end_at, status, meeting_url, requires_verified_parent, student_user_id, created_at, updated_at)
           values ($1, $2, $3, $4, $5, 'FOLLOW_UP', $6, $7, 'SCHEDULED', $8, false, $9, now(), now())`,
          [
            establishedApptId,
            orgId,
            contactId,
            establishedSpecialist.userId,
            admin.userId,
            twoDaysLater,
            twoDaysEnd,
            establishedMeetingUrl,
            student.userId,
          ],
        );

        // New post-cutover AVS assignment, new specialist assignment, and sooner new appointment (+1 day)
        const newAvsRes = await createAvsAssignment(admin.userId, newAvs.userId, student.userId);
        assert.equal(newAvsRes.kind, "ok");
        const newAvsAssignId = newAvsRes.id;

        const newSpecRes = await createSpecialistAssignment(admin.userId, newSpecialist.userId, student.userId);
        assert.equal(newSpecRes.kind, "ok");
        const newSpecAssignId = newSpecRes.id;

        const oneDayLater = new Date(Date.now() + 24 * 60 * 60 * 1000);
        const oneDayEnd = new Date(oneDayLater.getTime() + 45 * 60 * 1000);
        const newMeetingUrl = "https://meet.jit.si/p3-new-meeting";
        const newApptRes = await createAppointment(admin.userId, "MANAGER", orgId, {
          contactId,
          assignedToUserId: establishedSpecialist.userId,
          type: "ASSESSMENT",
          startAt: oneDayLater,
          endAt: oneDayEnd,
        });
        assert.equal(newApptRes.kind, "ok");
        const newApptId = newApptRes.id;
        await client.query(`update appointment set meeting_url = $1 where id = $2`, [newMeetingUrl, newApptId]);
        const { rows: newApptOwner } = await client.query<{ student_user_id: string | null }>(
          `select student_user_id from appointment where id = $1`,
          [newApptId],
        );
        assert.equal(newApptOwner[0]?.student_user_id, student.userId);

        // 1. Care team isolation: LEGACY_UNREVIEWED sees ONLY established specialist + established AVS + established appointment (+2d) and its meetingUrl
        const legacyTeam = await getChildCareTeam(student.userId, legacyParent.userId);
        assert.ok(legacyTeam);
        assert.deepEqual(
          legacyTeam.map((m) => m.assignmentId).sort(),
          [establishedAvsAssignId, establishedSpecAssignId].sort(),
        );
        const legacySpecMember = legacyTeam.find((m) => m.assignmentId === establishedSpecAssignId);
        assert.equal(legacySpecMember?.nextAppointment?.id, establishedApptId);
        assert.equal(legacySpecMember?.nextAppointment?.meetingUrl, establishedMeetingUrl);

        // 2. VERIFIED_BY_STUDENT sees ALL established + new members & soonest new appointment (+1d) and its meetingUrl
        const verifiedTeam = await getChildCareTeam(student.userId, verifiedParent.userId);
        assert.ok(verifiedTeam);
        assert.deepEqual(
          verifiedTeam.map((m) => m.assignmentId).sort(),
          [establishedAvsAssignId, newAvsAssignId, establishedSpecAssignId, newSpecAssignId].sort(),
        );
        const verifiedSpecMember = verifiedTeam.find((m) => m.assignmentId === establishedSpecAssignId);
        assert.equal(verifiedSpecMember?.nextAppointment?.id, newApptId);
        assert.equal(verifiedSpecMember?.nextAppointment?.meetingUrl, newMeetingUrl);

        // 3. Student appointment helpers fail closed without verified privilege and distinguish legacy vs verified
        const failClosedAppt = await getNextAppointmentForStudent(student.userId);
        assert.equal(failClosedAppt?.appointment.id, establishedApptId);
        assert.equal(failClosedAppt?.appointment.meetingUrl, establishedMeetingUrl);

        const legacyNextAppt = await getNextAppointmentForParentStudent(legacyParent.userId, student.userId);
        assert.equal(legacyNextAppt?.appointment.id, establishedApptId);
        assert.equal(legacyNextAppt?.appointment.meetingUrl, establishedMeetingUrl);

        const verifiedNextAppt = await getNextAppointmentForParentStudent(verifiedParent.userId, student.userId);
        assert.equal(verifiedNextAppt?.appointment.id, newApptId);
        assert.equal(verifiedNextAppt?.appointment.meetingUrl, newMeetingUrl);

        // 4. Child dossier summary carries accurate verificationStatus & filtered careTeam
        const legacySummary = await getParentAllChildrenCareSummary(legacyParent.userId);
        assert.equal(legacySummary.length, 1);
        assert.equal(legacySummary[0].verificationStatus, "LEGACY_UNREVIEWED");
        assert.deepEqual(
          legacySummary[0].careTeam.map((m) => m.assignmentId).sort(),
          [establishedAvsAssignId, establishedSpecAssignId].sort(),
        );

        // 5. Suspending verified parent's PARENT persona revokes appointment & care access cleanly
        await client.query(
          `update persona_membership set status = 'SUSPENDED' where user_id = $1 and persona = 'PARENT'`,
          [verifiedParent.userId],
        );
        assert.equal(await getNextAppointmentForParentStudent(verifiedParent.userId, student.userId), null);
        assert.equal(await getChildCareTeam(student.userId, verifiedParent.userId), null);

        // 6. Revoking legacy parent link immediately revokes established appointment & care access
        await client.query(
          `update parent_student_link set status = 'REVOKED', verification_status = 'REVOKED', revoked_at = now() where id = $1`,
          [legacyLinkId],
        );
        assert.equal(await getNextAppointmentForParentStudent(legacyParent.userId, student.userId), null);
        assert.equal(await getChildCareTeam(student.userId, legacyParent.userId), null);
      } finally {
        await client
          .query(`delete from organization where id = $1`, [orgId])
          .catch(() => undefined);
        await cleanupUsers(client, [
          admin.userId,
          legacyParent.userId,
          verifiedParent.userId,
          student.userId,
          establishedAvs.userId,
          newAvs.userId,
          establishedSpecialist.userId,
          newSpecialist.userId,
        ]);
      }
    });
  },
);

test(
  "Phase 03 appointment ownership & CRM reassignment: neither verified nor unreviewed guardians of child B see child A appointments across CRM reassignment, unlink+link, or direct SQL changes, while explicit first association binds unlinked appointments",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const { createAppointment } = await import("../../src/server/services/appointments");
      const { linkCrmContactUser, unlinkCrmContactUser } = await import("../../src/server/services/crm");
      const { cancelLearnerAppointment } = await import("../../src/server/services/learner-appointments");
      const { getChildCareTeam } = await import("../../src/server/queries/care-notes-documents");
      const { getLearnerAppointments } = await import("../../src/server/queries/account");
      const { getNextAppointmentForStudent, getNextAppointmentForParentStudent } = await import(
        "../../src/server/queries/appointments"
      );

      const admin = await seedUserWithPersona(client, "ADMIN");
      const childA = await seedUserWithPersona(client, "STUDENT");
      const childB = await seedUserWithPersona(client, "STUDENT");
      const legacyParentA = await seedUserWithPersona(client, "PARENT");
      const verifiedParentA = await seedUserWithPersona(client, "PARENT");
      const legacyParentB = await seedUserWithPersona(client, "PARENT");
      const verifiedParentB = await seedUserWithPersona(client, "PARENT");

      const specEst = await seedUserWithPersona(client, "SPECIALIST");
      const specUnlSvc = await seedUserWithPersona(client, "SPECIALIST");
      const specUnlSql = await seedUserWithPersona(client, "SPECIALIST");
      const specSvcReassign = await seedUserWithPersona(client, "SPECIALIST");
      const specUnlinkReassign = await seedUserWithPersona(client, "SPECIALIST");
      const specSqlReassign = await seedUserWithPersona(client, "SPECIALIST");
      const specPostReassign = await seedUserWithPersona(client, "SPECIALIST");

      const orgEstId = crypto.randomUUID();
      const orgUnlSvcId = crypto.randomUUID();
      const orgUnlSqlId = crypto.randomUUID();
      const orgSvcId = crypto.randomUUID();
      const orgUnlinkId = crypto.randomUUID();
      const orgSqlId = crypto.randomUUID();

      try {
        await client.query(
          `insert into organization (id, name, slug, status, created_at, updated_at)
           values
             ($1, 'P3 Own Est', $2, 'ACTIVE', now(), now()),
             ($3, 'P3 Own Unl Svc', $4, 'ACTIVE', now(), now()),
             ($5, 'P3 Own Unl Sql', $6, 'ACTIVE', now(), now()),
             ($7, 'P3 Own Svc', $8, 'ACTIVE', now(), now()),
             ($9, 'P3 Own Unlink', $10, 'ACTIVE', now(), now()),
             ($11, 'P3 Own Sql', $12, 'ACTIVE', now(), now())`,
          [
            orgEstId,
            `p3-own-est-${orgEstId}`,
            orgUnlSvcId,
            `p3-own-usvc-${orgUnlSvcId}`,
            orgUnlSqlId,
            `p3-own-usql-${orgUnlSqlId}`,
            orgSvcId,
            `p3-own-svc-${orgSvcId}`,
            orgUnlinkId,
            `p3-own-unl-${orgUnlinkId}`,
            orgSqlId,
            `p3-own-sql-${orgSqlId}`,
          ],
        );

        await client.query(
          `insert into organization_membership (id, organization_id, user_id, role, status, created_at, updated_at)
           values
             ($1, $2, $3, 'MANAGER', 'ACTIVE', now(), now()),
             ($4, $5, $3, 'MANAGER', 'ACTIVE', now(), now()),
             ($6, $7, $3, 'MANAGER', 'ACTIVE', now(), now()),
             ($8, $9, $3, 'MANAGER', 'ACTIVE', now(), now()),
             ($10, $11, $3, 'MANAGER', 'ACTIVE', now(), now()),
             ($12, $9, $13, 'STAFF', 'ACTIVE', now(), now()),
             ($14, $9, $15, 'STAFF', 'ACTIVE', now(), now())`,
          [
            crypto.randomUUID(),
            orgEstId,
            admin.userId,
            crypto.randomUUID(),
            orgUnlSvcId,
            crypto.randomUUID(),
            orgUnlSqlId,
            crypto.randomUUID(),
            orgSvcId,
            crypto.randomUUID(),
            orgUnlinkId,
            crypto.randomUUID(),
            specSvcReassign.userId,
            crypto.randomUUID(),
            specPostReassign.userId,
          ],
        );

        await client.query(
          `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
           values
             ($1, $2, $3, 'MOTHER', 'ACTIVE', 'LEGACY_BACKFILL', 'LEGACY_UNREVIEWED', null, $2, now(), now()),
             ($4, $5, $3, 'FATHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $3, now(), now()),
             ($6, $7, $8, 'MOTHER', 'ACTIVE', 'LEGACY_BACKFILL', 'LEGACY_UNREVIEWED', null, $7, now(), now()),
             ($9, $10, $8, 'FATHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $8, now(), now())`,
          [
            crypto.randomUUID(),
            legacyParentA.userId,
            childA.userId,
            crypto.randomUUID(),
            verifiedParentA.userId,
            crypto.randomUUID(),
            legacyParentB.userId,
            childB.userId,
            crypto.randomUUID(),
            verifiedParentB.userId,
          ],
        );

        // Pre-cutover active specialist assignments on childB for all 7 specialists
        const specsForB = [
          specEst.userId,
          specUnlSvc.userId,
          specUnlSql.userId,
          specSvcReassign.userId,
          specUnlinkReassign.userId,
          specSqlReassign.userId,
          specPostReassign.userId,
        ];
        for (const spId of specsForB) {
          await client.query(
            `insert into specialist_student_assignment
               (id, specialist_user_id, student_user_id, requested_by_user_id, status, requires_verified_parent, consent_accepted_at, consent_version, start_date, created_by, created_at, updated_at)
             values ($1, $2, $3, $4, 'ACTIVE', false, now(), 'v1.0', now(), $4, now(), now())`,
            [crypto.randomUUID(), spId, childB.userId, legacyParentB.userId],
          );
        }
        // Specialist assignments on childA to verify childA continuity/revocation after round-trip
        for (const spId of [specSvcReassign.userId, specPostReassign.userId]) {
          await client.query(
            `insert into specialist_student_assignment
               (id, specialist_user_id, student_user_id, requested_by_user_id, status, requires_verified_parent, consent_accepted_at, consent_version, start_date, created_by, created_at, updated_at)
             values ($1, $2, $3, $4, 'ACTIVE', false, now(), 'v1.0', now(), $4, now(), now())`,
            [crypto.randomUUID(), spId, childA.userId, legacyParentA.userId],
          );
        }

        const contactEstBId = crypto.randomUUID();
        const contactUnlSvcId = crypto.randomUUID();
        const contactUnlSqlId = crypto.randomUUID();
        const contactSvcReassignId = crypto.randomUUID();
        const contactUnlinkReassignId = crypto.randomUUID();
        const contactSqlReassignId = crypto.randomUUID();

        await client.query(
          `insert into crm_contact (id, organization_id, linked_user_id, first_name, last_name, status, created_by_user_id, created_at, updated_at)
           values
             ($1, $2, $3, 'Est', 'ChildB', 'ACTIVE', $4, now(), now()),
             ($5, $6, null, 'UnlSvc', 'None', 'ACTIVE', $4, now(), now()),
             ($7, $8, null, 'UnlSql', 'None', 'ACTIVE', $4, now(), now()),
             ($9, $10, $11, 'SvcRe', 'ChildA', 'ACTIVE', $4, now(), now()),
             ($12, $13, $11, 'UnlinkRe', 'ChildA', 'ACTIVE', $4, now(), now()),
             ($14, $15, $11, 'SqlRe', 'ChildA', 'ACTIVE', $4, now(), now())`,
          [
            contactEstBId,
            orgEstId,
            childB.userId,
            admin.userId,
            contactUnlSvcId,
            orgUnlSvcId,
            contactUnlSqlId,
            orgUnlSqlId,
            contactSvcReassignId,
            orgSvcId,
            childA.userId,
            contactUnlinkReassignId,
            orgUnlinkId,
            contactSqlReassignId,
            orgSqlId,
          ],
        );

        const nowMs = Date.now();
        const plusDays = (d: number) => new Date(nowMs + d * 24 * 60 * 60 * 1000);
        const add45m = (d: Date) => new Date(d.getTime() + 45 * 60 * 1000);

        const apptSqlAId = crypto.randomUUID(); // +1d
        const apptSvcEstAId = crypto.randomUUID(); // +3d
        const apptUnlSqlId = crypto.randomUUID(); // +4d
        const apptUnlinkAId = crypto.randomUUID(); // +5d
        const apptUnlSvcId = crypto.randomUUID(); // +6d
        const apptEstBId = crypto.randomUUID(); // +7d

        const urlSqlA = "https://meet.jit.si/p3-childA-sql";
        const urlSvcNewA = "https://meet.jit.si/p3-childA-svc-new";
        const urlSvcEstA = "https://meet.jit.si/p3-childA-svc-est";
        const urlUnlSql = "https://meet.jit.si/p3-unlinked-sql";
        const urlUnlinkA = "https://meet.jit.si/p3-childA-unlink";
        const urlUnlSvc = "https://meet.jit.si/p3-unlinked-svc-first";
        const urlEstB = "https://meet.jit.si/p3-childB-own-est";
        const urlPostReassignB = "https://meet.jit.si/p3-childB-post-reassign";

        await client.query(
          `insert into appointment
             (id, organization_id, contact_id, assigned_to_user_id, created_by_user_id, type, start_at, end_at, status, meeting_url, requires_verified_parent, student_user_id, created_at, updated_at)
           values
             ($1, $2, $3, $4, $5, 'FOLLOW_UP', $6, $7, 'SCHEDULED', $8, false, $9, now(), now()),
             ($10, $11, $12, $13, $5, 'FOLLOW_UP', $14, $15, 'SCHEDULED', $16, false, $9, now(), now()),
             ($17, $18, $19, $20, $5, 'FOLLOW_UP', $21, $22, 'SCHEDULED', $23, true, null, now(), now()),
             ($24, $25, $26, $27, $5, 'FOLLOW_UP', $28, $29, 'SCHEDULED', $30, false, $9, now(), now()),
             ($31, $32, $33, $34, $5, 'FOLLOW_UP', $35, $36, 'SCHEDULED', $37, true, null, now(), now()),
             ($38, $39, $40, $41, $5, 'FOLLOW_UP', $42, $43, 'SCHEDULED', $44, false, $45, now(), now())`,
          [
            apptSqlAId,
            orgSqlId,
            contactSqlReassignId,
            specSqlReassign.userId,
            admin.userId,
            plusDays(1),
            add45m(plusDays(1)),
            urlSqlA,
            childA.userId,
            apptSvcEstAId,
            orgSvcId,
            contactSvcReassignId,
            specSvcReassign.userId,
            plusDays(3),
            add45m(plusDays(3)),
            urlSvcEstA,
            apptUnlSqlId,
            orgUnlSqlId,
            contactUnlSqlId,
            specUnlSql.userId,
            plusDays(4),
            add45m(plusDays(4)),
            urlUnlSql,
            apptUnlinkAId,
            orgUnlinkId,
            contactUnlinkReassignId,
            specUnlinkReassign.userId,
            plusDays(5),
            add45m(plusDays(5)),
            urlUnlinkA,
            apptUnlSvcId,
            orgUnlSvcId,
            contactUnlSvcId,
            specUnlSvc.userId,
            plusDays(6),
            add45m(plusDays(6)),
            urlUnlSvc,
            apptEstBId,
            orgEstId,
            contactEstBId,
            specEst.userId,
            plusDays(7),
            add45m(plusDays(7)),
            urlEstB,
            childB.userId,
          ],
        );

        // Post-cutover appointment on childA BEFORE reassignment (+2d): owned by childA
        const svcNewARes = await createAppointment(admin.userId, "MANAGER", orgSvcId, {
          contactId: contactSvcReassignId,
          assignedToUserId: specSvcReassign.userId,
          type: "ASSESSMENT",
          startAt: plusDays(2),
          endAt: add45m(plusDays(2)),
        });
        assert.equal(svcNewARes.kind, "ok");
        const apptSvcNewAId = svcNewARes.id;
        await client.query(`update appointment set meeting_url = $1 where id = $2`, [urlSvcNewA, apptSvcNewAId]);

        // 1. Explicit authorized first association on contactUnlSvcId (null -> childB): binds apptUnlSvcId to childB with requires_verified_parent = true
        const linkUnlRes = await linkCrmContactUser(admin.userId, orgUnlSvcId, contactUnlSvcId, childB.userId);
        assert.equal(linkUnlRes.kind, "ok");
        const { rows: unlBoundRows } = await client.query<{
          student_user_id: string | null;
          requires_verified_parent: boolean;
        }>(`select student_user_id, requires_verified_parent from appointment where id = $1`, [apptUnlSvcId]);
        assert.equal(unlBoundRows[0]?.student_user_id, childB.userId);
        assert.equal(unlBoundRows[0]?.requires_verified_parent, true);

        // 2. Normal CRM reassignment from childA -> childB preserves childA ownership & sets requires_verified_parent = true
        const reassignRes = await linkCrmContactUser(admin.userId, orgSvcId, contactSvcReassignId, childB.userId);
        assert.equal(reassignRes.kind, "ok");
        const { rows: svcOwnedRows } = await client.query<{
          id: string;
          student_user_id: string | null;
          requires_verified_parent: boolean;
        }>(
          `select id, student_user_id, requires_verified_parent from appointment where id = any($1::text[])`,
          [[apptSvcEstAId, apptSvcNewAId]],
        );
        for (const r of svcOwnedRows) {
          assert.equal(r.student_user_id, childA.userId);
          assert.equal(r.requires_verified_parent, true);
        }

        // New appointment created AFTER reassignment on contactSvcReassignId belongs cleanly to childB (+8d)
        const postReassignBRes = await createAppointment(admin.userId, "MANAGER", orgSvcId, {
          contactId: contactSvcReassignId,
          assignedToUserId: specPostReassign.userId,
          type: "FOLLOW_UP",
          startAt: plusDays(8),
          endAt: add45m(plusDays(8)),
        });
        assert.equal(postReassignBRes.kind, "ok");
        const apptPostReassignBId = postReassignBRes.id;
        await client.query(`update appointment set meeting_url = $1 where id = $2`, [urlPostReassignB, apptPostReassignBId]);

        // 3. Unlink childA then re-link to childB: childA appointment MUST still remain owned by childA and denied to childB
        assert.equal((await unlinkCrmContactUser(admin.userId, orgUnlinkId, contactUnlinkReassignId)).kind, "ok");
        assert.equal(
          (await linkCrmContactUser(admin.userId, orgUnlinkId, contactUnlinkReassignId, childB.userId)).kind,
          "ok",
        );
        const { rows: unlinkOwned } = await client.query<{
          student_user_id: string | null;
          requires_verified_parent: boolean;
        }>(`select student_user_id, requires_verified_parent from appointment where id = $1`, [apptUnlinkAId]);
        assert.equal(unlinkOwned[0]?.student_user_id, childA.userId);
        assert.equal(unlinkOwned[0]?.requires_verified_parent, true);

        // 4. Direct SQL changes to crm_contact.linked_user_id -> childB on BOTH childA's contact AND unlinked contact
        await client.query(`update crm_contact set linked_user_id = $1 where id = any($2::text[])`, [
          childB.userId,
          [contactSqlReassignId, contactUnlSqlId],
        ]);

        // LEGACY_UNREVIEWED guardian of childB sees ONLY childB's own established appointment (+7d) & urlEstB
        assert.equal((await getNextAppointmentForStudent(childB.userId))?.appointment.id, apptEstBId);
        const legNextB = await getNextAppointmentForParentStudent(legacyParentB.userId, childB.userId);
        assert.equal(legNextB?.appointment.id, apptEstBId);
        assert.equal(legNextB?.appointment.meetingUrl, urlEstB);

        const legTeamB = await getChildCareTeam(childB.userId, legacyParentB.userId);
        assert.ok(legTeamB);
        assert.equal(legTeamB.find((m) => m.specialist.userId === specEst.userId)?.nextAppointment?.id, apptEstBId);
        assert.equal(legTeamB.find((m) => m.specialist.userId === specEst.userId)?.nextAppointment?.meetingUrl, urlEstB);
        for (const deniedSpecId of [
          specUnlSvc.userId,
          specUnlSql.userId,
          specSvcReassign.userId,
          specUnlinkReassign.userId,
          specSqlReassign.userId,
          specPostReassign.userId,
        ]) {
          assert.equal(legTeamB.find((m) => m.specialist.userId === deniedSpecId)?.nextAppointment, null);
        }

        // VERIFIED_BY_STUDENT guardian of childB sees ONLY first-associated unlinked (+6d), childB est (+7d), and post-reassign B (+8d);
        // NEVER sees childA's +1d/+2d/+3d/+5d OR raw-SQL-linked unlinked (+4d)
        const verNextB = await getNextAppointmentForParentStudent(verifiedParentB.userId, childB.userId);
        assert.equal(verNextB?.appointment.id, apptUnlSvcId);
        assert.equal(verNextB?.appointment.meetingUrl, urlUnlSvc);
        assert.equal(
          (await getNextAppointmentForStudent(childB.userId, { includeVerifiedOnly: true }))?.appointment.id,
          apptUnlSvcId,
        );

        const verTeamB = await getChildCareTeam(childB.userId, verifiedParentB.userId);
        assert.ok(verTeamB);
        assert.equal(verTeamB.find((m) => m.specialist.userId === specEst.userId)?.nextAppointment?.meetingUrl, urlEstB);
        assert.equal(verTeamB.find((m) => m.specialist.userId === specUnlSvc.userId)?.nextAppointment?.meetingUrl, urlUnlSvc);
        assert.equal(
          verTeamB.find((m) => m.specialist.userId === specPostReassign.userId)?.nextAppointment?.meetingUrl,
          urlPostReassignB,
        );
        // Denial assertions for verified guardian of childB:
        for (const deniedSpecId of [
          specUnlSql.userId,
          specSvcReassign.userId,
          specUnlinkReassign.userId,
          specSqlReassign.userId,
        ]) {
          assert.equal(verTeamB.find((m) => m.specialist.userId === deniedSpecId)?.nextAppointment, null);
        }

        // Learner workspace appointment queries & cancel IDOR also enforce student_user_id on childB
        const childBAppts = await getLearnerAppointments(childB.userId);
        const childBApptIds = new Set(childBAppts.map((a) => a.id));
        assert.equal(childBApptIds.has(apptEstBId), true);
        assert.equal(childBApptIds.has(apptUnlSvcId), true);
        assert.equal(childBApptIds.has(apptPostReassignBId), true);
        assert.equal(childBApptIds.has(apptSqlAId), false);
        assert.equal(childBApptIds.has(apptSvcEstAId), false);
        assert.equal(childBApptIds.has(apptSvcNewAId), false);
        assert.equal(childBApptIds.has(apptUnlinkAId), false);
        assert.equal(childBApptIds.has(apptUnlSqlId), false);
        assert.deepEqual(await cancelLearnerAppointment(childB.userId, apptSqlAId), { kind: "not_found" });

        // Round-tripping contactSvcReassignId back to childA restores verifiedParentA access to childA appointments
        // while keeping LEGACY_UNREVIEWED invalidated (true) AND never exposing childB's apptPostReassignBId to childA
        assert.equal((await linkCrmContactUser(admin.userId, orgSvcId, contactSvcReassignId, childA.userId)).kind, "ok");
        assert.equal(await getNextAppointmentForParentStudent(legacyParentA.userId, childA.userId), null);
        const verTeamA = await getChildCareTeam(childA.userId, verifiedParentA.userId);
        assert.ok(verTeamA);
        assert.equal(verTeamA.find((m) => m.specialist.userId === specSvcReassign.userId)?.nextAppointment?.id, apptSvcNewAId);
        assert.equal(verTeamA.find((m) => m.specialist.userId === specPostReassign.userId)?.nextAppointment, null);
      } finally {
        await client
          .query(`delete from organization where id = any($1::text[])`, [
            [orgEstId, orgUnlSvcId, orgUnlSqlId, orgSvcId, orgUnlinkId, orgSqlId],
          ])
          .catch(() => undefined);
        await cleanupUsers(client, [
          admin.userId,
          childA.userId,
          childB.userId,
          legacyParentA.userId,
          verifiedParentA.userId,
          legacyParentB.userId,
          verifiedParentB.userId,
          specEst.userId,
          specUnlSvc.userId,
          specUnlSql.userId,
          specSvcReassign.userId,
          specUnlinkReassign.userId,
          specSqlReassign.userId,
          specPostReassign.userId,
        ]);
      }
    });
  },
);

test(
  "Phase 03 migration 0065 regression: empty-table rollback, child-bound pre-0065 backfill, unlinked-contact fail-closed, and rollback-window ownership preservation",
  { skip: !url },
  async () => {
    const emptySchema = `mig0065_empty_${crypto.randomUUID().replace(/-/g, "")}`;
    const populatedSchema = `mig0065_pop_${crypto.randomUUID().replace(/-/g, "")}`;

    const migration0065Sql = await readFile(
      new URL("../../drizzle/0065_family_child_data_verified_policy.sql", import.meta.url),
      "utf8",
    );
    const rollback0065Sql = await readFile(
      new URL("../../drizzle/rollbacks/0065_family_child_data_verified_policy.down.sql", import.meta.url),
      "utf8",
    );

    const migClient = new Client({ connectionString: url });
    await migClient.connect();
    const seededUserIds: string[] = [];

    try {
      const stuA = await seedUserWithPersona(migClient, "STUDENT");
      const stuB = await seedUserWithPersona(migClient, "STUDENT");
      seededUserIds.push(stuA.userId, stuB.userId);

      // Scenario 1: Empty tables -> rollback 0065 (0 snapshot rows) -> insert ACTIVE AVS & SCHEDULED appt on linked contact -> reapply 0065 -> true/null
      await migClient.query(`CREATE SCHEMA "${emptySchema}"`);
      await migClient.query(`SET search_path TO "${emptySchema}", public`);
      await migClient.query(
        `CREATE TABLE "crm_contact" (LIKE public."crm_contact" INCLUDING DEFAULTS INCLUDING CONSTRAINTS)`,
      );
      await migClient.query(
        `CREATE TABLE "avs_student_assignment" (LIKE public."avs_student_assignment" INCLUDING DEFAULTS INCLUDING CONSTRAINTS)`,
      );
      await migClient.query(
        `CREATE TABLE "appointment" (LIKE public."appointment" INCLUDING DEFAULTS INCLUDING CONSTRAINTS)`,
      );

      await migClient.query(migration0065Sql);
      await migClient.query(rollback0065Sql);

      const { rows: emptyAvsSnap } = await migClient.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM "_anei_rollback_0065_avs_classification"`,
      );
      const { rows: emptyApptSnap } = await migClient.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM "_anei_rollback_0065_appt_classification"`,
      );
      assert.equal(Number(emptyAvsSnap[0]?.cnt), 0);
      assert.equal(Number(emptyApptSnap[0]?.cnt), 0);

      const emptyAvsId = `avs_empty_${crypto.randomUUID()}`;
      const emptyCntId = `cnt_empty_${crypto.randomUUID()}`;
      const emptyApptId = `appt_empty_${crypto.randomUUID()}`;
      const orgId = `org_${crypto.randomUUID()}`;
      const admId = `adm_${crypto.randomUUID()}`;
      const startAt = new Date(Date.now() + 86400000);
      const endAt = new Date(startAt.getTime() + 1800000);

      await migClient.query(
        `INSERT INTO "crm_contact"
          ("id", "organization_id", "linked_user_id", "first_name", "last_name", "status", "created_by_user_id", "created_at", "updated_at")
         VALUES ($1, $2, $3, 'Empty', 'Child', 'ACTIVE', $4, now(), now())`,
        [emptyCntId, orgId, stuA.userId, admId],
      );
      await migClient.query(
        `INSERT INTO "avs_student_assignment"
          ("id", "avs_user_id", "student_user_id", "status", "start_date", "created_by", "created_at", "updated_at")
         VALUES ($1, $2, $3, 'ACTIVE', now(), $4, now(), now())`,
        [emptyAvsId, `avs_${crypto.randomUUID()}`, stuA.userId, admId],
      );
      await migClient.query(
        `INSERT INTO "appointment"
          ("id", "organization_id", "contact_id", "assigned_to_user_id", "created_by_user_id", "type", "start_at", "end_at", "status", "created_at", "updated_at")
         VALUES ($1, $2, $3, $4, $5, 'ASSESSMENT', $6, $7, 'SCHEDULED', now(), now())`,
        [emptyApptId, orgId, emptyCntId, `sp_${crypto.randomUUID()}`, admId, startAt, endAt],
      );

      await migClient.query(migration0065Sql);

      const { rows: avsAfterEmpty } = await migClient.query<{ requires_verified_parent: boolean }>(
        `SELECT "requires_verified_parent" FROM "avs_student_assignment" WHERE "id" = $1`,
        [emptyAvsId],
      );
      const { rows: apptAfterEmpty } = await migClient.query<{
        requires_verified_parent: boolean;
        student_user_id: string | null;
      }>(
        `SELECT "requires_verified_parent", "student_user_id" FROM "appointment" WHERE "id" = $1`,
        [emptyApptId],
      );
      assert.equal(avsAfterEmpty[0]?.requires_verified_parent, true);
      assert.equal(apptAfterEmpty[0]?.requires_verified_parent, true);
      assert.equal(apptAfterEmpty[0]?.student_user_id, null);

      const { rows: snapDropCheck1 } = await migClient.query<{ avs: string | null; appt: string | null }>(
        `SELECT to_regclass('"_anei_rollback_0065_avs_classification"')::text AS avs, to_regclass('"_anei_rollback_0065_appt_classification"')::text AS appt`,
      );
      assert.equal(snapDropCheck1[0].avs, null);
      assert.equal(snapDropCheck1[0].appt, null);

      // Scenario 2: Populated pre-0065 backfill (linked -> false+child; unlinked -> true+null)
      // + post-0065 bound rows (true+child) + rollback-window reassign/SQL-link/inserts
      await migClient.query(`SET search_path TO public`);
      await migClient.query(`CREATE SCHEMA "${populatedSchema}"`);
      await migClient.query(`SET search_path TO "${populatedSchema}", public`);
      await migClient.query(
        `CREATE TABLE "crm_contact" (LIKE public."crm_contact" INCLUDING DEFAULTS INCLUDING CONSTRAINTS)`,
      );
      await migClient.query(
        `CREATE TABLE "avs_student_assignment" (LIKE public."avs_student_assignment" INCLUDING DEFAULTS INCLUDING CONSTRAINTS)`,
      );
      await migClient.query(
        `CREATE TABLE "appointment" (LIKE public."appointment" INCLUDING DEFAULTS INCLUDING CONSTRAINTS)`,
      );
      await migClient.query(
        `CREATE INDEX "appointment_student_idx" ON "appointment" ("student_user_id")`,
      );

      await migClient.query(rollback0065Sql);
      await migClient.query(`DROP TABLE "_anei_rollback_0065_avs_classification", "_anei_rollback_0065_appt_classification"`);

      const cntLinkedId = `cnt_linked_${crypto.randomUUID()}`;
      const cntReassignId = `cnt_reassign_${crypto.randomUUID()}`;
      const cntUnlinkedId = `cnt_unlinked_${crypto.randomUUID()}`;

      await migClient.query(
        `INSERT INTO "crm_contact"
          ("id", "organization_id", "linked_user_id", "first_name", "last_name", "status", "created_by_user_id", "created_at", "updated_at")
         VALUES
          ($1, $2, $3, 'Linked', 'A', 'ACTIVE', $4, now(), now()),
          ($5, $2, $3, 'Reassign', 'A', 'ACTIVE', $4, now(), now()),
          ($6, $2, null, 'Unlinked', 'None', 'ACTIVE', $4, now(), now())`,
        [cntLinkedId, orgId, stuA.userId, admId, cntReassignId, cntUnlinkedId],
      );

      const preAvsId = `pre_avs_${crypto.randomUUID()}`;
      const postAvsId = `post_avs_${crypto.randomUUID()}`;
      const rbAvsId = `rb_avs_${crypto.randomUUID()}`;
      const preApptLinkedId = `pre_appt_linked_${crypto.randomUUID()}`;
      const preApptReassignId = `pre_appt_reassign_${crypto.randomUUID()}`;
      const preApptUnlinkedId = `pre_appt_unlinked_${crypto.randomUUID()}`;
      const postApptId = `post_appt_${crypto.randomUUID()}`;
      const postApptReassignId = `post_appt_reassign_${crypto.randomUUID()}`;
      const rbApptId = `rb_appt_${crypto.randomUUID()}`;

      await migClient.query(
        `INSERT INTO "avs_student_assignment"
          ("id", "avs_user_id", "student_user_id", "status", "start_date", "created_by", "created_at", "updated_at")
         VALUES ($1, $2, $3, 'ACTIVE', now(), $4, now(), now())`,
        [preAvsId, `avs1_${crypto.randomUUID()}`, stuA.userId, admId],
      );
      await migClient.query(
        `INSERT INTO "appointment"
          ("id", "organization_id", "contact_id", "assigned_to_user_id", "created_by_user_id", "type", "start_at", "end_at", "status", "created_at", "updated_at")
         VALUES
          ($1, $2, $3, $4, $5, 'FOLLOW_UP', $6, $7, 'SCHEDULED', now(), now()),
          ($8, $2, $9, $4, $5, 'FOLLOW_UP', $6, $7, 'SCHEDULED', now(), now()),
          ($10, $2, $11, $4, $5, 'FOLLOW_UP', $6, $7, 'SCHEDULED', now(), now())`,
        [
          preApptLinkedId,
          orgId,
          cntLinkedId,
          `sp1_${crypto.randomUUID()}`,
          admId,
          startAt,
          endAt,
          preApptReassignId,
          cntReassignId,
          preApptUnlinkedId,
          cntUnlinkedId,
        ],
      );

      // Apply 0065 cleanly -> linked become (false, stuA), unlinked stays (true, null)
      await migClient.query(migration0065Sql);

      const { rows: initialAppts } = await migClient.query<{
        id: string;
        requires_verified_parent: boolean;
        student_user_id: string | null;
      }>(
        `SELECT "id", "requires_verified_parent", "student_user_id" FROM "appointment" WHERE "id" = ANY($1::text[])`,
        [[preApptLinkedId, preApptReassignId, preApptUnlinkedId]],
      );
      const initMap = new Map(initialAppts.map((r) => [r.id, r]));
      assert.equal(initMap.get(preApptLinkedId)?.requires_verified_parent, false);
      assert.equal(initMap.get(preApptLinkedId)?.student_user_id, stuA.userId);
      assert.equal(initMap.get(preApptReassignId)?.requires_verified_parent, false);
      assert.equal(initMap.get(preApptReassignId)?.student_user_id, stuA.userId);
      assert.equal(initMap.get(preApptUnlinkedId)?.requires_verified_parent, true);
      assert.equal(initMap.get(preApptUnlinkedId)?.student_user_id, null);

      await migClient.query(
        `INSERT INTO "avs_student_assignment"
          ("id", "avs_user_id", "student_user_id", "status", "requires_verified_parent", "start_date", "created_by", "created_at", "updated_at")
         VALUES ($1, $2, $3, 'ACTIVE', true, now(), $4, now(), now())`,
        [postAvsId, `avs2_${crypto.randomUUID()}`, stuA.userId, admId],
      );
      await migClient.query(
        `INSERT INTO "appointment"
          ("id", "organization_id", "contact_id", "assigned_to_user_id", "created_by_user_id", "type", "start_at", "end_at", "status", "requires_verified_parent", "student_user_id", "created_at", "updated_at")
         VALUES
          ($1, $2, $3, $4, $5, 'ASSESSMENT', $6, $7, 'CONFIRMED', true, $8, now(), now()),
          ($9, $2, $10, $4, $5, 'ASSESSMENT', $6, $7, 'CONFIRMED', true, $8, now(), now())`,
        [postApptId, orgId, cntLinkedId, `sp2_${crypto.randomUUID()}`, admId, startAt, endAt, stuA.userId, postApptReassignId, cntReassignId],
      );

      // Roll back -> mutate contacts & insert new rows during rollback window -> reapply
      await migClient.query(rollback0065Sql);

      await migClient.query(`UPDATE "crm_contact" SET "linked_user_id" = $1 WHERE "id" = $2`, [stuB.userId, cntReassignId]);
      await migClient.query(`UPDATE "crm_contact" SET "linked_user_id" = $1 WHERE "id" = $2`, [stuA.userId, cntUnlinkedId]);

      await migClient.query(
        `INSERT INTO "avs_student_assignment"
          ("id", "avs_user_id", "student_user_id", "status", "start_date", "created_by", "created_at", "updated_at")
         VALUES ($1, $2, $3, 'ACTIVE', now(), $4, now(), now())`,
        [rbAvsId, `avs3_${crypto.randomUUID()}`, stuA.userId, admId],
      );
      await migClient.query(
        `INSERT INTO "appointment"
          ("id", "organization_id", "contact_id", "assigned_to_user_id", "created_by_user_id", "type", "start_at", "end_at", "status", "created_at", "updated_at")
         VALUES ($1, $2, $3, $4, $5, 'INFO_MEETING', $6, $7, 'SCHEDULED', now(), now())`,
        [rbApptId, orgId, cntLinkedId, `sp3_${crypto.randomUUID()}`, admId, startAt, endAt],
      );

      await migClient.query(migration0065Sql);

      const { rows: avsPop } = await migClient.query<{ id: string; requires_verified_parent: boolean }>(
        `SELECT "id", "requires_verified_parent" FROM "avs_student_assignment" WHERE "id" = ANY($1::text[])`,
        [[preAvsId, postAvsId, rbAvsId]],
      );
      const avsMap = new Map(avsPop.map((r) => [r.id, r.requires_verified_parent]));
      assert.equal(avsMap.get(preAvsId), false);
      assert.equal(avsMap.get(postAvsId), true);
      assert.equal(avsMap.get(rbAvsId), true);

      const { rows: apptPop } = await migClient.query<{
        id: string;
        requires_verified_parent: boolean;
        student_user_id: string | null;
      }>(
        `SELECT "id", "requires_verified_parent", "student_user_id" FROM "appointment" WHERE "id" = ANY($1::text[])`,
        [[preApptLinkedId, preApptReassignId, postApptReassignId, preApptUnlinkedId, postApptId, rbApptId]],
      );
      const apptMap = new Map(apptPop.map((r) => [r.id, r]));
      // Correctly bound appointments retain ownership & verification tier:
      assert.equal(apptMap.get(preApptLinkedId)?.requires_verified_parent, false);
      assert.equal(apptMap.get(preApptLinkedId)?.student_user_id, stuA.userId);
      assert.equal(apptMap.get(postApptId)?.requires_verified_parent, true);
      assert.equal(apptMap.get(postApptId)?.student_user_id, stuA.userId);
      // Reassigned contact appointments retain child A ownership & revoke legacy tier (never transfer to stuB):
      assert.equal(apptMap.get(preApptReassignId)?.requires_verified_parent, true);
      assert.equal(apptMap.get(preApptReassignId)?.student_user_id, stuA.userId);
      assert.equal(apptMap.get(postApptReassignId)?.requires_verified_parent, true);
      assert.equal(apptMap.get(postApptReassignId)?.student_user_id, stuA.userId);
      // Unlinked contact mutated directly in SQL during rollback stays unassociated (null):
      assert.equal(apptMap.get(preApptUnlinkedId)?.requires_verified_parent, true);
      assert.equal(apptMap.get(preApptUnlinkedId)?.student_user_id, null);
      // Rollback-window insert fails closed:
      assert.equal(apptMap.get(rbApptId)?.requires_verified_parent, true);
      assert.equal(apptMap.get(rbApptId)?.student_user_id, null);

      const { rows: snapDropCheck2 } = await migClient.query<{ avs: string | null; appt: string | null }>(
        `SELECT to_regclass('"_anei_rollback_0065_avs_classification"')::text AS avs, to_regclass('"_anei_rollback_0065_appt_classification"')::text AS appt`,
      );
      assert.equal(snapDropCheck2[0].avs, null);
      assert.equal(snapDropCheck2[0].appt, null);
    } finally {
      await migClient.query(`SET search_path TO public`).catch(() => undefined);
      await migClient.query(`DROP SCHEMA IF EXISTS "${emptySchema}" CASCADE`).catch(() => undefined);
      await migClient.query(`DROP SCHEMA IF EXISTS "${populatedSchema}" CASCADE`).catch(() => undefined);
      await cleanupUsers(migClient, seededUserIds).catch(() => undefined);
      await migClient.end().catch(() => undefined);
    }
  },
);


