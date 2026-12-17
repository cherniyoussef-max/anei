process.env.STORAGE_PROVIDER = "s3-compatible";
process.env.STORAGE_BUCKET = "anei-test-bucket";
process.env.STORAGE_REGION = "us-east-1";
process.env.STORAGE_ACCESS_KEY_ID = "test-access-key-id";
process.env.STORAGE_SECRET_ACCESS_KEY = "test-secret-access-key";

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Client } from "pg";
import {
  cancelParentLinkInvitation,
  createNewChildProfileLink,
  maskEmailTarget,
  requestExistingStudentLink,
  respondToParentLinkInvitation,
  revokeParentStudentLink,
} from "../../src/server/services/relationships";
import {
  canParentAccessStudent,
  getLinkedStudentsForParent,
  getParentNonActiveLinkStates,
  getStudentFamilyAccessOverview,
  hasActiveParentLink,
  resolveCareConversationAccess,
} from "../../src/server/queries/relationships";
import {
  getCareConversationsForUser,
  getCareMessages,
} from "../../src/server/queries/care-messaging";
import { sendCareMessage } from "../../src/server/services/care-messaging";
import { getParentCareRequests } from "../../src/server/queries/care-relationships";
import {
  createSessionNote,
  getPresignedCareDocumentDownload,
  registerCareDocument,
} from "../../src/server/services/care-notes-documents";
import {
  getChildCareTeam,
  getParentAllChildrenCareSummary,
  getSharedDocumentsForChild,
  getSharedNotesForChild,
} from "../../src/server/queries/care-notes-documents";
import {
  digestsEqual,
  generateInvitationToken,
  hashInvitationToken,
  hashParentLinkToken,
} from "../../src/server/security/invitation-crypto";

const url =
  process.env.TEST_DATABASE_URL ??
  (process.env.NODE_ENV !== "production"
    ? "postgresql://anei:anei@127.0.0.1:5432/anei"
    : undefined);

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

async function seedUser(
  client: Client,
  name: string,
  emailPrefix: string,
  role: "USER" | "ADMIN" = "USER",
) {
  const userId = crypto.randomUUID();
  const email = `${emailPrefix}-${userId}@example.test`;
  await client.query(
    `insert into "user" (id, name, email, email_verified, role, profile_type, created_at, updated_at)
     values ($1, $2, $3, true, $4, 'learner', now(), now())`,
    [userId, name, email, role],
  );
  return { userId, email };
}

async function seedPersona(
  client: Client,
  userId: string,
  persona: "PARENT" | "STUDENT" | "SPECIALIST",
  status: "ACTIVE" | "PENDING_REVIEW" = "ACTIVE",
) {
  await client.query(
    `insert into persona_membership (id, user_id, persona, status, is_primary, created_at, updated_at)
     values ($1, $2, $3, $4, true, now(), now())`,
    [crypto.randomUUID(), userId, persona, status],
  );
}

async function cleanupAll(client: Client, userIds: string[]) {
  if (userIds.length === 0) return;
  await client.query(
    `delete from audit_logs where actor_user_id = any($1) or entity_id = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from care_access_log where actor_user_id = any($1) or student_id = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from care_document where uploaded_by_user_id = any($1) or student_id = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from specialist_session_note where specialist_user_id = any($1) or student_id = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from care_message where sender_user_id = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from care_conversation_participant where user_id = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from care_conversation where specialist_user_id = any($1) or student_user_id = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from specialist_student_assignment where specialist_user_id = any($1) or student_user_id = any($1) or requested_by_user_id = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from parent_link_invitation where parent_user_id = any($1) or student_user_id = any($1)`,
    [userIds],
  );
  await client.query(
    `delete from parent_student_link where parent_user_id = any($1) or student_user_id = any($1)`,
    [userIds],
  );
  await client.query(`delete from notifications where user_id = any($1)`, [userIds]);
  await client.query(`delete from persona_membership where user_id = any($1)`, [userIds]);
  await client.query(`delete from user_profile where user_id = any($1)`, [userIds]);
  await client.query(`delete from "user" where id = any($1::text[])`, [userIds]);
}

test.after(async () => {
  const { pool } = await import("../../src/server/db");
  await pool.end().catch(() => undefined);
});

test("invitation token hashing uses separate domain from account invitations and masks emails safely", () => {
  const raw = generateInvitationToken();
  const parentDigest = hashParentLinkToken(raw);
  const accountDigest = hashInvitationToken(raw);

  assert.notEqual(parentDigest, raw);
  assert.notEqual(parentDigest, accountDigest);
  assert.equal(digestsEqual(parentDigest, hashParentLinkToken(raw)), true);
  assert.equal(digestsEqual(parentDigest, accountDigest), false);
  assert.equal(maskEmailTarget("amira.salem@example.test"), "am***@example.test");
  assert.equal(maskEmailTarget("a@b.tn"), "a***@b.tn");
});

test("existing student link requires student approval, suppresses disclosure until approved, blocks replay & self-link", async () => {
  await withClient(async (client) => {
    const parent = await seedUser(client, "Parent Youssef", "parent-existing");
    await seedPersona(client, parent.userId, "PARENT");

    // Existing account with NO STUDENT persona beforehand
    const student = await seedUser(client, "Apprenant Karim", "student-no-persona");
    const bystander = await seedUser(client, "Curieux Autre", "bystander");
    await seedPersona(client, bystander.userId, "STUDENT");

    const trackedUsers = [parent.userId, student.userId, bystander.userId];

    try {
      // 1. Self-link fails cleanly
      const selfRes = await requestExistingStudentLink({
        parentUserId: parent.userId,
        parentEmail: parent.email,
        existingStudentEmail: parent.email,
        relationshipType: "FATHER",
      });
      assert.equal(selfRes.kind, "self_link");

      // 2. Unknown email gives same opaque acceptance without creating link rows
      const unknownRes = await requestExistingStudentLink({
        parentUserId: parent.userId,
        parentEmail: parent.email,
        existingStudentEmail: "nobody-anywhere-999@example.test",
        relationshipType: "FATHER",
      });
      assert.equal(unknownRes.kind, "accepted_opaque");
      assert.equal(unknownRes.dispatched, false);

      // 3. Valid existing target creates PENDING link + PENDING invitation without mutating STUDENT persona
      const reqRes = await requestExistingStudentLink({
        parentUserId: parent.userId,
        parentEmail: parent.email,
        existingStudentEmail: student.email,
        relationshipType: "FATHER",
      });
      assert.equal(reqRes.kind, "accepted_opaque");
      assert.equal(reqRes.dispatched, true);

      // No STUDENT persona mutation prior to approval
      const { rows: earlyPersonas } = await client.query(
        `select persona, status from persona_membership where user_id = $1`,
        [student.userId],
      );
      assert.equal(earlyPersonas.length, 0);

      // Parent has zero active access yet
      assert.equal(await hasActiveParentLink(parent.userId, student.userId), false);
      assert.equal(await canParentAccessStudent(parent.userId, student.userId), false);
      assert.equal((await getLinkedStudentsForParent(parent.userId)).length, 0);

      // Parent sees non-disclosing PENDING_VERIFICATION states identically for BOTH matched & unmatched requests (zero account enumeration)
      const pendingStates = await getParentNonActiveLinkStates(parent.userId);
      assert.equal(pendingStates.length, 2);
      const matchedState = pendingStates.find((s) => s.maskedTarget === maskEmailTarget(student.email));
      const unmatchedState = pendingStates.find((s) => s.maskedTarget === maskEmailTarget("nobody-anywhere-999@example.test"));
      assert.ok(matchedState && unmatchedState);
      assert.equal(matchedState.state, "PENDING_VERIFICATION");
      assert.equal(unmatchedState.state, "PENDING_VERIFICATION");
      assert.deepEqual(Object.keys(matchedState).sort(), Object.keys(unmatchedState).sort());
      assert.ok(matchedState.invitationId && unmatchedState.invitationId);

      // Replay while PENDING deduplicates rather than spawning duplicate invitations
      const replayReq = await requestExistingStudentLink({
        parentUserId: parent.userId,
        parentEmail: parent.email,
        existingStudentEmail: student.email,
        relationshipType: "FATHER",
      });
      assert.equal(replayReq.kind, "accepted_opaque");
      assert.equal(replayReq.replayed, true);

      const { rows: invRows } = await client.query(
        `select id, intended_approver_user_id from parent_link_invitation where parent_user_id = $1 and student_user_id = $2 and status = 'PENDING'`,
        [parent.userId, student.userId],
      );
      assert.equal(invRows.length, 1);
      const invitationId = invRows[0].id as string;
      assert.equal(invRows[0].intended_approver_user_id, student.userId);

      // Notification href must NEVER contain a raw token or ?familyToken=
      const { rows: notifs } = await client.query(
        `select href from notifications where user_id = $1 order by created_at desc limit 1`,
        [student.userId],
      );
      assert.equal(notifs.length, 1);
      assert.equal(String(notifs[0].href), "/dashboard/profil#family-access");
      assert.equal(String(notifs[0].href).includes("familyToken"), false);

      // 4. Another user cannot approve
      const bystanderAttempt = await respondToParentLinkInvitation({
        actorUserId: bystander.userId,
        invitationId,
        decision: "APPROVE",
      });
      assert.equal(bystanderAttempt.kind, "forbidden");

      // Parent cannot self-approve
      const parentAttempt = await respondToParentLinkInvitation({
        actorUserId: parent.userId,
        invitationId,
        decision: "APPROVE",
      });
      assert.equal(parentAttempt.kind, "forbidden");

      // Bad token still fails cleanly if an explicit token is supplied
      const badTokenAttempt = await respondToParentLinkInvitation({
        actorUserId: student.userId,
        invitationId,
        decision: "APPROVE",
        rawToken: "tampered-wrong-token-value",
      });
      assert.equal(badTokenAttempt.kind, "invalid_token");

      // 5. Real recipient approves in-app without needing any raw URL token -> activates link + grants STUDENT persona
      const approved = await respondToParentLinkInvitation({
        actorUserId: student.userId,
        invitationId,
        decision: "APPROVE",
      });
      assert.equal(approved.kind, "ok");

      assert.equal(await canParentAccessStudent(parent.userId, student.userId), true);
      const { rows: grantedPersonas } = await client.query(
        `select persona, status from persona_membership where user_id = $1 and persona = 'STUDENT'`,
        [student.userId],
      );
      assert.equal(grantedPersonas.length, 1);
      assert.equal(grantedPersonas[0].status, "ACTIVE");

      // 6. Replaying approval fails safely
      const replayApprove = await respondToParentLinkInvitation({
        actorUserId: student.userId,
        invitationId,
        decision: "APPROVE",
      });
      assert.equal(replayApprove.kind, "already_resolved");
    } finally {
      await cleanupAll(client, trackedUsers);
    }
  });
});

test("expiration, parent cancellation, and new-child creation lifecycle", async () => {
  await withClient(async (client) => {
    const parent = await seedUser(client, "Parent Salma", "parent-exp");
    await seedPersona(client, parent.userId, "PARENT");
    const student = await seedUser(client, "Apprenant Lina", "student-exp");
    await seedPersona(client, student.userId, "STUDENT");
    const trackedUsers: string[] = [parent.userId, student.userId];

    try {
      // Managed child profile stays immediately active & verified
      const newChild = await createNewChildProfileLink(parent.userId, "fr", {
        firstName: "Sami",
        lastName: "Tounsi",
        relationshipType: "MOTHER",
      });
      assert.equal(newChild.kind, "ok");
      trackedUsers.push(newChild.studentId);
      assert.equal(await canParentAccessStudent(parent.userId, newChild.studentId), true);

      // Existing link -> cancel by parent
      await requestExistingStudentLink({
        parentUserId: parent.userId,
        parentEmail: parent.email,
        existingStudentEmail: student.email,
        relationshipType: "MOTHER",
      });
      const overview = await getStudentFamilyAccessOverview(student.userId);
      assert.equal(overview.pendingInvitations.length, 1);
      const cancelRes = await cancelParentLinkInvitation({
        actorUserId: parent.userId,
        invitationId: overview.pendingInvitations[0].invitationId,
      });
      assert.equal(cancelRes.kind, "ok");

      // New request -> force expire past 72h -> verify expiry blocks approval
      await requestExistingStudentLink({
        parentUserId: parent.userId,
        parentEmail: parent.email,
        existingStudentEmail: student.email,
        relationshipType: "MOTHER",
      });
      const overview2 = await getStudentFamilyAccessOverview(student.userId);
      assert.equal(overview2.pendingInvitations.length, 1);
      const expInviteId = overview2.pendingInvitations[0].invitationId;
      await client.query(
        `update parent_link_invitation set expires_at = now() - interval '1 hour' where id = $1`,
        [expInviteId],
      );
      const expiredRespond = await respondToParentLinkInvitation({
        actorUserId: student.userId,
        invitationId: expInviteId,
        decision: "APPROVE",
      });
      assert.equal(expiredRespond.kind, "expired");
    } finally {
      await cleanupAll(client, trackedUsers);
    }
  });
});

test("revocation blocks parent reads/writes/downloads/care-requests immediately, blocks REVOKED retries, and preserves remaining guardian & specialist access", async () => {
  await withClient(async (client) => {
    const parentA = await seedUser(client, "Parent A", "parent-a");
    const parentB = await seedUser(client, "Parent B", "parent-b");
    const student = await seedUser(client, "Enfant Multi", "student-multi");
    const specialist = await seedUser(client, "Dr. Spec", "spec-multi");

    await seedPersona(client, parentA.userId, "PARENT");
    await seedPersona(client, parentB.userId, "PARENT");
    await seedPersona(client, student.userId, "STUDENT");
    await seedPersona(client, specialist.userId, "SPECIALIST");

    const trackedUsers = [
      parentA.userId,
      parentB.userId,
      student.userId,
      specialist.userId,
    ];

    try {
      // Link both parents & verify both active
      const linkAId = crypto.randomUUID();
      const linkBId = crypto.randomUUID();
      await client.query(
        `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
         values
           ($1, $2, $4, 'FATHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $2, now(), now()),
           ($3, $5, $4, 'MOTHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $5, now(), now())`,
        [linkAId, parentA.userId, linkBId, student.userId, parentB.userId],
      );

      // Active specialist assignment initiated by Parent A (tests requestedByUserId bypass removal!)
      const assignmentId = crypto.randomUUID();
      await client.query(
        `insert into specialist_student_assignment (id, specialist_user_id, student_user_id, requested_by_user_id, status, consent_accepted_at, consent_version, start_date, created_by, created_at, updated_at)
         values ($1, $2, $3, $4, 'ACTIVE', now(), 'v1', now(), $4, now(), now())`,
        [assignmentId, specialist.userId, student.userId, parentA.userId],
      );

      const convId = crypto.randomUUID();
      await client.query(
        `insert into care_conversation (id, specialist_user_id, student_user_id, care_relationship_id, status, created_at, updated_at)
         values ($1, $2, $3, $4, 'OPEN', now(), now())`,
        [convId, specialist.userId, student.userId, assignmentId],
      );
      await client.query(
        `insert into care_conversation_participant (id, conversation_id, user_id, role, created_at)
         values
           ($1, $2, $3, 'SPECIALIST', now()),
           ($4, $2, $5, 'PARENT', now()),
           ($6, $2, $7, 'PARENT', now())`,
        [
          crypto.randomUUID(),
          convId,
          specialist.userId,
          crypto.randomUUID(),
          parentA.userId,
          crypto.randomUUID(),
          parentB.userId,
        ],
      );

      // Specialist adds shared session note + shared document
      const noteRes = await createSessionNote(specialist.userId, {
        assignmentId,
        title: "Bilan partagé",
        content: "Progrès réguliers observés.",
        visibility: "SHARED",
        sessionDate: new Date(),
      });
      assert.equal(noteRes.kind, "ok");

      const docRes = await registerCareDocument(specialist.userId, {
        assignmentId,
        fileName: "bilan.pdf",
        objectKey: `care/${student.userId}/bilan-${crypto.randomUUID()}.pdf`,
        mimeType: "application/pdf",
        sizeBytes: 2048,
        title: "Bilan partagé PDF",
        documentType: "ASSESSMENT",
        visibility: "SHARED",
      });
      if (docRes.kind !== "ok") {
        throw new Error(`Expected registerCareDocument ok, got ${docRes.kind}`);
      }

      // Sanity: Parent A works before revocation
      assert.ok(await getChildCareTeam(student.userId, parentA.userId));
      assert.equal((await getSharedNotesForChild(student.userId, parentA.userId))?.length, 1);
      assert.equal((await getSharedDocumentsForChild(student.userId, parentA.userId))?.length, 1);
      assert.equal((await getPresignedCareDocumentDownload(parentA.userId, docRes.id)).kind, "ok");
      assert.equal((await getCareConversationsForUser(parentA.userId)).length, 1);
      assert.ok(await getCareMessages(parentA.userId, convId));
      assert.equal((await getParentCareRequests(parentA.userId)).length, 1);

      // Student revokes Parent A
      const revRes = await revokeParentStudentLink({
        actorUserId: student.userId,
        linkId: linkAId,
        isAdmin: false,
      });
      assert.equal(revRes.kind, "ok");

      // Parent A is immediately cut off from every care endpoint & query
      assert.equal(await canParentAccessStudent(parentA.userId, student.userId), false);
      assert.equal(await getChildCareTeam(student.userId, parentA.userId), null);
      assert.equal(await getSharedNotesForChild(student.userId, parentA.userId), null);
      assert.equal(await getSharedDocumentsForChild(student.userId, parentA.userId), null);
      assert.equal((await getParentAllChildrenCareSummary(parentA.userId)).length, 0);
      assert.equal(
        (await getPresignedCareDocumentDownload(parentA.userId, docRes.id)).kind,
        "forbidden",
      );
      assert.equal((await getCareConversationsForUser(parentA.userId)).length, 0);
      assert.equal(await getCareMessages(parentA.userId, convId), null);
      assert.deepEqual(await resolveCareConversationAccess(parentA.userId, convId), {
        allowed: false,
      });
      assert.equal(
        (
          await sendCareMessage({
            callerUserId: parentA.userId,
            conversationId: convId,
            content: "Tentative après révocation",
          })
        ).kind,
        "forbidden",
      );
      assert.equal((await getParentCareRequests(parentA.userId)).length, 0);

      // Retrying REVOKED link is permanently blocked
      const retryRevoked = await requestExistingStudentLink({
        parentUserId: parentA.userId,
        parentEmail: parentA.email,
        existingStudentEmail: student.email,
        relationshipType: "FATHER",
      });
      assert.equal(retryRevoked.kind, "revoked");

      // Remaining guardian (Parent B) & Specialist retain active access + clinical history
      assert.equal(await canParentAccessStudent(parentB.userId, student.userId), true);
      assert.ok(await getChildCareTeam(student.userId, parentB.userId));
      assert.equal((await getSharedNotesForChild(student.userId, parentB.userId))?.length, 1);
      assert.equal((await getPresignedCareDocumentDownload(parentB.userId, docRes.id)).kind, "ok");
      assert.ok(await getCareMessages(parentB.userId, convId));
      assert.equal(
        (
          await sendCareMessage({
            callerUserId: parentB.userId,
            conversationId: convId,
            content: "Message guardian B toujours actif",
          })
        ).kind,
        "ok",
      );
      assert.equal(
        (
          await sendCareMessage({
            callerUserId: specialist.userId,
            conversationId: convId,
            content: "Suivi spécialiste maintenu",
          })
        ).kind,
        "ok",
      );

      // Persona removal alone blocks Parent B despite active link row
      await client.query(
        `update persona_membership set status = 'SUSPENDED' where user_id = $1 and persona = 'PARENT'`,
        [parentB.userId],
      );
      assert.equal(await canParentAccessStudent(parentB.userId, student.userId), false);
      assert.equal(
        (await getPresignedCareDocumentDownload(parentB.userId, docRes.id)).kind,
        "forbidden",
      );
    } finally {
      await cleanupAll(client, trackedUsers);
    }
  });
});

test("parallel duplicate family-link requests are idempotent for both matched and unmatched targets", async () => {
  await withClient(async (client) => {
    const parent = await seedUser(client, "Parent Concurrent", "parent-conc-req");
    await seedPersona(client, parent.userId, "PARENT");
    const student = await seedUser(client, "Student Concurrent", "student-conc-req");
    await seedPersona(client, student.userId, "STUDENT");
    const trackedUsers: string[] = [parent.userId, student.userId];

    try {
      const unmatchedEmail = `parallel-unknown-${crypto.randomUUID()}@example.test`;

      const [matchedResults, unmatchedResults] = await Promise.all([
        Promise.all(
          Array.from({ length: 6 }, () =>
            requestExistingStudentLink({
              parentUserId: parent.userId,
              parentEmail: parent.email,
              existingStudentEmail: student.email,
              relationshipType: "FATHER",
            }),
          ),
        ),
        Promise.all(
          Array.from({ length: 6 }, () =>
            requestExistingStudentLink({
              parentUserId: parent.userId,
              parentEmail: parent.email,
              existingStudentEmail: unmatchedEmail,
              relationshipType: "MOTHER",
            }),
          ),
        ),
      ]);

      for (const r of matchedResults) assert.equal(r.kind, "accepted_opaque");
      for (const r of unmatchedResults) assert.equal(r.kind, "accepted_opaque");

      assert.equal(
        matchedResults.filter((r) => r.kind === "accepted_opaque" && !r.replayed).length,
        1,
      );
      assert.equal(
        matchedResults.filter((r) => r.kind === "accepted_opaque" && Boolean(r.replayed)).length,
        5,
      );
      assert.equal(
        unmatchedResults.filter((r) => r.kind === "accepted_opaque" && !r.replayed).length,
        1,
      );
      assert.equal(
        unmatchedResults.filter((r) => r.kind === "accepted_opaque" && Boolean(r.replayed)).length,
        5,
      );

      const { rows: invCountRows } = await client.query<{ cnt: string }>(
        `select count(*)::text as cnt from parent_link_invitation where parent_user_id = $1 and status = 'PENDING'`,
        [parent.userId],
      );
      assert.equal(invCountRows[0]?.cnt, "2");

      const parentStates = await getParentNonActiveLinkStates(parent.userId);
      assert.equal(parentStates.length, 2);
      assert.deepEqual(
        Object.keys(parentStates[0]!).sort(),
        Object.keys(parentStates[1]!).sort(),
      );
    } finally {
      await cleanupAll(client, trackedUsers);
    }
  });
});

test("overlapping approval and revocation always serialize cleanly without leaving an active link", async () => {
  await withClient(async (client) => {
    const trackedUsers: string[] = [];

    try {
      for (let trial = 0; trial < 5; trial++) {
        const parent = await seedUser(client, `Parent Race ${trial}`, `parent-ar-${trial}`);
        const student = await seedUser(client, `Student Race ${trial}`, `student-ar-${trial}`);
        await seedPersona(client, parent.userId, "PARENT");
        await seedPersona(client, student.userId, "STUDENT");
        trackedUsers.push(parent.userId, student.userId);

        await requestExistingStudentLink({
          parentUserId: parent.userId,
          parentEmail: parent.email,
          existingStudentEmail: student.email,
          relationshipType: "FATHER",
        });

        const overview = await getStudentFamilyAccessOverview(student.userId);
        assert.equal(overview.pendingInvitations.length, 1);
        const { invitationId, linkId } = overview.pendingInvitations[0]!;

        const [approveRes, revokeRes] = await Promise.all([
          respondToParentLinkInvitation({
            actorUserId: student.userId,
            invitationId,
            decision: "APPROVE",
          }),
          revokeParentStudentLink({
            actorUserId: student.userId,
            linkId,
            isAdmin: false,
          }),
        ]);

        assert.equal(revokeRes.kind, "ok");
        assert.ok(approveRes.kind === "ok" || approveRes.kind === "revoked");

        const { rows: linkRows } = await client.query<{ status: string; verification_status: string }>(
          `select status, verification_status from parent_student_link where id = $1`,
          [linkId],
        );
        assert.equal(linkRows[0]?.status, "REVOKED");
        assert.equal(linkRows[0]?.verification_status, "REVOKED");
        assert.equal(await canParentAccessStudent(parent.userId, student.userId), false);
      }
    } finally {
      await cleanupAll(client, trackedUsers);
    }
  });
});

test("overlapping revocation and care message write enforce permission inside write transaction", async () => {
  await withClient(async (client) => {
    const trackedUsers: string[] = [];

    try {
      for (let trial = 0; trial < 5; trial++) {
        const parent = await seedUser(client, `Parent MsgRace ${trial}`, `parent-mr-${trial}`);
        const student = await seedUser(client, `Student MsgRace ${trial}`, `student-mr-${trial}`);
        const specialist = await seedUser(client, `Spec MsgRace ${trial}`, `spec-mr-${trial}`);
        await seedPersona(client, parent.userId, "PARENT");
        await seedPersona(client, student.userId, "STUDENT");
        await seedPersona(client, specialist.userId, "SPECIALIST");
        trackedUsers.push(parent.userId, student.userId, specialist.userId);

        const linkId = crypto.randomUUID();
        await client.query(
          `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
           values ($1, $2, $3, 'MOTHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $2, now(), now())`,
          [linkId, parent.userId, student.userId],
        );

        const assignmentId = crypto.randomUUID();
        await client.query(
          `insert into specialist_student_assignment (id, specialist_user_id, student_user_id, requested_by_user_id, status, consent_accepted_at, consent_version, start_date, created_by, created_at, updated_at)
           values ($1, $2, $3, $4, 'ACTIVE', now(), 'v1', now(), $4, now(), now())`,
          [assignmentId, specialist.userId, student.userId, parent.userId],
        );

        const convId = crypto.randomUUID();
        await client.query(
          `insert into care_conversation (id, specialist_user_id, student_user_id, care_relationship_id, status, created_at, updated_at)
           values ($1, $2, $3, $4, 'OPEN', now(), now())`,
          [convId, specialist.userId, student.userId, assignmentId],
        );
        await client.query(
          `insert into care_conversation_participant (id, conversation_id, user_id, role, created_at)
           values ($1, $2, $3, 'SPECIALIST', now()), ($4, $2, $5, 'PARENT', now())`,
          [crypto.randomUUID(), convId, specialist.userId, crypto.randomUUID(), parent.userId],
        );

        const [revokeRes, msgRes] = await Promise.all([
          revokeParentStudentLink({
            actorUserId: student.userId,
            linkId,
            isAdmin: false,
          }),
          sendCareMessage({
            callerUserId: parent.userId,
            conversationId: convId,
            content: `Concurrent message trial ${trial}`,
          }),
        ]);

        assert.equal(revokeRes.kind, "ok");
        assert.ok(msgRes.kind === "ok" || msgRes.kind === "forbidden");

        if (msgRes.kind === "ok") {
          const { rows: timestamps } = await client.query<{ ok: boolean }>(
            `select (select created_at from care_message where id = $1) <= (select revoked_at from parent_student_link where id = $2) as ok`,
            [msgRes.messageId, linkId],
          );
          assert.equal(timestamps[0]?.ok, true, "persisted message timestamp must never post-date link revocation");
        }

        // Subsequent message strictly rejected
        const afterRevoke = await sendCareMessage({
          callerUserId: parent.userId,
          conversationId: convId,
          content: "After revocation must fail",
        });
        assert.equal(afterRevoke.kind, "forbidden");
      }
    } finally {
      await cleanupAll(client, trackedUsers);
    }
  });
});

test("request -> recipient signup -> retry -> approval reconciles pending request under lock without early activation", async () => {
  await withClient(async (client) => {
    const trackedUsers: string[] = [];

    try {
      const parent = await seedUser(client, "Parent Reconcile", "parent-rec");
      const bystander = await seedUser(client, "Bystander Reconcile", "bystander-rec");
      await seedPersona(client, parent.userId, "PARENT");
      await seedPersona(client, bystander.userId, "STUDENT");
      trackedUsers.push(parent.userId, bystander.userId);

      // Subcase A: Same relationshipType across unmatched request -> signup -> retry -> approval
      const lateEmail = `late-signup-${crypto.randomUUID().slice(0, 8)}@example.test`;
      const initialReq = await requestExistingStudentLink({
        parentUserId: parent.userId,
        parentEmail: parent.email,
        existingStudentEmail: lateEmail,
        relationshipType: "FATHER",
      });
      assert.equal(initialReq.kind, "accepted_opaque");
      assert.equal(initialReq.dispatched, false);

      const { rows: preSignupInvRows } = await client.query<{
        id: string;
        parent_student_link_id: string | null;
      }>(
        `select id, parent_student_link_id from parent_link_invitation where parent_user_id = $1 and status = 'PENDING'`,
        [parent.userId],
      );
      assert.equal(preSignupInvRows.length, 1);
      assert.equal(preSignupInvRows[0]?.parent_student_link_id, null);

      const preStates = await getParentNonActiveLinkStates(parent.userId);
      assert.equal(preStates.length, 1);
      assert.equal(preStates[0]?.state, "PENDING_VERIFICATION");
      assert.equal(preStates[0]?.relationshipType, "FATHER");
      assert.ok(preStates[0]?.invitationId);
      assert.equal((await getLinkedStudentsForParent(parent.userId)).length, 0);

      // Recipient now registers an eligible non-admin account (still no STUDENT persona)
      const lateRecipientId = crypto.randomUUID();
      await client.query(
        `insert into "user" (id, name, email, email_verified, role, profile_type, created_at, updated_at)
         values ($1, 'Late Signup Recipient', $2, true, 'USER', 'learner', now(), now())`,
        [lateRecipientId, lateEmail],
      );
      trackedUsers.push(lateRecipientId);

      // Even after signup, bystander cannot approve opaque row and no active link exists
      const earlyBystander = await respondToParentLinkInvitation({
        actorUserId: bystander.userId,
        invitationId: preSignupInvRows[0]!.id,
        decision: "APPROVE",
      });
      assert.equal(earlyBystander.kind, "forbidden");
      assert.equal(await hasActiveParentLink(parent.userId, lateRecipientId), false);

      // Parent retries same target -> reconciles current pending row onto registered recipient internally
      // WITHOUT changing public replayed flag, requestId, expiry, or visible timestamps, and WITHOUT activating
      const retryReq = await requestExistingStudentLink({
        parentUserId: parent.userId,
        parentEmail: parent.email,
        existingStudentEmail: lateEmail,
        relationshipType: "FATHER",
      });
      assert.equal(retryReq.kind, "accepted_opaque");
      assert.equal(retryReq.dispatched, true);
      assert.equal(retryReq.replayed, true);

      // Link exists only in PENDING, zero active access, zero STUDENT persona prior to consent
      assert.equal(await hasActiveParentLink(parent.userId, lateRecipientId), false);
      assert.equal((await getLinkedStudentsForParent(parent.userId)).length, 0);
      const { rows: earlyPersonas } = await client.query(
        `select persona from persona_membership where user_id = $1`,
        [lateRecipientId],
      );
      assert.equal(earlyPersonas.length, 0);

      // Single current PENDING invitation bound cleanly to lateRecipient
      const { rows: postRetryInvs } = await client.query<{
        id: string;
        parent_student_link_id: string | null;
        intended_approver_user_id: string | null;
      }>(
        `select id, parent_student_link_id, intended_approver_user_id from parent_link_invitation
         where parent_user_id = $1 and status = 'PENDING'`,
        [parent.userId],
      );
      assert.equal(postRetryInvs.length, 1);
      const reconciledInvId = postRetryInvs[0]!.id;
      assert.equal(reconciledInvId, preStates[0]!.requestId);
      assert.ok(postRetryInvs[0]!.parent_student_link_id);
      assert.equal(postRetryInvs[0]!.intended_approver_user_id, lateRecipientId);

      const postRetryStates = await getParentNonActiveLinkStates(parent.userId);
      assert.equal(postRetryStates.length, 1);
      assert.equal(postRetryStates[0]?.state, "PENDING_VERIFICATION");
      assert.equal(postRetryStates[0]?.invitationId, reconciledInvId);
      assert.equal(postRetryStates[0]?.expiresAt?.toISOString(), preStates[0]?.expiresAt?.toISOString());
      assert.equal(postRetryStates[0]?.updatedAt.toISOString(), preStates[0]?.updatedAt.toISOString());

      // Notification created for intended recipient without any raw token
      const { rows: notifs } = await client.query<{ href: string }>(
        `select href from notifications where user_id = $1 order by created_at desc limit 1`,
        [lateRecipientId],
      );
      assert.equal(notifs.length, 1);
      assert.equal(notifs[0]?.href, "/dashboard/profil#family-access");

      // Immediate second retry deduplicates cleanly as idempotent replay
      const dupRetry = await requestExistingStudentLink({
        parentUserId: parent.userId,
        parentEmail: parent.email,
        existingStudentEmail: lateEmail,
        relationshipType: "FATHER",
      });
      assert.equal(dupRetry.kind, "accepted_opaque");
      assert.equal(dupRetry.replayed, true);

      // Bystander and Parent remain blocked; only intended recipient can approve
      assert.equal(
        (
          await respondToParentLinkInvitation({
            actorUserId: bystander.userId,
            invitationId: reconciledInvId,
            decision: "APPROVE",
          })
        ).kind,
        "forbidden",
      );
      assert.equal(
        (
          await respondToParentLinkInvitation({
            actorUserId: parent.userId,
            invitationId: reconciledInvId,
            decision: "APPROVE",
          })
        ).kind,
        "forbidden",
      );

      const approved = await respondToParentLinkInvitation({
        actorUserId: lateRecipientId,
        invitationId: reconciledInvId,
        decision: "APPROVE",
      });
      assert.equal(approved.kind, "ok");
      assert.equal(await hasActiveParentLink(parent.userId, lateRecipientId), true);
      assert.equal((await getLinkedStudentsForParent(parent.userId)).length, 1);
      assert.equal((await getParentNonActiveLinkStates(parent.userId)).length, 0);

      // Subcase B: Relationship-type change on post-signup retry also keeps 1 current PENDING request
      const late2Email = `late-rel-${crypto.randomUUID().slice(0, 8)}@example.test`;
      await requestExistingStudentLink({
        parentUserId: parent.userId,
        parentEmail: parent.email,
        existingStudentEmail: late2Email,
        relationshipType: "FATHER",
      });
      const late2Id = crypto.randomUUID();
      await client.query(
        `insert into "user" (id, name, email, email_verified, role, profile_type, created_at, updated_at)
         values ($1, 'Late Rel Recipient', $2, true, 'USER', 'learner', now(), now())`,
        [late2Id, late2Email],
      );
      trackedUsers.push(late2Id);

      const relRetry = await requestExistingStudentLink({
        parentUserId: parent.userId,
        parentEmail: parent.email,
        existingStudentEmail: late2Email,
        relationshipType: "MOTHER",
      });
      assert.equal(relRetry.kind, "accepted_opaque");
      assert.equal(relRetry.dispatched, true);
      assert.equal(await hasActiveParentLink(parent.userId, late2Id), false);

      const { rows: late2Pending } = await client.query<{
        id: string;
        relationship_type: string;
        intended_approver_user_id: string | null;
      }>(
        `select id, relationship_type, intended_approver_user_id from parent_link_invitation
         where parent_user_id = $1 and student_user_id = $2 and status = 'PENDING'`,
        [parent.userId, late2Id],
      );
      assert.equal(late2Pending.length, 1);
      assert.equal(late2Pending[0]?.relationship_type, "MOTHER");
      assert.equal(late2Pending[0]?.intended_approver_user_id, late2Id);

      const late2StatesBefore = await getParentNonActiveLinkStates(parent.userId);
      assert.deepEqual(
        late2StatesBefore.map((s) => ({ state: s.state, rel: s.relationshipType })),
        [
          { state: "PENDING_VERIFICATION", rel: "MOTHER" },
          { state: "CANCELLED", rel: "FATHER" },
        ],
      );

      assert.equal(
        (
          await respondToParentLinkInvitation({
            actorUserId: bystander.userId,
            invitationId: late2Pending[0]!.id,
            decision: "APPROVE",
          })
        ).kind,
        "forbidden",
      );
      const late2Approved = await respondToParentLinkInvitation({
        actorUserId: late2Id,
        invitationId: late2Pending[0]!.id,
        decision: "APPROVE",
      });
      assert.equal(late2Approved.kind, "ok");
      assert.equal((await getParentNonActiveLinkStates(parent.userId)).length, 0);
    } finally {
      await cleanupAll(client, trackedUsers);
    }
  });
});

test("matched and unmatched parent-visible request histories match consistently across retry, cancellation, expiry, and relationship-type changes", async () => {
  await withClient(async (client) => {
    const trackedUsers: string[] = [];

    function normalizeHistory(
      items: Awaited<ReturnType<typeof getParentNonActiveLinkStates>>,
      expectedMask: string,
    ) {
      return items.map((item) => {
        const keys = Object.keys(item).sort();
        assert.deepEqual(keys, [
          "expiresAt",
          "invitationId",
          "maskedTarget",
          "relationshipType",
          "requestId",
          "state",
          "updatedAt",
        ]);
        assert.equal(item.maskedTarget, expectedMask);
        return {
          state: item.state,
          relationshipType: item.relationshipType,
          hasInvitationId: item.invitationId !== null,
          keys,
        };
      });
    }

    try {
      const parentMatched = await seedUser(client, "Parent Matched Hist", "p-hist-m");
      const parentUnmatched = await seedUser(client, "Parent Unmatched Hist", "p-hist-u");
      const matchedTarget = await seedUser(client, "Hidden Child Name", "hidden-child");
      await seedPersona(client, parentMatched.userId, "PARENT");
      await seedPersona(client, parentUnmatched.userId, "PARENT");
      await seedPersona(client, matchedTarget.userId, "STUDENT");
      trackedUsers.push(parentMatched.userId, parentUnmatched.userId, matchedTarget.userId);

      const unmatchedEmail = `hist-unmatched-${crypto.randomUUID().slice(0, 8)}@example.test`;
      const matchedMask = maskEmailTarget(matchedTarget.email);
      const unmatchedMask = maskEmailTarget(unmatchedEmail);

      // 1. Initial request (FATHER)
      await requestExistingStudentLink({
        parentUserId: parentMatched.userId,
        parentEmail: parentMatched.email,
        existingStudentEmail: matchedTarget.email,
        relationshipType: "FATHER",
      });
      await requestExistingStudentLink({
        parentUserId: parentUnmatched.userId,
        parentEmail: parentUnmatched.email,
        existingStudentEmail: unmatchedEmail,
        relationshipType: "FATHER",
      });

      let mHist = await getParentNonActiveLinkStates(parentMatched.userId);
      let uHist = await getParentNonActiveLinkStates(parentUnmatched.userId);
      assert.deepEqual(normalizeHistory(mHist, matchedMask), normalizeHistory(uHist, unmatchedMask));
      assert.equal(mHist.length, 1);

      // 2. Retry same relationship (FATHER) while unexpired -> idempotent replay
      const mReplay = await requestExistingStudentLink({
        parentUserId: parentMatched.userId,
        parentEmail: parentMatched.email,
        existingStudentEmail: matchedTarget.email,
        relationshipType: "FATHER",
      });
      const uReplay = await requestExistingStudentLink({
        parentUserId: parentUnmatched.userId,
        parentEmail: parentUnmatched.email,
        existingStudentEmail: unmatchedEmail,
        relationshipType: "FATHER",
      });
      assert.equal(mReplay.kind === "accepted_opaque" && Boolean(mReplay.replayed), true);
      assert.equal(uReplay.kind === "accepted_opaque" && Boolean(uReplay.replayed), true);

      mHist = await getParentNonActiveLinkStates(parentMatched.userId);
      uHist = await getParentNonActiveLinkStates(parentUnmatched.userId);
      assert.deepEqual(normalizeHistory(mHist, matchedMask), normalizeHistory(uHist, unmatchedMask));
      assert.equal(mHist.length, 1);

      // 3. Relationship-type change (FATHER -> MOTHER)
      await requestExistingStudentLink({
        parentUserId: parentMatched.userId,
        parentEmail: parentMatched.email,
        existingStudentEmail: matchedTarget.email,
        relationshipType: "MOTHER",
      });
      await requestExistingStudentLink({
        parentUserId: parentUnmatched.userId,
        parentEmail: parentUnmatched.email,
        existingStudentEmail: unmatchedEmail,
        relationshipType: "MOTHER",
      });

      mHist = await getParentNonActiveLinkStates(parentMatched.userId);
      uHist = await getParentNonActiveLinkStates(parentUnmatched.userId);
      assert.deepEqual(normalizeHistory(mHist, matchedMask), normalizeHistory(uHist, unmatchedMask));
      assert.equal(mHist.length, 2);

      // 4. Cancellation of current pending request
      assert.equal(
        (
          await cancelParentLinkInvitation({
            actorUserId: parentMatched.userId,
            invitationId: mHist[0]!.invitationId!,
          })
        ).kind,
        "ok",
      );
      assert.equal(
        (
          await cancelParentLinkInvitation({
            actorUserId: parentUnmatched.userId,
            invitationId: uHist[0]!.invitationId!,
          })
        ).kind,
        "ok",
      );

      mHist = await getParentNonActiveLinkStates(parentMatched.userId);
      uHist = await getParentNonActiveLinkStates(parentUnmatched.userId);
      assert.deepEqual(normalizeHistory(mHist, matchedMask), normalizeHistory(uHist, unmatchedMask));
      assert.equal(mHist.length, 2);

      // 5. Retry after cancellation (GUARDIAN)
      await requestExistingStudentLink({
        parentUserId: parentMatched.userId,
        parentEmail: parentMatched.email,
        existingStudentEmail: matchedTarget.email,
        relationshipType: "GUARDIAN",
      });
      await requestExistingStudentLink({
        parentUserId: parentUnmatched.userId,
        parentEmail: parentUnmatched.email,
        existingStudentEmail: unmatchedEmail,
        relationshipType: "GUARDIAN",
      });

      mHist = await getParentNonActiveLinkStates(parentMatched.userId);
      uHist = await getParentNonActiveLinkStates(parentUnmatched.userId);
      assert.deepEqual(normalizeHistory(mHist, matchedMask), normalizeHistory(uHist, unmatchedMask));
      assert.equal(mHist.length, 3);

      // 6. Expiry before retry
      await client.query(
        `update parent_link_invitation set expires_at = now() - interval '1 hour'
         where id = any($1::text[])`,
        [[mHist[0]!.invitationId!, uHist[0]!.invitationId!]],
      );

      mHist = await getParentNonActiveLinkStates(parentMatched.userId);
      uHist = await getParentNonActiveLinkStates(parentUnmatched.userId);
      assert.deepEqual(normalizeHistory(mHist, matchedMask), normalizeHistory(uHist, unmatchedMask));
      assert.equal(mHist[0]?.state, "EXPIRED");
      assert.equal(mHist[0]?.invitationId, null);

      // 7. Retry after expiry (FATHER)
      await requestExistingStudentLink({
        parentUserId: parentMatched.userId,
        parentEmail: parentMatched.email,
        existingStudentEmail: matchedTarget.email,
        relationshipType: "FATHER",
      });
      await requestExistingStudentLink({
        parentUserId: parentUnmatched.userId,
        parentEmail: parentUnmatched.email,
        existingStudentEmail: unmatchedEmail,
        relationshipType: "FATHER",
      });

      mHist = await getParentNonActiveLinkStates(parentMatched.userId);
      uHist = await getParentNonActiveLinkStates(parentUnmatched.userId);
      assert.deepEqual(normalizeHistory(mHist, matchedMask), normalizeHistory(uHist, unmatchedMask));
      assert.deepEqual(
        mHist.map((s) => `${s.state}:${s.relationshipType}:${s.invitationId !== null}`),
        [
          "PENDING_VERIFICATION:FATHER:true",
          "EXPIRED:GUARDIAN:false",
          "CANCELLED:MOTHER:false",
          "CANCELLED:FATHER:false",
        ],
      );
      // Child still hidden (zero active links)
      assert.equal((await getLinkedStudentsForParent(parentMatched.userId)).length, 0);
    } finally {
      await cleanupAll(client, trackedUsers);
    }
  });
});

test("overlapping approval and retry never overwrite ACCEPTED invitation back to CANCELLED", async () => {
  await withClient(async (client) => {
    const trackedUsers: string[] = [];

    try {
      // 1. Deterministic interleaving: hold family-pair lock while retry waits past its request-lock read
      const parentDet = await seedUser(client, "Parent Det Race", "p-det-race");
      const studentDet = await seedUser(client, "Student Det Race", "s-det-race");
      await seedPersona(client, parentDet.userId, "PARENT");
      await seedPersona(client, studentDet.userId, "STUDENT");
      trackedUsers.push(parentDet.userId, studentDet.userId);

      await requestExistingStudentLink({
        parentUserId: parentDet.userId,
        parentEmail: parentDet.email,
        existingStudentEmail: studentDet.email,
        relationshipType: "FATHER",
      });

      const { rows: detInvRows } = await client.query<{
        id: string;
        parent_student_link_id: string;
      }>(
        `select id, parent_student_link_id from parent_link_invitation
         where parent_user_id = $1 and student_user_id = $2 and status = 'PENDING'`,
        [parentDet.userId, studentDet.userId],
      );
      assert.equal(detInvRows.length, 1);
      const detInvId = detInvRows[0]!.id;
      const detLinkId = detInvRows[0]!.parent_student_link_id;

      await withClient(async (holderClient) => {
        const pairKey = `${parentDet.userId}:${studentDet.userId}`;
        await holderClient.query("BEGIN");
        await holderClient.query(
          `select pg_advisory_xact_lock(hashtext('family-pair'), hashtext($1))`,
          [pairKey],
        );

        // Start retry with changed relationshipType (worst-case: would cancel inv if stale read was trusted!)
        const retryPromise = requestExistingStudentLink({
          parentUserId: parentDet.userId,
          parentEmail: parentDet.email,
          existingStudentEmail: studentDet.email,
          relationshipType: "MOTHER",
        });

        // Deterministically wait until PostgreSQL shows retryPromise blocked on the advisory lock
        let waiting = false;
        for (let i = 0; i < 60; i++) {
          const { rows: waitRows } = await client.query(
            `select 1 from pg_locks l
             join pg_stat_activity a on a.pid = l.pid
             where l.locktype = 'advisory'
               and l.granted = false
               and a.pid <> pg_backend_pid()
               and a.datname = current_database()
             limit 1`,
          );
          if (waitRows.length > 0) {
            waiting = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 15));
        }
        assert.equal(waiting, true, "retry transaction should be blocked on family-pair advisory lock");

        // Approval completes under the pair lock and commits BEFORE retry can proceed past pair lock
        await holderClient.query(
          `update parent_link_invitation
           set status = 'ACCEPTED', responded_at = now(), responded_by_user_id = $2, updated_at = now()
           where id = $1 and status = 'PENDING'`,
          [detInvId, studentDet.userId],
        );
        await holderClient.query(
          `update parent_student_link
           set status = 'ACTIVE', verification_status = 'VERIFIED_BY_STUDENT', verified_at = now(), verified_by_user_id = $2, updated_at = now()
           where id = $1 and status = 'PENDING'`,
          [detLinkId, studentDet.userId],
        );
        await holderClient.query("COMMIT");

        const retryOutcome = await retryPromise;
        assert.equal(retryOutcome.kind, "already_active");
      });

      const { rows: finalDetState } = await client.query<{
        link_status: string;
        inv_status: string;
      }>(
        `select psl.status as link_status, pli.status as inv_status
         from parent_student_link psl
         join parent_link_invitation pli on pli.id = $2
         where psl.id = $1`,
        [detLinkId, detInvId],
      );
      assert.equal(finalDetState[0]?.link_status, "ACTIVE");
      assert.equal(finalDetState[0]?.inv_status, "ACCEPTED");

      // 2. Real parallel approve vs retry race across multiple trials (unchanged and relationship-changed retries)
      for (let trial = 0; trial < 6; trial++) {
        const p = await seedUser(client, `Parent Par ${trial}`, `p-par-${trial}`);
        const s = await seedUser(client, `Student Par ${trial}`, `s-par-${trial}`);
        await seedPersona(client, p.userId, "PARENT");
        await seedPersona(client, s.userId, "STUDENT");
        trackedUsers.push(p.userId, s.userId);

        await requestExistingStudentLink({
          parentUserId: p.userId,
          parentEmail: p.email,
          existingStudentEmail: s.email,
          relationshipType: "FATHER",
        });

        const overview = await getStudentFamilyAccessOverview(s.userId);
        const invId = overview.pendingInvitations[0]!.invitationId;
        const retryRel = trial % 2 === 0 ? "FATHER" : "MOTHER";

        const [approveRes, retryRes] = await Promise.all([
          respondToParentLinkInvitation({
            actorUserId: s.userId,
            invitationId: invId,
            decision: "APPROVE",
          }),
          requestExistingStudentLink({
            parentUserId: p.userId,
            parentEmail: p.email,
            existingStudentEmail: s.email,
            relationshipType: retryRel,
          }),
        ]);

        const { rows: finalRows } = await client.query<{
          link_status: string;
          inv_status: string;
        }>(
          `select psl.status as link_status, pli.status as inv_status
           from parent_student_link psl
           join parent_link_invitation pli on pli.id = $3
           where psl.parent_user_id = $1 and psl.student_user_id = $2`,
          [p.userId, s.userId, invId],
        );

        if (approveRes.kind === "ok") {
          if (retryRel === "FATHER") {
            // When relationshipType is unchanged, retry can acquire the pair lock
            // first and return an idempotent replay without cancelling invId.
            assert.ok(retryRes.kind === "already_active" || retryRes.kind === "accepted_opaque");
          } else {
            assert.equal(retryRes.kind, "already_active");
          }
          assert.equal(finalRows[0]?.link_status, "ACTIVE");
          assert.equal(finalRows[0]?.inv_status, "ACCEPTED");
        } else {
          // Only possible if relationship change cancelled invId ahead of approveRes
          assert.equal(approveRes.kind, "already_resolved");
          assert.equal(retryRel, "MOTHER");
          assert.equal(finalRows[0]?.link_status, "PENDING");
          assert.equal(finalRows[0]?.inv_status, "CANCELLED");
        }
      }
    } finally {
      await cleanupAll(client, trackedUsers);
    }
  });
});
