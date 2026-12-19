import "dotenv/config";
import crypto from "node:crypto";
import path from "node:path";
import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { Client } from "pg";

const ARTIFACT_DIR = process.env.PHASE05_SCREENSHOT_DIR?.trim() || "";

async function assureCurrentTestSession(page: Page, client: Client) {
  const cookie = (await page.context().cookies()).find((item) => item.name.includes("session_token"));
  if (!cookie) throw new Error("Better Auth session cookie missing in E2E fixture");
  const token = decodeURIComponent(cookie.value).split(".")[0];
  await client.query(
    `insert into auth_session_assurance
      (id, session_id, user_id, method, verified_at, completed_at, expires_at, created_at, updated_at)
     select gen_random_uuid()::text, id, user_id, 'EMAIL', now(), now(), expires_at, now(), now()
     from session where token = $1
     on conflict (session_id) do update set verified_at=now(), completed_at=now(), expires_at=excluded.expires_at, updated_at=now()`,
    [token],
  );
}

async function assertNoHorizontalOverflow(page: Page) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
}

test("Phase 05 E2E: Admin cockpit and learning workspace render real persisted DB metrics in FR & AR with responsive layout", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const dbUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  expect(dbUrl).toBeTruthy();

  const client = new Client({ connectionString: dbUrl });
  await client.connect();

  const suffix = crypto.randomUUID().slice(0, 8);
  const adminId = crypto.randomUUID();
  const learnerId = crypto.randomUUID();
  const courseId = crypto.randomUUID();
  const enrollmentId = crypto.randomUUID();
  const certId = crypto.randomUUID();
  const adminEmail = `admin-p05-${suffix}@example.test`;
  const password = "AdminPhase05!!2026";
  const passwordHash = await hashPassword(password);

  const tunisLearnerId = crypto.randomUUID();
  const missingGovLearnerId = crypto.randomUUID();
  const onboardingTunisId = crypto.randomUUID();
  const onboardingMissingId = crypto.randomUUID();

  await client.query(
    `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
     values
       ($1, 'Admin Phase 05', $5, true, 'ADMIN', 'learner', 'fr', now(), now()),
       ($2, 'Learner Phase 05', $6, true, 'USER', 'learner', 'fr', now(), now()),
       ($3, 'Tunis Learner', $7, true, 'USER', 'learner', 'fr', now(), now()),
       ($4, 'Unspecified Learner', $8, true, 'USER', 'learner', 'fr', now(), now())`,
    [
      adminId,
      learnerId,
      tunisLearnerId,
      missingGovLearnerId,
      adminEmail,
      `learner-p05-${suffix}@example.test`,
      `tunis-p05-${suffix}@example.test`,
      `unspec-p05-${suffix}@example.test`,
    ],
  );
  await client.query(
    `insert into admin_staff_role (user_id, role) values ($1, 'SUPPORT') on conflict do nothing`,
    [adminId],
  );
  await client.query(
    `insert into user_onboarding_analytics (id, user_id, category, city, governorate, acquisition_source, created_at, updated_at)
     values
       ($1, $2, 'LEARNER', 'Tunis', 'Tunis', 'DIRECT', now(), now()),
       ($3, $4, 'LEARNER', '', '', null, now(), now())`,
    [onboardingTunisId, tunisLearnerId, onboardingMissingId, missingGovLearnerId],
  );
  await client.query(
    `insert into account (id, account_id, provider_id, user_id, password, created_at, updated_at)
     values ($1, $2, 'credential', $2, $3, now(), now())`,
    [crypto.randomUUID(), adminId, passwordHash],
  );
  await client.query(
    `insert into courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, objectives, published, price_millimes, created_at, updated_at)
     values ($1, $2, 'Cours E2E Admin', 'دورة الإدارة', 'Resume', 'ملخص', 'Description E2E FR', 'وصف الدورة', 'inclusion', 'beginner', 'online', 'Formateur ANEI', 60, '{"fr":["Obj"],"ar":["هدف"]}'::jsonb, true, 0, now(), now())`,
    [courseId, `p05-course-${suffix}`],
  );
  await client.query(
    `insert into enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
     values ($1, $2, $3, 'completed', 100, now())`,
    [enrollmentId, learnerId, courseId],
  );
  await client.query(
    `insert into certificates (id, user_id, course_id, code, issued_at)
     values ($1, $2, $3, $4, now())`,
    [certId, learnerId, courseId, `VER-P05-${suffix}`],
  );

  try {
    if (ARTIFACT_DIR) {
      mkdirSync(ARTIFACT_DIR, { recursive: true });
    }

    await page.goto("/fr/login");
    await page.locator('[name="email"], input[type="email"]').first().fill(adminEmail);
    await page.locator('[name="password"], input[type="password"]').first().fill(password);
    await Promise.all([
      page.waitForResponse((res) => res.url().includes("/api/auth/sign-in") && res.status() === 200),
      page.locator('button[type="submit"]').first().click(),
    ]);
    await expect
      .poll(async () => (await page.context().cookies()).some((c) => c.name.includes("session_token")))
      .toBe(true);
    await assureCurrentTestSession(page, client);

    // 1. /fr/admin desktop
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/admin", { waitUntil: "load" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator('[role="status"]')).toContainText("données en direct");
    // Today tiles hide when empty; the to-do and activity grid is always there.
    await expect(page.locator(".admin-dashboard-grid")).toBeVisible();
    await expect(page.locator("body")).toContainText("Tunis");
    await expect(page.locator("body")).toContainText("Non renseigné");
    await assertNoHorizontalOverflow(page);
    if (ARTIFACT_DIR) {
      await page.screenshot({ path: path.join(ARTIFACT_DIR, "admin_overview_fr_1440.png"), fullPage: false });
    }

    // 2. /ar/admin RTL desktop
    await page.goto("/ar/admin", { waitUntil: "load" });
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("body")).toContainText("Tunis");
    await expect(page.locator("body")).toContainText("غير محدد");
    await assertNoHorizontalOverflow(page);
    if (ARTIFACT_DIR) {
      await page.screenshot({ path: path.join(ARTIFACT_DIR, "admin_overview_ar_1440.png"), fullPage: false });
    }

    // 3. /fr/admin mobile 375px
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/fr/admin", { waitUntil: "load" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await assertNoHorizontalOverflow(page);
    const firstCardBox = await page.locator(".admin-dashboard-grid > *").first().boundingBox();
    expect(firstCardBox).toBeTruthy();
    expect((firstCardBox?.x ?? 0) + (firstCardBox?.width ?? 0)).toBeLessThanOrEqual(375);
    if (ARTIFACT_DIR) {
      await page.screenshot({ path: path.join(ARTIFACT_DIR, "admin_overview_fr_375.png"), fullPage: false });
    }

    // 4. /fr/admin/learning displays real 4 persisted cards including certificates (no 0::int placeholder)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/admin/learning", { waitUntil: "load" });
    await expect(page.getByRole("heading", { level: 1, name: "Apprentissage" })).toBeVisible();
    await expect(page.locator(".admin-kpi-grid article")).toHaveCount(4);
    await expect(page.locator(".admin-kpi-grid")).toContainText("Certificats délivrés");
    await assertNoHorizontalOverflow(page);
    if (ARTIFACT_DIR) {
      await page.screenshot({ path: path.join(ARTIFACT_DIR, "admin_learning_fr_1440.png"), fullPage: false });
    }

    // 5. /ar/admin/learning RTL mobile check
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/ar/admin/learning", { waitUntil: "load" });
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator(".admin-kpi-grid article")).toHaveCount(4);
    await assertNoHorizontalOverflow(page);
  } finally {
    await client.query(`delete from admin_staff_role where user_id = $1`, [adminId]);
    await client.query(`delete from auth_session_assurance where user_id = $1`, [adminId]);
    await client.query(`delete from session where user_id = $1`, [adminId]);
    await client.query(`delete from user_onboarding_analytics where id = any($1)`, [[onboardingTunisId, onboardingMissingId]]);
    await client.query(`delete from certificates where id = $1`, [certId]);
    await client.query(`delete from enrollments where id = $1`, [enrollmentId]);
    await client.query(`delete from courses where id = $1`, [courseId]);
    await client.query(`delete from account where user_id = $1`, [adminId]);
    await client.query(`delete from "user" where id = any($1)`, [[adminId, learnerId, tunisLearnerId, missingGovLearnerId]]);
    await client.end();
  }
});
