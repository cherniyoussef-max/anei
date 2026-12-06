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

