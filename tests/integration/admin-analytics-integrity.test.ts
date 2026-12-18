import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Client } from "pg";
import type { getRedis } from "@/server/cache/redis";
import type { db } from "@/server/db";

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
      setAdminDashboardRedisResolverForTests,
    } = await import("@/modules/admin/queries/admin-analytics");
    const {
      getLearningOperations,
      clearAdminOperationsMemoryCacheForTests,
      setAdminOperationsRedisResolverForTests,
    } = await import("@/modules/admin/queries/admin-operations");

    setAdminDashboardRedisResolverForTests(async () => null);
    setAdminOperationsRedisResolverForTests(async () => null);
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
      setAdminDashboardRedisResolverForTests(null);
      setAdminOperationsRedisResolverForTests(null);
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
    setAdminDashboardRedisResolverForTests,
  } = await import("@/modules/admin/queries/admin-analytics");
  const { db: analyticsDb } = await import("@/server/db");

  const errorSpy = t.mock.method(console, "error", () => {});
  setAdminDashboardRedisResolverForTests(async () => null);

  try {
    // 1. Complete PostgreSQL failure -> every analytics helper must reject cleanly instead of returning fake 0s
    setAdminAnalyticsDbExecutorForTests((() => Promise.reject(new Error("Simulated PG connection lost"))) as unknown as typeof analyticsDb.execute);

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
    const realExecute = analyticsDb.execute.bind(analyticsDb);
    setAdminAnalyticsDbExecutorForTests(((query: Parameters<typeof analyticsDb.execute>[0]) => {
      const sqlText = JSON.stringify(query);
      if (sqlText.includes("avs_booking_requests")) {
        return Promise.reject(new Error("Simulated AVS query error"));
      }
      return realExecute(query);
    }) as unknown as typeof analyticsDb.execute);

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
    setAdminDashboardRedisResolverForTests(null);
    errorSpy.mock.restore();
  }
});

test("admin learning operations: corrupt Redis cache degrades to live DB without logging payload and propagates DB errors", { skip: !url }, async (t) => {
  const {
    getLearningOperations,
    setAdminOperationsRedisResolverForTests,
    setAdminOperationsDbExecutorForTests,
  } = await import("@/modules/admin/queries/admin-operations");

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

test("reporting cache validation: versioned keys reject old learning payload, JSON null, and missing fields without blank/invented metrics", { skip: !url }, async (t) => {
  await withClient(async (client) => {
    const {
      getAdminOverview,
      getAdminGrowth,
      getAdminDistributions,
      getAdminOnboardingAnalytics,
      setAdminDashboardRedisResolverForTests,
    } = await import("@/modules/admin/queries/admin-analytics");
    const {
      getLearningOperations,
      loadLearningOperationsSnapshot,
      setAdminOperationsRedisResolverForTests,
      setAdminOperationsDbExecutorForTests,
    } = await import("@/modules/admin/queries/admin-operations");

    const errorSpy = t.mock.method(console, "error", () => {});
    const suffix = crypto.randomUUID().slice(0, 8);
    const userId = crypto.randomUUID();
    const courseId = crypto.randomUUID();
    const enrollmentId = crypto.randomUUID();
    const certId = crypto.randomUUID();

    await client.query(
      `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
       values ($1, 'Cache Val Tester', $2, true, 'USER', 'learner', 'fr', now(), now())`,
      [userId, `cache-val-${suffix}@example.test`],
    );
    await client.query(
      `insert into courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, objectives, published, price_millimes, created_at, updated_at)
       values ($1, $2, 'Cours Cache', 'دورة', 'Resume', 'ملخص', 'Desc FR', 'Desc AR', 'inclusion', 'beginner', 'online', 'Formateur', 60, '{"fr":[],"ar":[]}'::jsonb, true, 0, now(), now())`,
      [courseId, `cache-course-${suffix}`],
    );
    await client.query(
      `insert into enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
       values ($1, $2, $3, 'completed', 100, now())`,
      [enrollmentId, userId, courseId],
    );
    await client.query(
      `insert into certificates (id, user_id, course_id, code, issued_at)
       values ($1, $2, $3, $4, now())`,
      [certId, userId, courseId, `CV-${suffix}`],
    );

    const requestedOpsKeys: string[] = [];
    const requestedDashKeys: string[] = [];
    let opsPayloadToServe = "null";
    let dashPayloadToServe = "null";

    setAdminOperationsRedisResolverForTests(async () =>
      ({
        get: async (key: string) => {
          requestedOpsKeys.push(key);
          return opsPayloadToServe;
        },
        set: async () => "OK",
      }) as unknown as FakeRedisResolverClient,
    );
    setAdminDashboardRedisResolverForTests(async () =>
      ({
        get: async (key: string) => {
          requestedDashKeys.push(key);
          return dashPayloadToServe;
        },
        set: async () => "OK",
      }) as unknown as FakeRedisResolverClient,
    );

    try {
      // 1. Old learning payload (pre-Phase 05 shape with `amount: 0` instead of `certificates`) + v2 key check
      opsPayloadToServe = JSON.stringify({ total: 9999, secondary: 8888, tertiary: 77, amount: 0 });
      const fromOldPayload = await getLearningOperations();
      assert.equal(requestedOpsKeys[0], "admin:ops:v2:learning");
      assert.notEqual(fromOldPayload.total, 9999, "Old learning payload must be rejected");
      assert.ok(fromOldPayload.certificates >= 1, "Must fall back to PostgreSQL certificates count");

      // 2. JSON null across learning & dashboard queries
      opsPayloadToServe = "null";
      dashPayloadToServe = "null";
      const learningFromNull = await getLearningOperations();
      assert.ok(learningFromNull.certificates >= 1);

      const overviewFromNull = await getAdminOverview("30d");
      const growthFromNull = await getAdminGrowth("30d");
      const distFromNull = await getAdminDistributions();
      const onboardingFromNull = await getAdminOnboardingAnalytics();

      assert.ok(requestedDashKeys.includes("admin:overview:v2:30d"));
      assert.ok(requestedDashKeys.includes("admin:growth:v2:30d"));
      assert.ok(requestedDashKeys.includes("admin:distributions:v2"));
      assert.ok(requestedDashKeys.includes("admin:onboarding:v2:analytics"));

      assert.ok(overviewFromNull.totalUsers >= 1);
      assert.ok(growthFromNull.length >= 1);
      assert.ok(distFromNull.roles.length >= 1);
      assert.ok(onboardingFromNull.categories.length >= 1);

      // 3. Missing required fields across caches fall back to live DB without blank metrics
      opsPayloadToServe = JSON.stringify({ total: 9999, secondary: 1 });
      assert.notEqual((await getLearningOperations()).total, 9999);

      dashPayloadToServe = JSON.stringify({ period: "30d", totalUsers: 9999 });
      assert.notEqual((await getAdminOverview("30d")).totalUsers, 9999);

      dashPayloadToServe = JSON.stringify([{ users: 9999, enrollments: 0 }]);
      assert.ok((await getAdminGrowth("30d")).every((p) => p.date instanceof Date && !Number.isNaN(p.date.getTime())));

      dashPayloadToServe = JSON.stringify({ roles: [{ label: "BOGUS", value: 9999 }], providers: [] });
      assert.equal((await getAdminDistributions()).roles.some((r) => r.label === "BOGUS"), false);

      dashPayloadToServe = JSON.stringify({ categories: [] });
      assert.ok((await getAdminOnboardingAnalytics()).categories.length >= 1);

      // 4. loadLearningOperationsSnapshot surfaces degraded state cleanly on DB outage
      setAdminOperationsDbExecutorForTests((() => Promise.reject(new Error("Learning SQL error"))) as unknown as typeof db.execute);
      const degradedSnap = await loadLearningOperationsSnapshot();
      assert.equal(degradedSnap.status, "degraded");
      setAdminOperationsDbExecutorForTests(null);
      const okSnap = await loadLearningOperationsSnapshot();
      assert.equal(okSnap.status, "ok");
    } finally {
      setAdminOperationsDbExecutorForTests(null);
      setAdminOperationsRedisResolverForTests(null);
      setAdminDashboardRedisResolverForTests(null);
      errorSpy.mock.restore();
      await client.query(`delete from certificates where id = $1`, [certId]);
      await client.query(`delete from enrollments where id = $1`, [enrollmentId]);
      await client.query(`delete from courses where id = $1`, [courseId]);
      await client.query(`delete from "user" where id = $1`, [userId]);
    }
  });
});

test("admin onboarding & distributions: report missing governorate and acquisition_source as unspecified, separate from Tunis and DIRECT", { skip: !url }, async () => {
  await withClient(async (client) => {
    const {
      getAdminOnboardingAnalytics,
      getAdminDistributions,
      clearAdminDashboardMemoryCacheForTests,
      setAdminDashboardRedisResolverForTests,
    } = await import("@/modules/admin/queries/admin-analytics");

    setAdminDashboardRedisResolverForTests(async () => null);
    clearAdminDashboardMemoryCacheForTests();
    const suffix = crypto.randomUUID().slice(0, 8);
    const uTunisId = crypto.randomUUID();
    const uMissingId = crypto.randomUUID();
    const avsTunisUserId = crypto.randomUUID();
    const avsMissingUserId = crypto.randomUUID();
    const avsTunisProfileId = crypto.randomUUID();
    const avsMissingProfileId = crypto.randomUUID();

    let createdRows = false;
    try {
      clearAdminDashboardMemoryCacheForTests();
      const [beforeOnboarding, beforeDistributions] = await Promise.all([
        getAdminOnboardingAnalytics(),
        getAdminDistributions(),
      ]);
      const beforeDirect = beforeOnboarding.acquisitionSources.find((s) => s.source === "DIRECT")?.count ?? 0;
      const beforeUnspecifiedSource = beforeOnboarding.acquisitionSources.find((s) => s.source === "UNSPECIFIED")?.count ?? 0;
      const beforeTunis = beforeOnboarding.territorialBalancing.find((b) => b.governorate === "Tunis");
      const beforeUnspecifiedGov = beforeOnboarding.territorialBalancing.find((b) => b.governorate === "Non renseigné");
      const beforeDistUnspecified = beforeDistributions.governorates?.find((g) => g.label === "Non renseigné")?.value ?? 0;

      await client.query(
        `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
         values
           ($1, 'Learner Tunis', $5, true, 'USER', 'learner', 'fr', now(), now()),
           ($2, 'Learner Missing', $6, true, 'USER', 'learner', 'fr', now(), now()),
           ($3, 'AVS Tunis', $7, true, 'USER', 'avs', 'fr', now(), now()),
           ($4, 'AVS Missing', $8, true, 'USER', 'avs', 'fr', now(), now())`,
        [
          uTunisId,
          uMissingId,
          avsTunisUserId,
          avsMissingUserId,
          `tunis-l-${suffix}@example.test`,
          `missing-l-${suffix}@example.test`,
          `tunis-a-${suffix}@example.test`,
          `missing-a-${suffix}@example.test`,
        ],
      );
      await client.query(
        `insert into user_onboarding_analytics (id, user_id, category, city, governorate, acquisition_source, created_at, updated_at)
         values
           ($1, $2, 'LEARNER', 'Tunis', 'Tunis', 'DIRECT', now(), now()),
           ($3, $4, 'LEARNER', '', '', null, now(), now())`,
        [crypto.randomUUID(), uTunisId, crypto.randomUUID(), uMissingId],
      );
      await client.query(
        `insert into avs_profiles (
           id, user_id, display_name, directory_type, city_fr, city_ar,
           specialty_fr, specialty_ar, availability_fr, availability_ar,
           governorate_fr, governorate_ar, visible, created_at, updated_at
         )
         values
           ($1, $2, 'AVS Tunis', 'AVS', 'Tunis', 'تونس', 'Accompagnant', 'مرافق', 'Disponible', 'متاح', 'Tunis', 'تونس', true, now(), now()),
           ($3, $4, 'AVS Missing Gov', 'AVS', '', '', 'Accompagnant', 'مرافق', 'Disponible', 'متاح', '', '', true, now(), now())`,
        [avsTunisProfileId, avsTunisUserId, avsMissingProfileId, avsMissingUserId],
      );
      createdRows = true;

      clearAdminDashboardMemoryCacheForTests();
      const [onboarding, distributions] = await Promise.all([
        getAdminOnboardingAnalytics(),
        getAdminDistributions(),
      ]);

      const directSource = onboarding.acquisitionSources.find((s) => s.source === "DIRECT");
      const unspecifiedSource = onboarding.acquisitionSources.find((s) => s.source === "UNSPECIFIED");
      assert.equal((directSource?.count ?? 0) - beforeDirect, 1, "Recorded DIRECT row must count only DIRECT");
      assert.equal((unspecifiedSource?.count ?? 0) - beforeUnspecifiedSource, 1, "Missing acquisition_source must report separately as UNSPECIFIED");
      assert.equal(unspecifiedSource?.label, "Non renseigné");

      const tunisBalance = onboarding.territorialBalancing.find((b) => b.governorate === "Tunis");
      const unspecifiedBalance = onboarding.territorialBalancing.find((b) => b.governorate === "Non renseigné");
      assert.equal((tunisBalance?.learnersCount ?? 0) - (beforeTunis?.learnersCount ?? 0), 1, "Recorded Tunis learner must not include missing governorate rows");
      assert.ok((tunisBalance?.practitionersCount ?? 0) >= 1, "Recorded Tunis AVS must appear under Tunis");
      assert.ok((unspecifiedBalance?.learnersCount ?? 0) >= 1, "Missing learner governorate must appear as Non renseigné");
      assert.equal((unspecifiedBalance?.practitionersCount ?? 0) - (beforeUnspecifiedGov?.practitionersCount ?? 0), 1, "Missing AVS governorate_fr must appear as Non renseigné");

      assert.ok(Array.isArray(distributions.governorates));
      const distTunis = distributions.governorates.find((g) => g.label === "Tunis");
      const distUnspecified = distributions.governorates.find((g) => g.label === "Non renseigné");
      assert.ok((distTunis?.value ?? 0) >= 1);
      assert.equal((distUnspecified?.value ?? 0) - beforeDistUnspecified, 1);
    } finally {
      setAdminDashboardRedisResolverForTests(null);
      clearAdminDashboardMemoryCacheForTests();
      if (createdRows) {
        await client.query(`delete from avs_profiles where id = any($1)`, [[avsTunisProfileId, avsMissingProfileId]]);
        await client.query(`delete from user_onboarding_analytics where user_id = any($1)`, [[uTunisId, uMissingId]]);
        await client.query(`delete from "user" where id = any($1)`, [[uTunisId, uMissingId, avsTunisUserId, avsMissingUserId]]);
      }
    }
  });
});

