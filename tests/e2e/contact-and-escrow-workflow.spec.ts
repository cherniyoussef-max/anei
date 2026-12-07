import "dotenv/config";
import { expect, test } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser } from "./fixtures/isolated-auth";

test.describe.serial("ANEI contact and appointment administration", () => {
  test.beforeEach(async ({ baseURL }) => {
    const dbURL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
    const isLocal = (value?: string) => value && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname);
    test.skip(!isLocal(baseURL) || !isLocal(dbURL), "Uses a local app and seeded local PostgreSQL.");
  });

  test("2. Admin Console: Contacts and appointment records", async ({ page }) => {
    const admin = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: "escrow-admin",
    });

    try {
      await signInWithIsolatedUser(page, admin, "DemoAdmin!!2026");

      // 1. Admin Contacts Manager
      await page.goto("/fr/admin/contacts");
      await expect(page.locator("h1")).toContainText("Messages & Demandes de Contact");
      await expect(page.getByText("Total messages", { exact: true })).toBeVisible();

      // 2. Admin AVS & Escrow Manager
      await page.goto("/fr/admin/avs");
      await expect(page.locator("h1")).toContainText("Annuaire & Réservations AVS");

      // Switch to Tab 2: Bookings & Escrow
      const bookingsTab = page.locator('button:has-text("Suivi des rendez-vous & réservations")');
      await bookingsTab.click();

      // Verify 4 Escrow KPI summary cards
      await expect(page.locator("text=Réservations").first()).toBeVisible();
      await expect(page.locator("text=Séquestre historique à vérifier").first()).toBeVisible();
      await expect(page.locator("text=Frais estimés").first()).toBeVisible();
      await expect(page.locator("text=Versements historiques à vérifier").first()).toBeVisible();

      await expect(page.getByRole("button", { name: "Débloquer AVS" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Rembourser" })).toHaveCount(0);
    } finally {
      await admin.cleanup();
    }
  });
});
