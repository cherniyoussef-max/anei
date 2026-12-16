import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";

const url =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  (process.env.NODE_ENV !== "production" ? "postgresql://anei:anei@127.0.0.1:5432/anei" : undefined);

if (url) {
  process.env.TEST_DATABASE_URL = url;
  process.env.DATABASE_URL = url;
}

async function withDb<T>(
  fn: (
    client: Client,
    service: typeof import("@/server/public-cv/service"),
  ) => Promise<T>,
): Promise<T> {
  if (!url) throw new Error("TEST_DATABASE_URL is required");
  const service = await import("@/server/public-cv/service");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client, service);
  } finally {
    await client.end();
  }
}

async function seedUser(client: Client, name: string) {
  const id = crypto.randomUUID();
  const num = (crypto.randomBytes(4).readUInt32BE(0) % 89999999) + 10000000;
  await client.query(
    `insert into "user" (id, name, email, email_verified, role, profile_type, phone, created_at, updated_at)
     values ($1, $2, $3, true, 'USER', 'learner', $4, now(), now())`,
    [id, name, `cv-int-${id}@example.test`, `+216${num}`],
  );
  return id;
}

async function seedCourse(client: Client) {
  const id = crypto.randomUUID();
  const slug = `cv-int-course-${id.slice(0, 8)}`;
  await client.query(
    `insert into "courses" (
       id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
       category, level, trainer_name, duration_minutes, objectives, price_millimes, published, created_at, updated_at
     )
     values (
       $1, $2, 'Formation Intégration CV', 'تكوين السيرة العامة',
       'Résumé', 'ملخص', 'Description', 'وصف',
       'AVS', 'beginner', 'Dr. Test', 120, '{"fr":[],"ar":[]}'::jsonb, 0, true, now(), now()
     )`,
    [id, slug],
  );
  return id;
}

test("Migration 0082 exists, is additive, and creates public_cv, redirect table, and certificate verification_code", async () => {
  const sql = await fs.readFile(
    path.join(process.cwd(), "drizzle/0082_public_cv_and_verification.sql"),
    "utf8",
  );
  assert.equal(/DROP\s+TABLE/i.test(sql), false, "Migration 0082 must be additive only");
  assert.equal(sql.includes("CREATE TABLE IF NOT EXISTS \"public_cv\""), true);
  assert.equal(sql.includes("CREATE TABLE IF NOT EXISTS \"public_cv_slug_redirect\""), true);
  assert.equal(sql.includes("\"verification_code\""), true);
  assert.equal(sql.includes("\"revoked_at\""), true);

  await withDb(async (client) => {
    const tables = await client.query<{ tablename: string }>(
      `select tablename from pg_tables where schemaname = 'public' and tablename in ('public_cv', 'public_cv_slug_redirect') order by tablename`,
    );
    assert.deepEqual(
      tables.rows.map((r) => r.tablename),
      ["public_cv", "public_cv_slug_redirect"],
    );

    const cols = await client.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_name = 'certificates' and column_name in ('verification_code', 'revoked_at') order by column_name`,
    );
    assert.deepEqual(
      cols.rows.map((r) => r.column_name),
      ["revoked_at", "verification_code"],
    );
  });
});

test("Public CV enable/disable lifecycle, indexing sitemap filter, and certificate ownership enforcement", async () => {
  await withDb(async (client, service) => {
    const userA = await seedUser(client, "Amira Integration");
    const userB = await seedUser(client, "Karim Integration");
    const courseId = await seedCourse(client);

    const certAId = crypto.randomUUID();
    const certBId = crypto.randomUUID();
    const verifyCodeA = crypto.randomBytes(16).toString("hex");
    const verifyCodeB = crypto.randomBytes(16).toString("hex");

    await client.query(
      `insert into "certificates" (id, user_id, course_id, code, verification_code, issued_at)
       values
       ($1, $2, $3, $4, $5, now()),
       ($6, $7, $3, $8, $9, now())`,
      [
        certAId,
        userA,
        courseId,
        `ANEI-INT-${certAId.slice(0, 8)}`,
        verifyCodeA,
        certBId,
        userB,
        `ANEI-INT-${certBId.slice(0, 8)}`,
        verifyCodeB,
      ],
    );

    const slug = `amira-int-${userA.slice(0, 8)}`;

    try {
      // Cross-user certificate attachment must be rejected
      const crossCertRes = await service.upsertPublicCvForOwner(userA, {
        enabled: true,
        indexingEnabled: false,
        slug,
        headlineFr: "AVS",
        headlineAr: "مرافقة",
        aboutFr: "Bio FR",
        aboutAr: "نبذة",
        skills: ["TSA"],
        showCertificates: true,
        showTracks: true,
        showLevel: true,
        selectedCertificateIds: [certBId],
      });
      assert.equal(crossCertRes.kind, "invalid_certificates");

      // Enable CV (noindex by default)
      const enabledRes = await service.upsertPublicCvForOwner(userA, {
        enabled: true,
        indexingEnabled: false,
        slug,
        headlineFr: "AVS Certifiée",
        headlineAr: "مرافقة معتمدة",
        aboutFr: "Accompagnement scolaire.",
        aboutAr: "مرافقة مدرسية.",
        skills: ["TSA", "TDAH"],
        showCertificates: true,
        showTracks: true,
        showLevel: true,
        selectedCertificateIds: [certAId],
      });
      assert.equal(enabledRes.kind, "ok");

      const live = await service.resolvePublicCvBySlug(slug);
      assert.equal(live.kind, "ok");
      if (live.kind === "ok") {
        assert.equal(live.cv.displayName, "Amira Integration");
        assert.equal(live.cv.indexingEnabled, false);
        assert.equal(live.cv.certificates.length, 1);
        assert.equal(live.cv.certificates[0]?.verificationCode, verifyCodeA);
        assert.equal("email" in live.cv, false);
        assert.equal("phone" in live.cv, false);
      }

      // Not in sitemap while indexingEnabled=false
      const slugsNoIndex = await service.listIndexablePublicCvSlugs();
      assert.equal(slugsNoIndex.some((item) => item.slug === slug), false);

      // Enable indexing -> appears in sitemap
      const indexedRes = await service.upsertPublicCvForOwner(userA, {
        enabled: true,
        indexingEnabled: true,
        slug,
        headlineFr: "AVS Certifiée",
        headlineAr: "مرافقة معتمدة",
        aboutFr: "Accompagnement scolaire.",
        aboutAr: "مرافقة مدرسية.",
        skills: ["TSA", "TDAH"],
        showCertificates: true,
        showTracks: true,
        showLevel: true,
        selectedCertificateIds: [certAId],
      });
      assert.equal(indexedRes.kind, "ok");

      const slugsIndexed = await service.listIndexablePublicCvSlugs();
      assert.equal(slugsIndexed.some((item) => item.slug === slug), true);

      // Disable CV -> resolve returns not_found (404) and removed from sitemap
      const disabledRes = await service.upsertPublicCvForOwner(userA, {
        enabled: false,
        indexingEnabled: true,
        slug,
        headlineFr: "AVS Certifiée",
        headlineAr: "مرافقة معتمدة",
        aboutFr: "Accompagnement scolaire.",
        aboutAr: "مرافقة مدرسية.",
        skills: ["TSA"],
        showCertificates: true,
        showTracks: true,
        showLevel: true,
        selectedCertificateIds: [certAId],
      });
      assert.equal(disabledRes.kind, "ok");

      const resolvedDisabled = await service.resolvePublicCvBySlug(slug);
      assert.equal(resolvedDisabled.kind, "not_found");

      const slugsAfterDisable = await service.listIndexablePublicCvSlugs();
      assert.equal(slugsAfterDisable.some((item) => item.slug === slug), false);
    } finally {
      await client.query(`delete from "courses" where id = $1`, [courseId]);
      await client.query(`delete from "user" where id = any($1)`, [[userA, userB]]);
    }
  });
});

test("Slug uniqueness race and 30-day redirect hold", async () => {
  await withDb(async (client, service) => {
    const user1 = await seedUser(client, "Race User 1");
    const user2 = await seedUser(client, "Race User 2");
    const contestedSlug = `race-slug-${user1.slice(0, 8)}`;
    const newSlug = `new-slug-${user1.slice(0, 8)}`;

    const basePayload = {
      enabled: true,
      indexingEnabled: false,
      headlineFr: "Formateur",
      headlineAr: "مكوّن",
      aboutFr: "Bio",
      aboutAr: "نبذة",
      skills: ["Inclusion"],
      showCertificates: false,
      showTracks: false,
      showLevel: false,
      selectedCertificateIds: [],
    };

    try {
      const [r1, r2] = await Promise.all([
        service.upsertPublicCvForOwner(user1, { ...basePayload, slug: contestedSlug }),
        service.upsertPublicCvForOwner(user2, { ...basePayload, slug: contestedSlug }),
      ]);

      const kinds = [r1.kind, r2.kind].sort();
      assert.deepEqual(kinds, ["ok", "slug_taken"]);

      const winner = r1.kind === "ok" ? user1 : user2;
      const loser = r1.kind === "ok" ? user2 : user1;

      // Winner changes slug -> old slug redirects for 30 days and loser still cannot claim old slug
      const renameRes = await service.upsertPublicCvForOwner(winner, { ...basePayload, slug: newSlug });
      assert.equal(renameRes.kind, "ok");

      const redirectCheck = await service.resolvePublicCvBySlug(contestedSlug);
      assert.deepEqual(redirectCheck, { kind: "redirect", targetSlug: newSlug });

      const hijackAttempt = await service.upsertPublicCvForOwner(loser, { ...basePayload, slug: contestedSlug });
      assert.equal(hijackAttempt.kind, "slug_taken");
    } finally {
      await client.query(`delete from "user" where id = any($1)`, [[user1, user2]]);
    }
  });
});

test("Certificate QR verification returns valid/revoked/unknown with constant floor timing and no private fields", async () => {
  await withDb(async (client, service) => {
    const userId = await seedUser(client, "Salma Verified");
    const courseId1 = await seedCourse(client);
    const courseId2 = await seedCourse(client);
    const validCertId = crypto.randomUUID();
    const revokedCertId = crypto.randomUUID();
    const validCode = crypto.randomBytes(16).toString("hex");
    const revokedCode = crypto.randomBytes(16).toString("hex");

    await client.query(
      `insert into "certificates" (id, user_id, course_id, code, verification_code, issued_at, revoked_at)
       values
       ($1, $2, $3, $4, $5, now(), null),
       ($6, $2, $7, $8, $9, now(), now())`,
      [
        validCertId,
        userId,
        courseId1,
        `ANEI-V-${validCertId.slice(0, 8)}`,
        validCode,
        revokedCertId,
        courseId2,
        `ANEI-R-${revokedCertId.slice(0, 8)}`,
        revokedCode,
      ],
    );

    try {
      const valid = await service.verifyCertificateByCodeConstantTime(validCode);
      assert.equal(valid.status, "valid");
      if (valid.status === "valid") {
        assert.equal(valid.holderName, "Salma Verified");
        assert.equal("email" in valid, false);
        assert.equal("phone" in valid, false);
      }

      const revoked = await service.verifyCertificateByCodeConstantTime(revokedCode);
      assert.equal(revoked.status, "revoked");
      if (revoked.status === "revoked") {
        assert.equal(revoked.holderName, "Salma Verified");
      }

      const t0 = performance.now();
      const unknown = await service.verifyCertificateByCodeConstantTime("nonexistent00000000000000000000");
      const elapsedUnknown = performance.now() - t0;
      assert.deepEqual(unknown, { status: "unknown" });
      assert.ok(elapsedUnknown >= 40, `Expected >= 40ms constant timing floor, got ${elapsedUnknown}`);
    } finally {
      await client.query(`delete from "courses" where id = any($1)`, [[courseId1, courseId2]]);
      await client.query(`delete from "user" where id = $1`, [userId]);
    }
  });
});
