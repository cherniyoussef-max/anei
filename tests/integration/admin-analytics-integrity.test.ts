import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Client } from "pg";
import type { getRedis } from "@/server/cache/redis";

const url = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
type FakeRedisResolverClient = Awaited<ReturnType<typeof getRedis>>;

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  assert.ok(url, "TEST_DATABASE_URL or DATABASE_URL must be set");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

test("admin analytics & learning operations: read real DB counts cleanly with zero synthetic onboarding rows", { skip: !url }, async () => {
  await withClient(async (client) => {
    const {
      getAdminOnboardingAnalytics,
      getAdminOverview,
      loadAdminDashboardSnapshot,
      clearAdminDashboardMemoryCacheForTests,
    } = await import("@/modules/admin/queries/admin-analytics");
    const {
      getLearningOperations,
      clearAdminOperationsMemoryCacheForTests,
    } = await import("@/modules/admin/queries/admin-operations");

    clearAdminDashboardMemoryCacheForTests();
    clearAdminOperationsMemoryCacheForTests();

    const suffix = crypto.randomUUID().slice(0, 8);
    const userId = crypto.randomUUID();
    const courseId = crypto.randomUUID();
    const enrollmentId = crypto.randomUUID();
    const certId = crypto.randomUUID();

    await client.query(
      `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
       values ($1, 'Ops Tester', $2, true, 'USER', 'learner', 'fr', now(), now())`,
      [userId, `ops-tester-${suffix}@example.test`],
    );
    await client.query(
      `insert into courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, objectives, published, price_millimes, created_at, updated_at)
       values ($1, $2, 'Cours Test', 'دورة اختبار', 'Resume', 'ملخص', 'Description FR', 'الوصف بالعربية', 'inclusion', 'beginner', 'online', 'Formateur ANEI', 60, '{"fr":["Obj"],"ar":["هدف"]}'::jsonb, true, 0, now(), now())`,
      [courseId, `ops-course-${suffix}`],
    );
    await client.query(
      `insert into enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
       values ($1, $2, $3, 'completed', 100, now())`,
      [enrollmentId, userId, courseId],
    );
    await client.query(
      `insert into certificates (id, user_id, course_id, code, issued_at)
       values ($1, $2, $3, $4, now())`,
      [certId, userId, courseId, `VER-${suffix}`],
    );

    try {
      const learningOps = await getLearningOperations();
      assert.ok(learningOps.total >= 1);
      assert.ok(learningOps.secondary >= 1);
      assert.ok(learningOps.certificates >= 1);
      assert.equal("amount" in learningOps, false, "Placeholder amount field must not exist on LearningOperationsMetrics");

      const overview = await getAdminOverview("30d");
      assert.ok(overview.totalUsers >= 1);
      assert.ok(overview.certificatesIssued >= 1);

      // Clean DB with 0 user_onboarding_analytics rows must report [] acquisitionSources (never synthetic DIRECT: 1)
      const onboardingCountRes = await client.query<{ cnt: number }>(`select count(*)::int as cnt from user_onboarding_analytics`);
      const onboarding = await getAdminOnboardingAnalytics();
      if ((onboardingCountRes.rows[0]?.cnt ?? 0) === 0) {
        assert.deepEqual(onboarding.acquisitionSources, []);
      }

      const snapshot = await loadAdminDashboardSnapshot("30d");
      assert.deepEqual(snapshot.degradedSections, []);
      assert.equal(snapshot.overview.status, "ok");
      assert.equal(snapshot.growth.status, "ok");
      assert.equal(snapshot.distributions.status, "ok");
      assert.equal(snapshot.onboarding.status, "ok");
    } finally {
      await client.query(`delete from certificates where id = $1`, [certId]);
      await client.query(`delete from enrollments where id = $1`, [enrollmentId]);
      await client.query(`delete from courses where id = $1`, [courseId]);
      await client.query(`delete from "user" where id = $1`, [userId]);
      clearAdminDashboardMemoryCacheForTests();
      clearAdminOperationsMemoryCacheForTests();
    }
  });
});

test("admin analytics: DB query errors propagate cleanly, never poison cache, and surface explicit degraded sections", { skip: !url }, async (t) => {
  const {
    getAdminOverview,
    getAdminGrowth,
    getAdminDistributions,
    getAdminOnboardingAnalytics,
    loadAdminDashboardSnapshot,
    setAdminAnalyticsDbExecutorForTests,
  } = await import("@/modules/admin/queries/admin-analytics");
  const { db } = await import("@/server/db");

  const errorSpy = t.mock.method(console, "error", () => {});

  try {
    // 1. Complete PostgreSQL failure -> every analytics helper must reject cleanly instead of returning fake 0s
    setAdminAnalyticsDbExecutorForTests((() => Promise.reject(new Error("Simulated PG connection lost"))) as unknown as typeof db.execute);

    await assert.rejects(getAdminOverview("30d"), /Simulated PG connection lost/);
    await assert.rejects(getAdminGrowth("30d"), /Simulated PG connection lost/);
    await assert.rejects(getAdminDistributions(), /Simulated PG connection lost/);
    await assert.rejects(getAdminOnboardingAnalytics(), /Simulated PG connection lost/);

    const fullDegraded = await loadAdminDashboardSnapshot("30d");
    assert.deepEqual(fullDegraded.degradedSections, ["overview", "growth", "distributions", "onboarding"]);
    assert.equal(fullDegraded.overview.status, "degraded");
    assert.equal(fullDegraded.growth.status, "degraded");
    assert.equal(fullDegraded.distributions.status, "degraded");
    assert.equal(fullDegraded.onboarding.status, "degraded");

    // 2. Partial PostgreSQL failure (only AVS booking metrics query fails) -> overview degrades explicitly while healthy sections stay ok
    const realExecute = db.execute.bind(db);
    setAdminAnalyticsDbExecutorForTests(((query: Parameters<typeof db.execute>[0]) => {
      const sqlText = JSON.stringify(query);
      if (sqlText.includes("avs_booking_requests")) {
        return Promise.reject(new Error("Simulated AVS query error"));
      }
      return realExecute(query);
    }) as unknown as typeof db.execute);

    const partialDegraded = await loadAdminDashboardSnapshot("30d");
    assert.deepEqual(partialDegraded.degradedSections, ["overview"]);
    assert.equal(partialDegraded.overview.status, "degraded");
    assert.equal(partialDegraded.growth.status, "ok");
    assert.equal(partialDegraded.distributions.status, "ok");
    assert.equal(partialDegraded.onboarding.status, "ok");

    // 3. Recovery immediately after restoring DB executor (proves failures were never cached)
    setAdminAnalyticsDbExecutorForTests(null);
    const recovered = await loadAdminDashboardSnapshot("30d");
    assert.deepEqual(recovered.degradedSections, []);
    assert.equal(recovered.overview.status, "ok");
  } finally {
    setAdminAnalyticsDbExecutorForTests(null);
    errorSpy.mock.restore();
  }
});

test("admin learning operations: corrupt Redis cache degrades to live DB without logging payload and propagates DB errors", { skip: !url }, async (t) => {
  const {
    getLearningOperations,
    setAdminOperationsRedisResolverForTests,
    setAdminOperationsDbExecutorForTests,
  } = await import("@/modules/admin/queries/admin-operations");
  const { db } = await import("@/server/db");

  const errorSpy = t.mock.method(console, "error", () => {});
  const corruptPayload = "{not-valid-ops-json";
  const fakeRedisClient = {
    get: async () => corruptPayload,
    set: async () => "OK",
  } as unknown as FakeRedisResolverClient;

  setAdminOperationsRedisResolverForTests(async () => fakeRedisClient);
  try {
    const result = await getLearningOperations();
    assert.equal(typeof result.total, "number");
    assert.equal(typeof result.certificates, "number");

    const logged = errorSpy.mock.calls.map((c) => String(c.arguments[0]));
    assert.ok(logged.some((line) => line.includes("admin.operations_cache_corrupt")));
    assert.ok(!logged.some((line) => line.includes(corruptPayload)), "Raw corrupt cache payload must never be logged");

    setAdminOperationsDbExecutorForTests((() => Promise.reject(new Error("Simulated ops DB down"))) as unknown as typeof db.execute);
    await assert.rejects(getLearningOperations(), /Simulated ops DB down/);
  } finally {
    setAdminOperationsDbExecutorForTests(null);
    setAdminOperationsRedisResolverForTests(null);
    errorSpy.mock.restore();
  }
});
