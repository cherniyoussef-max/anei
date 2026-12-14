import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  getCrossDomainCohortAnalytics,
  getCrossDomainFunnelAnalytics,
  getCrossDomainUsageAnalytics,
  setCrossDomainAnalyticsDbForTests,
} from "@/server/queries/admin-cross-domain-analytics";
import { resolveAnalyticsWindow } from "@/modules/analytics/domain/filters";

test("Phase 13 security: authorization enforces SUPER_ADMIN boundary, org membership, and no-store headers", async () => {
  const [authSrc, httpSrc, pageSrc] = await Promise.all([
    readFile("src/server/services/admin-analytics-auth.ts", "utf8"),
    readFile("src/server/services/admin-analytics-http.ts", "utf8"),
    readFile("src/app/[locale]/admin/analytics/page.tsx", "utf8"),
  ]);

  // Global access strictly requires SUPER_ADMIN
  assert.equal(authSrc.includes("!isSuperAdmin"), true);
  assert.equal(authSrc.includes('if (!requestedOrg || requestedOrg === "all")'), true);
  assert.equal(authSrc.includes('organizationRoleAtLeast(row.role as OrganizationRole, "STAFF")'), true);
  assert.equal(authSrc.includes('eq(organization.status, "ACTIVE")'), true);
  assert.equal(authSrc.includes('eq(organizationMembership.status, "ACTIVE")'), true);

  // HTTP layer enforces live fresh admin session, no-store caching, and sanitized 503 error payload
  assert.equal(httpSrc.includes('getAdminSessionFor("overview.read")'), true);
  assert.equal(httpSrc.includes('"private, no-store"'), true);
  assert.equal(httpSrc.includes('{ error: "ANALYTICS_UNAVAILABLE" }'), true);

  // Server page never grants non-SUPER_ADMIN global fallback
  assert.equal(pageSrc.includes('if (!isSuperAdmin && rawOrg === "all")'), true);
  assert.equal(pageSrc.includes("notFound()"), true);
});

test("Phase 13 security: analytics queries never select PII columns", async () => {
  const querySrc = await readFile("src/server/queries/admin-cross-domain-analytics.ts", "utf8");
  for (const pii of ["first_name", "last_name", "email", "whatsapp_opt_in_phone", "c.phone", "u.name"]) {
    assert.equal(querySrc.includes(pii), false, `Aggregate analytics query must not select PII (${pii})`);
  }
});

test("Phase 13 security: DB failures propagate cleanly from all 3 query functions without returning fabricated zeroes", async () => {
  const win = resolveAnalyticsWindow({ period: "7d", timezone: "Africa/Tunis" });
  const scope = { scope: "organization" as const, organizationId: "11111111-1111-4111-8111-111111111111" };

  setCrossDomainAnalyticsDbForTests((() => {
    return Promise.reject(new Error("SELECT * FROM crm_contact WHERE secret_token='abc' PG_RELATION_FAIL"));
  }) as never);

  try {
    await assert.rejects(() => getCrossDomainFunnelAnalytics(scope, win));
    await assert.rejects(() => getCrossDomainCohortAnalytics(scope, win));
    await assert.rejects(() => getCrossDomainUsageAnalytics(scope, win));
  } finally {
    setCrossDomainAnalyticsDbForTests(null);
  }
});
