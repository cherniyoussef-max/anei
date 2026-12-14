import "dotenv/config";
import { expect, test } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser } from "./fixtures/isolated-auth";

test("admin console comprehensive route and feature connectivity test", async ({ page }, testInfo) => {
  test.setTimeout(120000);
  const admin = await createIsolatedUser({
    templateEmail: "admin@anei.local",
    prefix: "admin-conn",
  });

  try {
    await signInWithIsolatedUser(page, admin, "DemoAdmin!!2026");

    await page.setViewportSize({ width: 1440, height: 900 });

    // 1. Verify Enrollments Page
    await page.goto("/fr/admin/enrollments");
    await expect(page.getByRole("heading", { level: 1, name: "Inscriptions aux formations" })).toBeVisible();
    await expect(page.locator(".admin-kpi-grid")).toBeVisible();
    await expect(page.locator(".admin-data-table")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("admin_enrollments_fr_desktop.png"), fullPage: false });

    // 2. Verify Certificates Page
    await page.goto("/fr/admin/certificates");
    await expect(page.getByRole("heading", { level: 1, name: "Certificats officiels délivrés" })).toBeVisible();
    await expect(page.locator(".admin-kpi-grid")).toBeVisible();
    await expect(page.locator(".admin-data-table")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("admin_certificates_fr_desktop.png"), fullPage: false });

    // 3. Verify Orders Page
    await page.goto("/fr/admin/orders");
    await expect(page.getByRole("heading", { level: 1, name: "Commandes clients" })).toBeVisible();
    await expect(page.locator(".admin-kpi-grid")).toBeVisible();
    await expect(page.locator(".admin-data-table")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("admin_orders_fr_desktop.png"), fullPage: false });

    // 4. Verify Payments Page
    await page.goto("/fr/admin/payments");
    await expect(page.getByRole("heading", { level: 1, name: "Transactions de paiement" })).toBeVisible();
    await expect(page.locator(".admin-kpi-grid")).toBeVisible();
    await expect(page.locator(".admin-data-table")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("admin_payments_fr_desktop.png"), fullPage: false });

    // 5. Verify Contacts Page
    await page.goto("/fr/admin/contacts");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // 6. Verify News Page
    await page.goto("/fr/admin/news");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // 7. Test Arabic RTL on all 4 new pages
    await page.goto("/ar/admin/enrollments");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await page.goto("/ar/admin/certificates");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await page.goto("/ar/admin/orders");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await page.goto("/ar/admin/payments");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // 8. Test User Detail Page drilldown & Audit link (scoped to this test's isolated admin row)
    await page.goto(`/fr/admin/users?q=${encodeURIComponent(admin.email)}`);
    const firstUserLink = page.locator(`a[href*="/admin/users/${admin.userId}"]`).first();
    await expect(firstUserLink).toBeVisible();
    await firstUserLink.click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator(".admin-tabs")).toBeVisible();

    // Switch to audit tab
    await page.locator(".admin-tabs").getByRole("link", { name: "Audit" }).click();
    await expect(page.getByRole("link", { name: "Consulter le journal d’audit" })).toBeVisible();
  } finally {
    await admin.cleanup();
  }
});
