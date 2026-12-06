import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("admin user query keeps pagination and sort fields server controlled", async () => {
  const source = await readFile("src/modules/admin/queries/admin-users.ts", "utf8");
  assert.equal(source.includes("limit ${filter.pageSize} offset ${offset}"), true);
  assert.equal(source.includes("userSortFields.includes"), true);
  assert.equal(source.includes("sql.raw("), false);
  assert.equal(source.includes("select *"), false);
});

test("admin analytics aggregate in PostgreSQL and provide empty-data defaults", async () => {
  const source = await readFile("src/modules/admin/queries/admin-analytics.ts", "utf8");
  assert.equal(source.includes("count(*)"), true);
  assert.equal(source.includes("group by"), true);
  assert.equal(source.includes("?? 0"), true);
});

test("admin users and dashboard caches degrade to a direct DB read on Redis outage instead of throwing", async () => {
  const [usersSource, analyticsSource] = await Promise.all([
    readFile("src/modules/admin/queries/admin-users.ts", "utf8"),
    readFile("src/modules/admin/queries/admin-analytics.ts", "utf8"),
  ]);

  // getRedis() (via the swappable redisResolver seam) rejects on a failed
  // connect; every call site must catch that so a Redis outage falls back
  // to the DB query instead of failing the page.
  assert.equal(usersSource.includes("redisResolver().catch("), true);
  assert.equal(usersSource.includes("redis.get(cacheKey).catch(() => null)"), true);
  assert.equal(usersSource.match(/\.catch\(\(\) => undefined\)/g)?.length, 2, "both list and detail cache writes must be fault-tolerant");

  assert.equal(analyticsSource.includes("redisResolver().catch("), true);
  assert.equal(analyticsSource.includes("redis.get(cacheKey).catch(() => null)"), true);
  assert.equal(analyticsSource.includes(".catch(() => undefined)"), true);
});

// Behavioral coverage for the corrupt-cache-degrades-to-DB path lives in
// tests/integration/admin-cache-corruption.test.ts (these modules are
// server-only and require --conditions=react-server to import directly).
test("admin cache corruption is never logged with String(error), since JSON.parse's SyntaxError can embed the malformed payload", async () => {
  const [usersSource, analyticsSource] = await Promise.all([
    readFile("src/modules/admin/queries/admin-users.ts", "utf8"),
    readFile("src/modules/admin/queries/admin-analytics.ts", "utf8"),
  ]);

  assert.equal(usersSource.includes('error instanceof Error ? error.name : "unknown"'), true);
  assert.equal(analyticsSource.includes('error instanceof Error ? error.name : "unknown"'), true);
});

test("Google provider is conditional and credentials remain server-only", async () => {
  const [authSource, clientSource, formSource] = await Promise.all([
    readFile("src/server/auth/index.ts", "utf8"),
    readFile("src/lib/auth-client.ts", "utf8"),
    readFile("src/components/interactive/AuthForm.tsx", "utf8"),
  ]);
  assert.equal(authSource.includes("socialProviders: googleAuthConfigured"), true);
  assert.equal(authSource.includes("clientSecret: env.GOOGLE_CLIENT_SECRET"), true);
  assert.equal(clientSource.includes("GOOGLE_CLIENT_SECRET"), false);
  assert.equal(formSource.includes('provider: "google"'), true);
  assert.equal(authSource.includes("oneTap()"), false);
  assert.equal(authSource.includes("encryptOAuthTokens: true"), true);
});

test("admin analytics and operations contain no runtime DDL, no 0::int placeholders, and no silent zero/fake-row fallbacks", async () => {
  const [analyticsSource, operationsSource, adminPageSource, usersSource, learningSource] = await Promise.all([
    readFile("src/modules/admin/queries/admin-analytics.ts", "utf8"),
    readFile("src/modules/admin/queries/admin-operations.ts", "utf8"),
    readFile("src/app/[locale]/admin/page.tsx", "utf8"),
    readFile("src/modules/admin/queries/admin-users.ts", "utf8"),
    readFile("src/modules/admin/queries/admin-learning.ts", "utf8"),
  ]);

  for (const source of [analyticsSource, operationsSource, usersSource, learningSource]) {
    assert.equal(source.includes("ALTER TABLE"), false, "Admin queries must never run runtime DDL");
    assert.equal(source.includes("ensureAvsBookingColumns"), false, "Removed runtime AVS schema mutation helper must stay gone");
  }

  assert.equal(operationsSource.includes("0::int"), false, "admin-operations.ts must not contain 0::int placeholder columns");
  assert.equal(
    analyticsSource.includes('{ source: "DIRECT", count: 1 }'),
    false,
    "admin-analytics.ts must not invent a synthetic DIRECT onboarding row when none exist",
  );
  assert.equal(
    analyticsSource.includes(".catch(() => ({ rows: [] }))"),
    false,
    "admin-analytics.ts must not silently convert SQL errors into empty rows",
  );
  assert.equal(
    adminPageSource.includes("fallbackOverview"),
    false,
    "admin/page.tsx must render degraded error state instead of silent zero fallbacks",
  );
  assert.equal(adminPageSource.includes("loadAdminDashboardSnapshot"), true);
  assert.equal(operationsSource.includes('error instanceof Error ? error.name : "unknown"'), true);

  const learningPageSource = await readFile("src/app/[locale]/admin/learning/page.tsx", "utf8");
  assert.equal(analyticsSource.includes("admin:overview:v2:"), true);
  assert.equal(analyticsSource.includes("admin:onboarding:v2:analytics"), true);
  assert.equal(operationsSource.includes("admin:ops:v2:learning"), true);
  assert.equal(operationsSource.includes("admin.operations_cache_invalid"), true);
  assert.equal(analyticsSource.includes("admin.dashboard_cache_invalid"), true);
  assert.equal(analyticsSource.includes("coalesce(governorate_fr, 'Tunis')"), false);
  assert.equal(analyticsSource.includes("coalesce(acquisition_source, 'DIRECT')"), false);
  assert.equal(learningPageSource.includes("loadLearningOperationsSnapshot"), true);
});

test("degraded reporting outage E2E spec is excluded from default suite, removes DATABASE_URL fallback, and verifies run ownership before DDL", async () => {
  const [pwConfig, pkgJson, degradedSpec, runnerScript] = await Promise.all([
    readFile("playwright.config.ts", "utf8"),
    readFile("package.json", "utf8"),
    readFile("tests/e2e/admin-reporting-degraded.spec.ts", "utf8"),
    readFile("scripts/run-admin-reporting-degraded-e2e.sh", "utf8"),
  ]);

  assert.equal(pwConfig.includes("admin-reporting-degraded.spec.ts"), true);
  assert.equal(pwConfig.includes("testIgnore"), true);
  assert.equal(pkgJson.includes('"test:e2e:reporting-degraded"'), true);
  assert.equal(degradedSpec.includes("process.env.DATABASE_URL"), false);
  assert.equal(degradedSpec.includes("process.env.TEST_DATABASE_URL"), false);
  assert.equal(degradedSpec.includes('import "dotenv/config"'), false);
  assert.equal(degradedSpec.includes("verifyIsolatedRunDatabaseOwnership"), true);
  assert.equal(degradedSpec.includes("_anei_e2e_degraded_run_ownership"), true);
  assert.equal(degradedSpec.includes("current_database()"), true);
  assert.equal(runnerScript.includes("_anei_e2e_degraded_run_ownership"), true);

  const ownershipPos = degradedSpec.indexOf("await verifyIsolatedRunDatabaseOwnership(");
  const insertPos = degradedSpec.indexOf('insert into "user"');
  const ddlPos = degradedSpec.indexOf("ALTER TABLE enrollments RENAME");
  assert.ok(ownershipPos > 0 && insertPos > ownershipPos && ddlPos > insertPos, "Ownership check must precede fixture writes and DDL");
});


