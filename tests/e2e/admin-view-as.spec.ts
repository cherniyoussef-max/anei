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

async function saveShot(page: Page, testInfo: TestInfo, filename: string) {
  const dir = process.env.ANEI_QA_SCREENSHOT_DIR?.trim();
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, filename), fullPage: false });
    return;
  }
  await page.screenshot({ path: testInfo.outputPath(filename), fullPage: false });
}

async function assertNoHorizontalOverflow(page: Page) {
  await expect
    .poll(
      () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      { timeout: 5_000 },
    )
    .toBe(true);
}

test("Admin View-As: desktop FR full lifecycle, read-only enforcement, banner switch, exit, and audit logs", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "mobile-chromium", "Desktop and explicit mobile flows covered separately.");
  test.setTimeout(120_000);

  const admin = await createIsolatedUser({
    templateEmail: "admin@anei.local",
    prefix: "qa-viewas-admin",
  });

  try {
    await signInWithIsolatedUser(page, admin, "DemoAdmin!!2026", { locale: "fr" });

    // 1. Desktop 1440 FR: Admin dashboard & View-as menu
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/admin");
    await page.waitForLoadState("load");

    const dashboardViewAsBtn = page.getByTestId("admin-dashboard-view-as");
    await expect(dashboardViewAsBtn).toBeVisible();
    await expect(page.locator("aside").getByTestId("admin-sidebar-view-as")).toBeVisible();

    await dashboardViewAsBtn.click();
    await expect(page.getByTestId("view-as-option-PARENT")).toBeVisible();
    await saveShot(page, testInfo, "admin-view-as-menu-1440-fr.png");

    // 2. Click Parent -> lands on /fr/parent with yellow/amber View-as banner
    await page.getByTestId("view-as-option-PARENT").click();
    await page.waitForURL("**/fr/parent", { timeout: 20_000 });
    await page.waitForLoadState("load");

    const banner = page.getByTestId("view-as-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute("role", "status");
    await expect(banner).toContainText("Parent");
    await expect(banner).toContainText("Lecture seule");
    await expect(page.getByTestId("view-as-remaining-time")).toContainText(/\d{2}:\d{2}/);
    await assertNoHorizontalOverflow(page);
    await saveShot(page, testInfo, "view-as-banner-parent-1440-fr.png");

    // Verify Parent demo data is present (linked child Amal Mansouri)
    await expect(page.locator("main")).toContainText("Amal Mansouri");

    // 3. Snapshot parent user DB state before attempted write
    const client = new Client({ connectionString: getTestDbUrl() });
    await client.connect();
    let beforeName = "";
    let beforeOrderCount = 0;
    try {
      await verifyIsolatedRunDatabaseOwnership(client);
      const uRes = await client.query<{ name: string }>(`SELECT name FROM "user" WHERE email = 'parent@anei.local' LIMIT 1`);
      beforeName = uRes.rows[0]?.name ?? "";
      const oRes = await client.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM orders`);
      beforeOrderCount = Number(oRes.rows[0]?.cnt ?? "0");
    } finally {
      await client.end();
    }

    // 4. Write actions while previewing MUST fail with 403 PREVIEW_READ_ONLY
    const profilePatchRes = await page.evaluate(async () => {
      const res = await fetch("/api/account/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ firstName: "Hacked" }),
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    });
    expect(profilePatchRes.status).toBe(403);
    expect(profilePatchRes.body?.error).toBe("PREVIEW_READ_ONLY");

    const contactPostRes = await page.evaluate(async () => {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Test", email: "test@example.com", subject: "Test", message: "Test message body" }),
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    });
    expect(contactPostRes.status).toBe(403);
    expect(contactPostRes.body?.error).toBe("PREVIEW_READ_ONLY");

    const authPostRes = await page.evaluate(async () => {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: "x", newPassword: "y" }),
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    });
    expect(authPostRes.status).toBe(403);
    expect(authPostRes.body?.error).toBe("PREVIEW_READ_ONLY");

    // Verify DB rows remained unchanged
    const verifyClient = new Client({ connectionString: getTestDbUrl() });
    await verifyClient.connect();
    try {
      await verifyIsolatedRunDatabaseOwnership(verifyClient);
      const uRes = await verifyClient.query<{ name: string }>(`SELECT name FROM "user" WHERE email = 'parent@anei.local' LIMIT 1`);
      expect(uRes.rows[0]?.name).toBe(beforeName);
      const oRes = await verifyClient.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM orders`);
      expect(Number(oRes.rows[0]?.cnt ?? "0")).toBe(beforeOrderCount);
    } finally {
      await verifyClient.end();
    }

    // 5. Switch to Learner from the banner switcher -> lands on /fr/dashboard
    await page.getByTestId("view-as-banner-switcher").selectOption("STUDENT");
    await page.waitForURL("**/fr/dashboard", { timeout: 20_000 });
    await page.waitForLoadState("load");
    await expect(page.getByTestId("view-as-banner")).toContainText("Apprenant");
    await expect(page.locator("main")).toContainText("Bonjour, Amal");

    // 5b. Switch through the remaining 4 spaces to ensure every preview account renders cleanly
    for (const nextSpace of [
      { persona: "TEACHER", urlPart: "/fr/teacher", text: "Karim Ben Amor" },
      { persona: "AVS", urlPart: "/fr/avs/espace", text: "Salma Karray" },
      { persona: "SPECIALIST", urlPart: "/fr/specialist", text: "Dr. Amina Trabelsi" },
      { persona: "ORGANIZATION", urlPart: "/fr/organization", text: "Institut Pilote Inclusion" },
    ]) {
      await page.getByTestId("view-as-banner-switcher").selectOption(nextSpace.persona);
      await page.waitForURL(`**${nextSpace.urlPart}`, { timeout: 20_000 });
      await page.waitForLoadState("load");
      await expect(page.getByTestId("view-as-banner")).toBeVisible();
      await expect(page.locator("main")).toContainText(nextSpace.text);
    }

    // 6. Click Exit -> returns to /fr/admin and cookie is cleared
    await page.getByTestId("view-as-exit-button").click();
    await page.waitForURL("**/fr/admin", { timeout: 20_000 });
    await page.waitForLoadState("load");
    await expect(page.getByTestId("view-as-banner")).toHaveCount(0);

    const cookies = await page.context().cookies();
    const impersonationCookie = cookies.find((c) => c.name === "anei_impersonation" && c.value.length > 0);
    expect(impersonationCookie).toBeUndefined();

    // 7. Verify audit log rows exist for view_as.start and view_as.exit
    const auditClient = new Client({ connectionString: getTestDbUrl() });
    await auditClient.connect();
    try {
      await verifyIsolatedRunDatabaseOwnership(auditClient);
      const auditRes = await auditClient.query<{ action: string }>(
        `SELECT action FROM audit_logs WHERE actor_user_id = $1 AND action IN ('view_as.start', 'view_as.exit') ORDER BY created_at ASC`,
        [admin.userId],
      );
      const actions = auditRes.rows.map((r) => r.action);
      expect(actions).toContain("view_as.start");
      expect(actions).toContain("view_as.exit");
    } finally {
      await auditClient.end();
    }
  } finally {
    await admin.cleanup();
  }
});

test("Admin View-As: 375px AR and FR mobile flows, banner tap targets, RTL layout, and screenshots", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "mobile-chromium", "Explicit 375px viewports tested here.");
  test.setTimeout(120_000);

  const admin = await createIsolatedUser({
    templateEmail: "admin@anei.local",
    prefix: "qa-viewas-ar-admin",
  });

  try {
    await signInWithIsolatedUser(page, admin, "DemoAdmin!!2026", { locale: "ar" });

    // Mobile 375px AR
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/ar/admin");
    await page.waitForLoadState("load");

    await page.getByTestId("admin-dashboard-view-as").click();
    await expect(page.getByTestId("view-as-option-PARENT")).toBeVisible();
    await saveShot(page, testInfo, "admin-view-as-menu-375-ar.png");

    await page.getByTestId("view-as-option-PARENT").click();
    await page.waitForURL("**/ar/parent", { timeout: 20_000 });
    await page.waitForLoadState("load");

    const banner = page.getByTestId("view-as-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute("dir", "rtl");
    await expect(banner).toContainText("للقراءة فقط");
    await assertNoHorizontalOverflow(page);

    // Tap targets >= 44px on phone
    const exitBox = await page.getByTestId("view-as-exit-button").boundingBox();
    const switchBox = await page.getByTestId("view-as-banner-switcher").boundingBox();
    expect(exitBox && exitBox.height >= 44).toBe(true);
    expect(switchBox && switchBox.height >= 44).toBe(true);

    await saveShot(page, testInfo, "view-as-banner-parent-375-ar.png");

    // Also capture 375px FR banner screenshot
    await page.goto("/fr/parent");
    await page.waitForLoadState("load");
    await expect(page.getByTestId("view-as-banner")).toContainText("Lecture seule");
    await assertNoHorizontalOverflow(page);
    await saveShot(page, testInfo, "view-as-banner-parent-375-fr.png");

    // Switch back to AR, switch to Learner, then Exit
    await page.goto("/ar/parent");
    await page.waitForLoadState("load");
    await page.getByTestId("view-as-banner-switcher").selectOption("STUDENT");
    await page.waitForURL("**/ar/dashboard", { timeout: 20_000 });
    await page.waitForLoadState("load");
    await assertNoHorizontalOverflow(page);

    await page.getByTestId("view-as-exit-button").click();
    await page.waitForURL("**/ar/admin", { timeout: 20_000 });
    await page.waitForLoadState("load");
    await expect(page.getByTestId("view-as-banner")).toHaveCount(0);
  } finally {
    await admin.cleanup();
  }
});

test("Admin View-As security: non-admin user gets 403 on POST /api/admin/view-as", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "mobile-chromium", "API security check runs once on chromium.");
  test.setTimeout(60_000);

  const nonAdmin = await createIsolatedUser({
    templateEmail: "learner@anei.local",
    prefix: "qa-viewas-nonadmin",
    personaOverride: { persona: "STUDENT", status: "ACTIVE" },
  });

  try {
    await signInWithIsolatedUser(page, nonAdmin, "DemoLearner!2026", { locale: "fr" });

    const res = await page.evaluate(async () => {
      const response = await fetch("/api/admin/view-as", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ persona: "PARENT" }),
      });
      return { status: response.status, body: await response.json().catch(() => null) };
    });

    expect(res.status).toBe(403);
    expect(res.body?.error).toBe("FORBIDDEN");
  } finally {
    await nonAdmin.cleanup();
  }
});
