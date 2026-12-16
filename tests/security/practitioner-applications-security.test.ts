import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { classifyStorageObjectAccess } from "../../src/app/api/storage/files/[...key]/policy";
import {
  signDocumentOpenToken,
  verifyDocumentOpenToken,
} from "../../src/server/practitioner-applications/signed-token";

const SECRET = "test-secret-for-unit-signing-only-1234567890";

test("signed document token validates actor/document and strictly rejects expired or tampered tokens", () => {
  const issuedAt = 1_700_000_000_000;
  const { token } = signDocumentOpenToken(
    { docId: "doc-1", actorId: "admin-1", ttlSeconds: 60, nowMs: issuedAt },
    SECRET,
  );

  // Valid within TTL
  const ok = verifyDocumentOpenToken(token, "doc-1", SECRET, issuedAt + 30_000);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.payload.actorId, "admin-1");
    assert.equal(ok.payload.docId, "doc-1");
  }

  // Expired after TTL
  const expired = verifyDocumentOpenToken(token, "doc-1", SECRET, issuedAt + 61_000);
  assert.deepEqual(expired, { ok: false, reason: "EXPIRED" });

  // Wrong document id
  const wrongDoc = verifyDocumentOpenToken(token, "doc-2", SECRET, issuedAt + 10_000);
  assert.deepEqual(wrongDoc, { ok: false, reason: "DOCUMENT_MISMATCH" });

  // Tampered token
  const tampered = `${token.slice(0, -2)}xx`;
  const invalid = verifyDocumentOpenToken(tampered, "doc-1", SECRET, issuedAt + 10_000);
  assert.deepEqual(invalid, { ok: false, reason: "INVALID_SIGNATURE" });
});

test("generic /api/storage/files policy always denies practitioner-applications keys (never public)", () => {
  for (const mime of ["application/pdf", "image/jpeg", "image/png", "image/svg+xml"]) {
    assert.deepEqual(
      classifyStorageObjectAccess("practitioner-applications/app-1/doc-1.pdf", mime),
      { access: "deny" },
    );
    assert.deepEqual(
      classifyStorageObjectAccess("staging/practitioner-applications/app-1/doc-1.jpg", mime),
      { access: "deny" },
    );
  }
});

test("document file download route enforces session, token expiry, actor match, and owner/verification.manage check", async () => {
  const source = await readFile(
    "src/app/api/practitioner-applications/documents/[docId]/file/route.ts",
    "utf8",
  );
  assert.equal(source.includes("getFreshSession()"), true);
  assert.equal(source.includes("verifyDocumentSignedToken(token, doc.id)"), true);
  assert.equal(source.includes("SIGNED_URL_EXPIRED"), true);
  assert.equal(source.includes("verified.payload.actorId !== session.user.id"), true);
  assert.equal(source.includes('"verification.manage"'), true);
  assert.equal(source.includes("else if (!isOwner)"), true);
  assert.equal(source.includes("private, no-store"), true);
  assert.equal(source.includes('"X-Content-Type-Options": "nosniff"'), true);
});

test("admin verification routes strictly enforce verification.manage permission and origin/rate checks", async () => {
  const adminRoutes = [
    "src/app/api/admin/practitioner-applications/route.ts",
    "src/app/api/admin/practitioner-applications/[id]/route.ts",
    "src/app/api/admin/practitioner-applications/[id]/documents/[docId]/open-url/route.ts",
    "src/app/api/admin/practitioner-applications/[id]/documents/[docId]/review/route.ts",
    "src/app/api/admin/practitioner-applications/[id]/advance/route.ts",
    "src/app/api/admin/practitioner-applications/[id]/assign-exam/route.ts",
    "src/app/api/admin/practitioner-applications/[id]/interview/route.ts",
    "src/app/api/admin/practitioner-applications/[id]/decision/route.ts",
    "src/app/api/admin/practitioner-approvals/[id]/route.ts",
  ];

  for (const file of adminRoutes) {
    const source = await readFile(file, "utf8");
    assert.equal(
      source.includes('getAdminSessionFor("verification.manage")'),
      true,
      `${file} must gate on verification.manage`,
    );
    if (source.includes("export async function POST") || source.includes("export async function PATCH")) {
      assert.equal(source.includes("isTrustedMutation(request)"), true, `${file} must check origin`);
      assert.equal(source.includes("adminMutationRateLimit("), true, `${file} must rate-limit`);
    }
  }

  const adminPage = await readFile("src/app/[locale]/admin/verification/page.tsx", "utf8");
  assert.equal(adminPage.includes('requireAdminPermission(locale, "verification.manage")'), true);
});

test("learner mutation routes enforce preview read-only guard, origin check, session, and rate limit", async () => {
  const learnerMutatingRoutes = [
    "src/app/api/practitioner-applications/route.ts",
    "src/app/api/practitioner-applications/[id]/route.ts",
    "src/app/api/practitioner-applications/[id]/submit/route.ts",
    "src/app/api/practitioner-applications/[id]/withdraw/route.ts",
    "src/app/api/practitioner-applications/[id]/verify-exam/route.ts",
    "src/app/api/practitioner-applications/[id]/documents/route.ts",
  ];

  for (const file of learnerMutatingRoutes) {
    const source = await readFile(file, "utf8");
    assert.equal(source.includes("isTrustedMutation(request)"), true, `${file} missing origin check`);
    assert.equal(source.includes("rejectIfPreviewReadOnly(request.headers)"), true, `${file} missing preview block`);
    assert.equal(source.includes("getFreshSession()"), true, `${file} missing getFreshSession`);
    assert.equal(source.includes("consumeRateLimit("), true, `${file} missing rate limit`);
  }
});

test("cron route is protected by CRON_SECRET with timingSafeEqual", async () => {
  const cronSource = await readFile("src/app/api/cron/practitioner-applications/route.ts", "utf8");
  assert.equal(cronSource.includes("process.env.CRON_SECRET"), true);
  assert.equal(cronSource.includes("timingSafeEqual("), true);
});

test("Round 1 security: every admin verification action route maps OWN_APPLICATION to 403 and service guards all admin mutations with audit logging", async () => {
  const adminMutatingRoutes = [
    "src/app/api/admin/practitioner-applications/[id]/documents/[docId]/open-url/route.ts",
    "src/app/api/admin/practitioner-applications/[id]/documents/[docId]/review/route.ts",
    "src/app/api/admin/practitioner-applications/[id]/advance/route.ts",
    "src/app/api/admin/practitioner-applications/[id]/assign-exam/route.ts",
    "src/app/api/admin/practitioner-applications/[id]/interview/route.ts",
    "src/app/api/admin/practitioner-applications/[id]/decision/route.ts",
    "src/app/api/admin/practitioner-approvals/[id]/route.ts",
  ];

  for (const file of adminMutatingRoutes) {
    const source = await readFile(file, "utf8");
    assert.equal(
      source.includes('"OWN_APPLICATION"'),
      true,
      `${file} must explicitly handle OWN_APPLICATION error`,
    );
    assert.equal(source.includes("403"), true, `${file} must return HTTP 403 for OWN_APPLICATION`);
  }

  const serviceSource = await readFile("src/server/practitioner-applications/service.ts", "utf8");
  assert.equal(serviceSource.includes("async function guardNotOwnApplication("), true);
  assert.equal(serviceSource.includes('"practitioner_application.self_action_denied"'), true);

  const guardedActions = [
    "document.open",
    "document.review",
    "exam.assign",
    "exam.sync",
    "step.advance:",
    "interview.record",
    "decision.approve",
    "decision.reject",
    "approval.set_level",
    "approval.suspend",
    "approval.renew",
  ];

  for (const action of guardedActions) {
    assert.equal(
      serviceSource.includes(action),
      true,
      `service.ts must guard ${action} with guardNotOwnApplication`,
    );
  }
});

