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

      // Parent sees non-disclosing PENDING_VERIFICATION state (no student name leaked!)
      const pendingStates = await getParentNonActiveLinkStates(parent.userId);
      assert.equal(pendingStates.length, 1);
      assert.equal(pendingStates[0].state, "PENDING_VERIFICATION");
      assert.equal(pendingStates[0].maskedTarget, maskEmailTarget(student.email));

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
        `select id, intended_approver_user_id from parent_link_invitation where parent_user_id = $1 and status = 'PENDING'`,
        [parent.userId],
      );
      assert.equal(invRows.length, 1);
      const invitationId = invRows[0].id as string;
      assert.equal(invRows[0].intended_approver_user_id, student.userId);

      // Extract token ONLY from intended student's non-disclosing alert URL to test wrong-token rejection
      const { rows: notifs } = await client.query(
        `select href from notifications where user_id = $1 order by created_at desc limit 1`,
        [student.userId],
      );
      assert.equal(notifs.length, 1);
      const hrefUrl = new URL(String(notifs[0].href), "https://anei.local");
      const rawToken = hrefUrl.searchParams.get("familyToken");
      assert.ok(rawToken && rawToken.length > 10);

      // 4. Another user cannot approve
      const bystanderAttempt = await respondToParentLinkInvitation({
        actorUserId: bystander.userId,
        invitationId,
        decision: "APPROVE",
        rawToken,
      });
      assert.equal(bystanderAttempt.kind, "forbidden");

      // Parent cannot self-approve
      const parentAttempt = await respondToParentLinkInvitation({
        actorUserId: parent.userId,
        invitationId,
        decision: "APPROVE",
        rawToken,
      });
      assert.equal(parentAttempt.kind, "forbidden");

      // Bad token fails cleanly for real student
      const badTokenAttempt = await respondToParentLinkInvitation({
        actorUserId: student.userId,
        invitationId,
        decision: "APPROVE",
        rawToken: "tampered-wrong-token-value",
      });
      assert.equal(badTokenAttempt.kind, "invalid_token");

      // 5. Real student approves with valid token -> activates link + grants STUDENT persona
      const approved = await respondToParentLinkInvitation({
        actorUserId: student.userId,
        invitationId,
        decision: "APPROVE",
        rawToken,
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
        rawToken,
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
