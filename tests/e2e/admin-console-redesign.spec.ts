import "dotenv/config";
import { expect, test } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser } from "./fixtures/isolated-auth";

test("admin console and marketing analytics redesign test", async ({ page, request }, testInfo) => {
  test.setTimeout(90000);
  const admin = await createIsolatedUser({
    templateEmail: "admin@anei.local",
    prefix: "admin-redesign",
  });

  try {
    await signInWithIsolatedUser(page, admin, "DemoAdmin!!2026");

    // 1. Admin Overview - Desktop (1440x900)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/admin");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "À traiter" })).toBeVisible();
    await expect(page.locator(".admin-dashboard-grid")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("admin_overview_fr_desktop.png"), fullPage: false });

    // 2. Admin Overview - Mobile (375x812)
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/fr/admin");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("admin_overview_fr_mobile.png"), fullPage: false });

    // 3. Admin Marketing & Audience - Desktop (1440x900)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/admin/marketing");
    await expect(page.getByRole("heading", { level: 1, name: "Marketing & Analyse d'Audience" })).toBeVisible();
    await expect(page.locator(".admin-kpi-grid")).toBeVisible();
    await expect(page.locator("#audience-directory")).toBeVisible();
    await expect(page.locator(".admin-data-table")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("admin_marketing_fr_desktop.png"), fullPage: true });

    // 4. Admin Marketing & Audience - Mobile (375x812)
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/fr/admin/marketing");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("admin_marketing_fr_mobile.png"), fullPage: false });

    // 5. Admin Marketing & Audience - Arabic RTL Desktop (1440x900)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/ar/admin/marketing");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("admin_marketing_ar_desktop.png"), fullPage: false });

    // 6. Test Marketing CSV Export endpoint
    const cookies = await page.context().cookies();
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const exportRes = await request.get("/api/admin/marketing/export", {
      headers: { Cookie: cookieHeader },
    });
    expect(exportRes.status()).toBe(200);
    expect(exportRes.headers()["content-type"]).toContain("text/csv");
    const text = await exportRes.text();
    expect(text.length).toBeGreaterThan(100);
    expect(text).toContain("ID");
    expect(text).toContain("Téléphone");
    expect(text).toContain("Gouvernorat");
  } finally {
    await admin.cleanup();
  }
});
