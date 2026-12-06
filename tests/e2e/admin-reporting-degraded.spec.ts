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

test("Phase 05 Isolated Browser Outage & Empty Zeroes: /admin/learning bilingual unavailable, genuine zeroes, and /admin partial failure", async ({
  page,
}) => {
  const dbUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  expect(dbUrl).toBeTruthy();

  const client = new Client({ connectionString: dbUrl });
  await client.connect();

  const suffix = crypto.randomUUID().slice(0, 8);
  const adminId = crypto.randomUUID();
  const adminEmail = `admin-p05-deg-${suffix}@example.test`;
  const password = "AdminPhase05Deg!!2026";
  const passwordHash = await hashPassword(password);

  await client.query(
    `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
     values ($1, 'Admin Outage QA', $2, true, 'ADMIN', 'learner', 'fr', now(), now())`,
    [adminId, adminEmail],
  );
  await client.query(
    `insert into account (id, account_id, provider_id, user_id, password, created_at, updated_at)
     values ($1, $2, 'credential', $2, $3, now(), now())`,
    [crypto.randomUUID(), adminId, passwordHash],
  );

  let renamedEnrollments = false;
  let renamedAvsBookings = false;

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
    await page.waitForTimeout(300);
    await assureCurrentTestSession(page, client);

    // 1. Learning reporting outage BEFORE memory cache warms: rename `enrollments` temporarily
    await client.query(`ALTER TABLE enrollments RENAME TO enrollments_p05_outage`);
    renamedEnrollments = true;

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/admin/learning", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: "Apprentissage" })).toBeVisible();
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toContainText("Impossible de charger les indicateurs pédagogiques");
    await expect(page.locator(".admin-kpi-grid article")).toHaveCount(4);
    for (let i = 0; i < 4; i++) {
      await expect(page.locator(".admin-kpi-grid article").nth(i)).toContainText("Indisponible");
    }
    if (ARTIFACT_DIR) {
      await page.screenshot({ path: path.join(ARTIFACT_DIR, "admin_learning_degraded_fr_1440.png"), fullPage: false });
    }

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/ar/admin/learning", { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toContainText("تعذّر تحميل مؤشرات التعلّم");
    for (let i = 0; i < 4; i++) {
      await expect(page.locator(".admin-kpi-grid article").nth(i)).toContainText("غير متاح");
    }
    if (ARTIFACT_DIR) {
      await page.screenshot({ path: path.join(ARTIFACT_DIR, "admin_learning_degraded_ar_375.png"), fullPage: false });
    }

    // Restore enrollments and confirm DB is healthy and empty -> genuine zeroes render cleanly without error alerts
    await client.query(`ALTER TABLE enrollments_p05_outage RENAME TO enrollments`);
    renamedEnrollments = false;

    const existingEnrollments = await client.query<{ cnt: number }>(`select count(*)::int as cnt from enrollments`);
    const existingCerts = await client.query<{ cnt: number }>(`select count(*)::int as cnt from certificates`);
    expect(existingEnrollments.rows[0]?.cnt).toBe(0);
    expect(existingCerts.rows[0]?.cnt).toBe(0);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/admin/learning", { waitUntil: "networkidle" });
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toHaveCount(0);
    await expect(page.locator(".admin-kpi-grid article").nth(0)).toContainText("0");
    await expect(page.locator(".admin-kpi-grid article").nth(1)).toContainText("0");
    await expect(page.locator(".admin-kpi-grid article").nth(2)).toContainText("0%");
    await expect(page.locator(".admin-kpi-grid article").nth(3)).toContainText("0");

    await page.goto("/fr/admin?period=7d", { waitUntil: "networkidle" });
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toHaveCount(0);
    await expect(page.locator('[role="status"]')).toContainText("PostgreSQL");

    // 2. Partial overview failure on uncached periods (90d FR, 365d AR): rename `avs_booking_requests` temporarily
    // Auth, learning, growth, distributions, and onboarding remain unaffected and operational.
    await client.query(`ALTER TABLE avs_booking_requests RENAME TO avs_booking_requests_p05_outage`);
    renamedAvsBookings = true;

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/admin?period=90d", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)').first()).toContainText("Indicateurs clés");
    await expect(page.locator(".admin-kpi-grid")).toContainText("Indisponible");
    // Unaffected sections remain intact and render real PostgreSQL data
    await expect(page.locator(".admin-trend-chart")).toBeVisible();
    await expect(page.locator(".admin-distribution").first()).toBeVisible();
    if (ARTIFACT_DIR) {
      await page.screenshot({ path: path.join(ARTIFACT_DIR, "admin_overview_partial_outage_fr_1440.png"), fullPage: false });
    }

    await page.goto("/ar/admin?period=365d", { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)').first()).toContainText("المؤشرات الرئيسية");
    await expect(page.locator(".admin-kpi-grid")).toContainText("غير متاح");
    await expect(page.locator(".admin-trend-chart")).toBeVisible();
    await expect(page.locator(".admin-distribution").first()).toBeVisible();
    if (ARTIFACT_DIR) {
      await page.screenshot({ path: path.join(ARTIFACT_DIR, "admin_overview_partial_outage_ar_1440.png"), fullPage: false });
    }
  } finally {
    if (renamedEnrollments) {
      await client.query(`ALTER TABLE enrollments_p05_outage RENAME TO enrollments`).catch(() => undefined);
    }
    if (renamedAvsBookings) {
      await client.query(`ALTER TABLE avs_booking_requests_p05_outage RENAME TO avs_booking_requests`).catch(() => undefined);
    }
    await client.query(`delete from auth_session_assurance where user_id = $1`, [adminId]);
    await client.query(`delete from session where user_id = $1`, [adminId]);
    await client.query(`delete from account where user_id = $1`, [adminId]);
    await client.query(`delete from "user" where id = $1`, [adminId]);
    await client.end();
  }
});
