import "dotenv/config";
import { expect, test } from "@playwright/test";
import { Client } from "pg";

async function assureCurrentTestSession(page: import("@playwright/test").Page) {
  const cookie = (await page.context().cookies()).find((item) => item.name.includes("session_token"));
  if (!cookie) throw new Error("Better Auth session cookie missing in E2E fixture");
  const token = decodeURIComponent(cookie.value).split(".")[0];
  const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required for test session");
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query(
      `insert into auth_session_assurance
        (id, session_id, user_id, method, verified_at, completed_at, expires_at, created_at, updated_at)
       select gen_random_uuid()::text, id, user_id, 'EMAIL', now(), now(), expires_at, now(), now()
       from session where token = $1
       on conflict (session_id) do update set verified_at=now(), completed_at=now(), expires_at=excluded.expires_at, updated_at=now()`,
      [token],
    );
  } finally {
    await client.end();
  }
}

async function loginAsAdmin(page: import("@playwright/test").Page) {
  await page.goto("/fr/login");
  const form = page.locator(".auth-form");
  await form.getByLabel("Email", { exact: true }).fill("admin@anei.local");
  await form.getByLabel("Mot de passe", { exact: true }).fill("DemoAdmin!!2026");
  await form.getByRole("button", { name: "Accéder à mon espace" }).click();
  await expect(
    page.locator('[data-login-step="2"]').or(page.locator(".auth-channel-card")).first(),
  ).toBeVisible({ timeout: 20_000 });
  await assureCurrentTestSession(page);
}

test.describe.serial("ANEI contact and appointment administration", () => {
  test.beforeEach(async ({ baseURL }) => {
    const dbURL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
    const isLocal = (value?: string) => value && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname);
    test.skip(!isLocal(baseURL) || !isLocal(dbURL), "Uses a local app and seeded local PostgreSQL.");
    const { Client } = await import("pg");
    const client = new Client({ connectionString: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query('delete from "rateLimit"');
    } finally {
      await client.end();
    }
  });

  test("2. Admin Console: Contacts and appointment records", async ({ page }) => {
    await loginAsAdmin(page);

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
  });
});
