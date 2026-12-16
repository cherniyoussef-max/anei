import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluatePreviewReadOnlyGate,
  IMPERSONATION_COOKIE_NAME,
  IMPERSONATION_TTL_MS,
  signImpersonationToken,
  verifyImpersonationToken,
  type ImpersonationPayload,
} from "@/server/auth/impersonation-token";
import { hasAdminPermission } from "@/modules/admin/domain/permissions";

function makePreviewPayload(overrides: Partial<ImpersonationPayload> = {}): ImpersonationPayload {
  const now = Date.now();
  return {
    impersonatorId: "a0000000-0000-0000-0000-000000000001",
    impersonatorName: "Admin ANEI",
    impersonatorEmail: "admin@anei.local",
    targetUserId: "u0000000-0000-0000-0000-000000000010",
    targetUserName: "Sonia Ben Salem",
    targetUserEmail: "parent@anei.local",
    startedAt: now,
    expiresAt: now + IMPERSONATION_TTL_MS,
    mode: "preview",
    previewPersona: "PARENT",
    ...overrides,
  };
}

function makeCookieRequest(method: string, path: string, token: string, extraHeaders: Record<string, string> = {}) {
  return {
    method,
    url: `http://localhost:3211${path}`,
    headers: new Headers({
      cookie: `${IMPERSONATION_COOKIE_NAME}=${encodeURIComponent(token)}`,
      ...extraHeaders,
    }),
  };
}

test("View-As: signs and verifies a mode=preview token with persona claim", () => {
  const payload = makePreviewPayload({ previewPersona: "TEACHER" });
  const token = signImpersonationToken(payload);
  const verified = verifyImpersonationToken(token);

  assert.notEqual(verified, null);
  assert.equal(verified?.mode, "preview");
  assert.equal(verified?.previewPersona, "TEACHER");
  assert.equal(verified?.impersonatorId, payload.impersonatorId);
  assert.equal(verified?.targetUserId, payload.targetUserId);
});

test("View-As: rejects tampered payload, invalid mode/persona, and expired preview token", () => {
  const validToken = signImpersonationToken(makePreviewPayload());
  const [, validSig] = validToken.split(".");

  const tamperedTarget = Buffer.from(
    JSON.stringify(makePreviewPayload({ targetUserId: "u0000000-0000-0000-0000-000000000999" })),
  ).toString("base64url");
  assert.equal(verifyImpersonationToken(`${tamperedTarget}.${validSig}`), null);

  const invalidPersonaToken = signImpersonationToken({
    ...makePreviewPayload(),
    previewPersona: "SUPER_ADMIN" as never,
  });
  assert.equal(verifyImpersonationToken(invalidPersonaToken), null);

  const invalidModeToken = signImpersonationToken({
    ...makePreviewPayload(),
    mode: "escalate" as never,
  });
  assert.equal(verifyImpersonationToken(invalidModeToken), null);

  const expiredToken = signImpersonationToken(
    makePreviewPayload({
      startedAt: Date.now() - IMPERSONATION_TTL_MS - 10_000,
      expiresAt: Date.now() - 1_000,
    }),
  );
  assert.equal(verifyImpersonationToken(expiredToken), null);
});

test("View-As read-only gate: blocks mutating methods across real API routes and server actions", () => {
  const token = signImpersonationToken(makePreviewPayload());

  const blockedMutations: Array<{ method: string; path: string; headers?: Record<string, string> }> = [
    { method: "PUT", path: "/api/progress" },
    { method: "POST", path: "/api/payments/create" },
    { method: "POST", path: "/api/payments/verify" },
    { method: "POST", path: "/api/payments/mock/complete" },
    { method: "PATCH", path: "/api/account/profile" },
    { method: "POST", path: "/api/auth/change-email" },
    { method: "POST", path: "/api/auth/change-password" },
    { method: "POST", path: "/api/auth/sign-out" },
    { method: "POST", path: "/api/contact" },
    { method: "POST", path: "/api/ai/chat" },
    { method: "POST", path: "/api/storage/upload" },
    { method: "POST", path: "/api/storage/chunked-upload" },
    { method: "POST", path: "/api/care/conversations/conv-1/messages" },
    { method: "POST", path: "/api/avs/bookings" },
    { method: "PATCH", path: "/api/avs/bookings/booking-1" },
    { method: "DELETE", path: "/api/parent/children/child-1" },
    { method: "POST", path: "/api/admin/users/u-1/role" },
    { method: "POST", path: "/api/admin/impersonate" },
    { method: "POST", path: "/fr/parent", headers: { "next-action": "action-id-123" } },
    { method: "POST", path: "/ar/dashboard", headers: { purpose: "prefetch" } },
  ];

  for (const item of blockedMutations) {
    const verdict = evaluatePreviewReadOnlyGate(
      makeCookieRequest(item.method, item.path, token, item.headers),
    );
    assert.equal(verdict.blocked, true, `Expected ${item.method} ${item.path} to be blocked`);
    if (verdict.blocked) {
      assert.equal(verdict.status, 403);
      assert.equal(verdict.body.error, "PREVIEW_READ_ONLY");
    }
  }
});

test("View-As read-only gate: allows GET/HEAD/OPTIONS, exit/switch routes, and normal impersonation", () => {
  const previewToken = signImpersonationToken(makePreviewPayload());

  for (const safe of [
    { method: "GET", path: "/fr/parent" },
    { method: "GET", path: "/api/account/export" },
    { method: "GET", path: "/api/care/notifications" },
    { method: "HEAD", path: "/api/progress" },
    { method: "OPTIONS", path: "/api/payments/create" },
    { method: "POST", path: "/api/admin/view-as/exit" },
    { method: "POST", path: "/api/admin/impersonate/exit" },
    { method: "POST", path: "/api/admin/view-as" },
  ]) {
    const verdict = evaluatePreviewReadOnlyGate(makeCookieRequest(safe.method, safe.path, previewToken));
    assert.equal(verdict.blocked, false, `Expected ${safe.method} ${safe.path} to be allowed`);
  }

  // Normal support impersonation (non-preview) must not be blocked by preview gate
  const supportToken = signImpersonationToken({
    impersonatorId: "a0000000-0000-0000-0000-000000000001",
    impersonatorName: "Super Admin",
    impersonatorEmail: "admin@anei.local",
    targetUserId: "u0000000-0000-0000-0000-000000000009",
    targetUserName: "Amal",
    targetUserEmail: "learner@anei.local",
    startedAt: Date.now(),
    expiresAt: Date.now() + IMPERSONATION_TTL_MS,
  });
  const supportVerdict = evaluatePreviewReadOnlyGate(
    makeCookieRequest("POST", "/api/learning/live/123/join", supportToken),
  );
  assert.equal(supportVerdict.blocked, false);

  // Tampered/bogus cookie must not trigger preview gate
  const bogusVerdict = evaluatePreviewReadOnlyGate(
    makeCookieRequest("POST", "/api/contact", "tampered.token"),
  );
  assert.equal(bogusVerdict.blocked, false);
});

test("View-As permissions: personas.preview is granted to SUPPORT ADMIN and SUPER_ADMIN only", () => {
  assert.equal(hasAdminPermission("SUPER_ADMIN", "personas.preview"), true);
  assert.equal(hasAdminPermission("ADMIN", "personas.preview", ["SUPPORT"]), true);
  assert.equal(hasAdminPermission("ADMIN", "personas.preview", ["FINANCE"]), false);
  assert.equal(hasAdminPermission("ADMIN", "personas.preview", []), false);
  assert.equal(hasAdminPermission("USER", "personas.preview"), false);
  assert.equal(hasAdminPermission(null, "personas.preview"), false);
});
