import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  parentLinkOrigins,
  parentLinkVerificationStatuses,
  parentLinkInvitationStatuses,
} from "../../src/modules/relationships/domain/permissions";

test("family link lifecycle vocabularies are strictly typed and complete", () => {
  assert.deepEqual([...parentLinkOrigins], [
    "NEW_CHILD",
    "ADMIN",
    "EXISTING_ACCOUNT",
    "LEGACY_BACKFILL",
  ]);
  assert.deepEqual(
    [...parentLinkVerificationStatuses],
    [
      "VERIFIED_NEW_CHILD",
      "VERIFIED_BY_STUDENT",
      "VERIFIED_BY_ADMIN",
      "PENDING_APPROVAL",
      "PENDING_ADMIN_REVIEW",
      "EXPIRED",
      "DECLINED",
      "CANCELLED",
      "LEGACY_UNREVIEWED",
      "REVOKED",
    ],
  );
  assert.deepEqual(
    [...parentLinkInvitationStatuses],
    ["PENDING", "ACCEPTED", "DECLINED", "CANCELLED", "EXPIRED"],
  );
});

test("parent child creation route requires assured session, impersonation guard, and pending invitation workflow", async () => {
  const source = await readFile("src/app/api/parent/children/route.ts", "utf8");
  assert.equal(source.includes("getFreshSession()"), true);
  assert.equal(source.includes("isImpersonationActive(request.headers)"), true);
  assert.equal(source.includes("requestExistingStudentLink("), true);
  assert.equal(source.includes("PENDING_VERIFICATION"), true);
  assert.equal(source.includes("LINK_REVOKED"), true);
  assert.equal(source.includes("CANNOT_LINK_SELF"), true);
  assert.equal(source.includes("status: 202"), true);
});

test("learner parent-link endpoints enforce origin, assured session, impersonation, and rate limiting", async () => {
  const respondRoute = await readFile(
    "src/app/api/account/parent-links/invitations/[id]/respond/route.ts",
    "utf8",
  );
  for (const snippet of [
    "isTrustedMutation(request)",
    "getFreshSession()",
    "isImpersonationActive(request.headers)",
    "consumeRateLimit(",
    "respondToParentLinkInvitation(",
  ]) {
    assert.equal(respondRoute.includes(snippet), true, `missing ${snippet}`);
  }

  const revokeRoute = await readFile(
    "src/app/api/account/parent-links/[id]/route.ts",
    "utf8",
  );
  for (const snippet of [
    "isTrustedMutation(request)",
    "getFreshSession()",
    "isImpersonationActive(request.headers)",
    "consumeRateLimit(",
    "revokeParentStudentLink(",
  ]) {
    assert.equal(revokeRoute.includes(snippet), true, `missing ${snippet}`);
  }

  const cancelRoute = await readFile(
    "src/app/api/parent/children/invitations/[id]/cancel/route.ts",
    "utf8",
  );
  for (const snippet of [
    "isTrustedMutation(request)",
    "getFreshSession()",
    "isImpersonationActive(request.headers)",
    "consumeRateLimit(",
    "cancelParentLinkInvitation(",
  ]) {
    assert.equal(cancelRoute.includes(snippet), true, `missing ${snippet}`);
  }
});

test("care routes use getFreshSession and block parent reads/downloads without active PARENT persona & link", async () => {
  const files = [
    "src/app/api/care/children/[id]/care-team/route.ts",
    "src/app/api/care/children/[id]/documents/route.ts",
    "src/app/api/care/children/[id]/notes/route.ts",
    "src/app/api/care/documents/[id]/download/route.ts",
    "src/app/api/care/conversations/route.ts",
    "src/app/api/care/conversations/[id]/messages/route.ts",
    "src/app/api/care/relationships/request/route.ts",
    "src/app/api/care/relationships/[id]/accept/route.ts",
    "src/app/api/care/relationships/[id]/decline/route.ts",
    "src/app/api/care/relationships/[id]/end/route.ts",
  ];

  for (const path of files) {
    const source = await readFile(path, "utf8");
    assert.equal(source.includes("getFreshSession()"), true, `${path} must use getFreshSession()`);
    assert.equal(
      source.includes("auth.api.getSession"),
      false,
      `${path} must not bypass auth_session_assurance with raw auth.api.getSession`,
    );
  }
});

test("care relationships queries no longer bypass revoked parent links via requestedByUserId", async () => {
  const queries = await readFile("src/server/queries/care-relationships.ts", "utf8");
  assert.equal(queries.includes("isParentAuthorizedForCareAssignment("), true);
  assert.equal(
    queries.includes("eq(careRelationship.requestedByUserId, parentUserId)"),
    false,
    "getParentCareRequests must never fallback to requestedByUserId when a parent link was revoked",
  );
});

test("care document download authorizes on every fresh fetch and never returns an external S3 presigned URL directly", async () => {
  const routeSrc = await readFile("src/app/api/care/documents/[id]/download/route.ts", "utf8");
  const serviceSrc = await readFile("src/server/services/care-notes-documents.ts", "utf8");

  assert.equal(routeSrc.includes("getFreshSession()"), true);
  assert.equal(routeSrc.includes("authorizeCareDocumentDownload("), true);
  assert.equal(routeSrc.includes("getPrivateObjectBytes("), true);
  assert.equal(routeSrc.includes("private, no-store"), true);

  assert.equal(serviceSrc.includes("authorizeCareDocumentDownload("), true);
  assert.equal(serviceSrc.includes("/api/care/documents/${authResult.document.id}/download?raw=1"), true);
  assert.equal(serviceSrc.includes("signedDownloadUrl("), false);
});

test("persisted notifications never store raw tokens and sendCareMessage serializes inside db.transaction", async () => {
  const relService = await readFile("src/server/services/relationships.ts", "utf8");
  const careMsgService = await readFile("src/server/services/care-messaging.ts", "utf8");
  const relQueries = await readFile("src/server/queries/relationships.ts", "utf8");

  assert.equal(relService.includes("familyToken="), false, "persisted notification links must never embed raw tokens");
  assert.equal(relService.includes("/dashboard/profil#family-access"), true);
  assert.equal(relService.includes("acquireFamilyPairLock"), true);
  assert.equal(relService.includes("acquireFamilyRequestLock"), true);

  assert.equal(careMsgService.includes("acquireFamilyPairLock(tx"), true);
  assert.equal(relQueries.includes("requestId:"), true);
  assert.equal(relQueries.includes("mapInvitationToNonActiveItem"), true);
  assert.equal(relService.includes("reconciledFromOpaque: true"), true);
});
