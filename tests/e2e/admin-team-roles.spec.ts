import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  verifyIsolatedRunDatabaseOwnership,
} from "./fixtures/isolated-auth";
import { reportScreenshotDir } from "./fixtures/report-dir";

const REPORT_SCREENSHOT_DIR = reportScreenshotDir("14-admin-roles");

async function saveShot(page: Page, testInfo: TestInfo, filename: string) {
  const dir = process.env.ANEI_QA_SCREENSHOT_DIR?.trim() || REPORT_SCREENSHOT_DIR;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, filename), fullPage: false });
  if (dir !== testInfo.outputPath("")) {
    // Also attach cleanly for Playwright traces if desired
    await page.screenshot({ path: testInfo.outputPath(filename), fullPage: false }).catch(() => {});
  }
}

async function assertNoHorizontalOverflow(page: Page) {
  await expect
    .poll(
      () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      { timeout: 5_000 },
    )
    .toBe(true);
}

async function completeSudoIfOpen(page: Page, password: string) {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  const input = dialog.locator('input[type="password"]');
  await input.fill(password);
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toBeHidden({ timeout: 10_000 });
}

test("Admin Team & Roles: SUPER_ADMIN invites FINANCE staff, scoped nav/routes enforced, FR & AR/RTL screenshots, update & remove lifecycle", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name === "mobile-chromium", "Runs explicit 1440px and 375px viewports in one lifecycle.");
  test.setTimeout(180_000);

  const superAdmin = await createIsolatedUser({
    templateEmail: "admin@anei.local",
    prefix: "qa-team-super",
    name: "QA Super Admin",
  });

  const targetUser = await createIsolatedUser({
    templateEmail: "learner@anei.local",
    prefix: "qa-team-staff",
    name: "QA Finance Candidate",
  });

  // Ensure targetUser is not marked as a preview account so they can be promoted to admin staff
  const dbClient = new Client({ connectionString: getTestDbUrl() });
  await dbClient.connect();
  try {
    await verifyIsolatedRunDatabaseOwnership(dbClient);
    await dbClient.query(`UPDATE "user" SET is_preview_account = false WHERE id = $1`, [targetUser.userId]);
    await dbClient.query(`DELETE FROM admin_staff_role WHERE user_id = $1`, [targetUser.userId]);

    // 1. Super Admin signs in and opens /fr/admin/team on desktop (1440px)
    await signInWithIsolatedUser(page, superAdmin, "DemoAdmin!!2026", { locale: "fr" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/admin/team");
    await page.waitForLoadState("load");

    await expect(page.locator("h1")).toContainText("Équipe");
    await expect(page.getByTestId(`team-member-${superAdmin.userId}`)).toBeVisible();
    await expect(page.getByTestId(`remove-member-${superAdmin.userId}`)).toHaveCount(0);
    await assertNoHorizontalOverflow(page);

    // 2. Super Admin invites targetUser as FINANCE staff (uncheck default SUPPORT, check FINANCE)
    const supportBox = page.getByTestId("invite-role-SUPPORT");
    if (await supportBox.isChecked()) {
      await supportBox.uncheck();
    }
    const financeBox = page.getByTestId("invite-role-FINANCE");
    await financeBox.check();

    await page.locator('input[type="email"]').fill(targetUser.email);
    await page.getByTestId("invite-staff-submit").click();

    await completeSudoIfOpen(page, "DemoAdmin!!2026");

    const memberRow = page.getByTestId(`team-member-${targetUser.userId}`);
    await expect(memberRow).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId(`member-${targetUser.userId}-role-FINANCE`)).toBeChecked();
    await expect(page.getByTestId(`member-${targetUser.userId}-role-SUPPORT`)).not.toBeChecked();

    await saveShot(page, testInfo, "team-fr-1440.png");

    // Verify audit log row in DB
    const inviteAudit = await dbClient.query<{ action: string }>(
      `SELECT action FROM audit_logs WHERE entity_id = $1 AND action = 'admin.team.invite'`,
      [targetUser.userId],
    );
    expect(inviteAudit.rowCount).toBeGreaterThanOrEqual(1);

    // 3. Mobile 375px FR check on /fr/admin/team
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByTestId("invite-staff-submit")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await assertNoHorizontalOverflow(page);
    await saveShot(page, testInfo, "team-fr-375.png");

    // 4. Arabic RTL desktop (1440px) & mobile (375px) on /ar/admin/team
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/ar/admin/team");
    await expect(page.locator("h1")).toContainText("فريق", { timeout: 15_000 });
    await expect(page.getByTestId("invite-staff-submit")).toBeVisible({ timeout: 15_000 });
    const htmlDir = await page.evaluate(() => document.documentElement.dir);
    expect(htmlDir).toBe("rtl");
    await page.evaluate(() => document.fonts.ready);
    await assertNoHorizontalOverflow(page);
    await saveShot(page, testInfo, "team-ar-1440.png");

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByTestId("invite-staff-submit")).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await saveShot(page, testInfo, "team-ar-375.png");

    // 5. FINANCE staff signs in via an isolated browser context and verifies scoped nav + 403/redirect enforcement
    const staffContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const staffPage = await staffContext.newPage();
    try {
      await signInWithIsolatedUser(staffPage, targetUser, "DemoLearner!2026", { locale: "fr" });
      await staffPage.goto("/fr/admin");
      await expect(staffPage.locator("h1")).toBeVisible({ timeout: 15_000 });

      const sidebarLinks = await staffPage
        .locator("aside nav a[href]")
        .evaluateAll((els) => els.map((el) => el.getAttribute("href")));

      expect(sidebarLinks).toContain("/fr/admin");
      expect(sidebarLinks).toContain("/fr/admin/orders");
      expect(sidebarLinks).toContain("/fr/admin/payments");
      expect(sidebarLinks).not.toContain("/fr/admin/courses");
      expect(sidebarLinks).not.toContain("/fr/admin/users");
      expect(sidebarLinks).not.toContain("/fr/admin/team");
      expect(sidebarLinks).not.toContain("/fr/admin/crm/whatsapp");
      expect(sidebarLinks).not.toContain("/fr/admin/avs");
      expect(sidebarLinks).not.toContain("/fr/admin/audit");
      expect(sidebarLinks).not.toContain("/fr/admin/system");

      await staffPage.evaluate(() => document.fonts.ready);
      await saveShot(staffPage, testInfo, "finance-nav-fr-1440.png");

      // Allowed section: /fr/admin/payments loads cleanly
      await staffPage.goto("/fr/admin/payments");
      await expect(staffPage.locator("h1")).toBeVisible({ timeout: 20_000 });
      expect(staffPage.url()).toContain("/fr/admin/payments");

      // Forbidden page: /fr/admin/courses redirects out of admin/courses once RSC gate evaluates
      await staffPage.goto("/fr/admin/courses");
      await staffPage.waitForURL((u) => !u.pathname.includes("/admin/courses"), { timeout: 20_000 });
      await staffPage.waitForLoadState("load");

      // Forbidden API routes return 403 using FINANCE staff's live browser session cookies
      const teamRes = await staffContext.request.get("/api/admin/team");
      const coursesRes = await staffContext.request.post("/api/admin/courses", {
        headers: { Origin: "http://localhost:3215", "Sec-Fetch-Site": "same-origin" },
        data: {},
      });
      const avsRes = await staffContext.request.get("/api/admin/avs");
      expect(teamRes.status()).toBe(403);
      expect(coursesRes.status()).toBe(403);
      expect(avsRes.status()).toBe(403);
    } finally {
      await staffContext.close();
    }

    // 6. Super Admin returns to /fr/admin/team -> updates FINANCE -> FINANCE+SUPPORT, then removes staff member
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/admin/team");
    await expect(page.getByTestId(`member-${targetUser.userId}-role-SUPPORT`)).toBeVisible({ timeout: 15_000 });

    await page.getByTestId(`member-${targetUser.userId}-role-SUPPORT`).check();
    await page.getByTestId(`save-roles-${targetUser.userId}`).click();
    await expect(page.locator('[role="status"]')).toBeVisible({ timeout: 10_000 });

    await page.getByTestId(`remove-member-${targetUser.userId}`).click();
    await page.getByTestId(`confirm-remove-${targetUser.userId}`).click();
    await expect(page.getByTestId(`team-member-${targetUser.userId}`)).toHaveCount(0, { timeout: 10_000 });

    const postRemoveUser = await dbClient.query<{ role: string }>(
      `SELECT role FROM "user" WHERE id = $1`,
      [targetUser.userId],
    );
    expect(postRemoveUser.rows[0]?.role).toBe("USER");

    const postRemoveRoles = await dbClient.query(
      `SELECT role FROM admin_staff_role WHERE user_id = $1`,
      [targetUser.userId],
    );
    expect(postRemoveRoles.rowCount).toBe(0);
  } finally {
    await dbClient.query(`DELETE FROM audit_logs WHERE actor_user_id = $1 OR entity_id = $1`, [superAdmin.userId]);
    await dbClient.query(`DELETE FROM audit_logs WHERE actor_user_id = $1 OR entity_id = $1`, [targetUser.userId]);
    await dbClient.end();
    await targetUser.cleanup();
    await superAdmin.cleanup();
  }
});
