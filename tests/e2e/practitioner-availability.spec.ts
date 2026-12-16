import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { Client } from "pg";
import { expect, test, type Page } from "@playwright/test";

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
const databaseUrl = process.env.TEST_DATABASE_URL || process.env.ANEI_SPECIALIST_TEST_DATABASE_URL;
const screenshotDir = process.env.ANEI_QA_SCREENSHOTS;

async function signInAssured(page: Page, db: Client, origin: string, email: string, password: string) {
  const response = await page.request.post("/api/auth/sign-in/email", {
    headers: { origin },
    data: { email, password },
  });
  expect(response.status()).toBe(200);
  const cookie = (await page.context().cookies()).find((item) => item.name.includes("session_token"));
  expect(cookie).toBeDefined();
  const token = decodeURIComponent(cookie!.value).split(".")[0];
  await db.query(
    `INSERT INTO auth_session_assurance (id, session_id, user_id, method, verified_at, completed_at, expires_at, created_at, updated_at)
     SELECT $1, id, user_id, 'EMAIL', now(), now(), expires_at, now(), now() FROM session WHERE token=$2
     ON CONFLICT(session_id) DO NOTHING`,
    [randomUUID(), token],
  );
}

async function checkAndShot(page: Page, name: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width);
  if (screenshotDir) {
    await mkdir(screenshotDir, { recursive: true });
    await page.screenshot({ path: join(screenshotDir, `${name}-${width}.png`), fullPage: true });
  }
}

test("practitioner edits availability (FR/AR, 375/1440), public profile shows next slot, another user gets 403", async ({
  browser,
  page,
  baseURL,
}) => {
  test.setTimeout(150_000);
  test.skip(!databaseUrl || !baseURL, "An explicit local test database and local browser URL are required.");
  if (!loopback.has(new URL(databaseUrl!).hostname) || !loopback.has(new URL(baseURL!).hostname)) {
    throw new Error("E2E fixtures require loopback services.");
  }

  const db = new Client({ connectionString: databaseUrl });
  await db.connect();

  const userAId = randomUUID();
  const userBId = randomUUID();
  const specProfileAId = randomUUID();
  const avsProfileAId = randomUUID();
  const specSlugA = `spec-avail-${userAId.slice(0, 8)}`;
  const avsSlugA = `avs-avail-${userAId.slice(0, 8)}`;
  const emailA = `practitioner-a-${userAId}@example.test`;
  const emailB = `practitioner-b-${userBId}@example.test`;
  const password = `LocalTest!${randomUUID()}`;
  const origin = new URL(baseURL!).origin;

  // Tomorrow in Africa/Tunis
  const tunisToday = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Tunis" }).format(new Date());
  const tomorrowDate = new Date(`${tunisToday}T12:00:00Z`);
  tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
  const tomorrowIso = tomorrowDate.toISOString().slice(0, 10);
  const tomorrowWeekday = tomorrowDate.getUTCDay();

  const dayAfterDate = new Date(`${tunisToday}T12:00:00Z`);
  dayAfterDate.setUTCDate(dayAfterDate.getUTCDate() + 2);
  const dayAfterIso = dayAfterDate.toISOString().slice(0, 10);
  const dayAfterWeekday = dayAfterDate.getUTCDay();

  try {
    await db.query(
      `INSERT INTO "user" (id, name, email, email_verified, role, locale, profile_type, created_at, updated_at)
       VALUES
         ($1, 'Dr. Amira Ben Salah', $2, true, 'USER', 'fr', 'specialist', now(), now()),
         ($3, 'Dr. Autre Praticien', $4, true, 'USER', 'fr', 'specialist', now(), now())`,
      [userAId, emailA, userBId, emailB],
    );

    const hashed = await hashPassword(password);
    await db.query(
      `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
       VALUES
         ($1, $2, 'credential', $2, $3, now(), now()),
         ($4, $5, 'credential', $5, $3, now(), now())`,
      [randomUUID(), userAId, hashed, randomUUID(), userBId],
    );

    await db.query(
      `INSERT INTO persona_membership (id, user_id, persona, status, is_primary, created_at, updated_at)
       VALUES
         ($1, $2, 'SPECIALIST', 'ACTIVE', true, now(), now()),
         ($3, $2, 'AVS', 'ACTIVE', false, now(), now()),
         ($4, $5, 'SPECIALIST', 'ACTIVE', true, now(), now())`,
      [randomUUID(), userAId, randomUUID(), randomUUID(), userBId],
    );

    await db.query(
      `INSERT INTO avs_profiles (
         id, user_id, display_name, slug, directory_type, category, city_fr, city_ar,
         governorate_fr, governorate_ar, specialty_fr, specialty_ar, availability_fr, availability_ar,
         certified, visible, verification_status, consultation_duration_minutes, accepted_modalities, created_at, updated_at
       ) VALUES
         ($1, $2, 'Dr. Amira Ben Salah', $3, 'SPECIALIST', 'ORTHOPHONISTE', 'Tunis', 'تونس',
          'Tunis', 'تونس', 'Orthophonie', 'تقويم النطق', 'Sur rendez-vous', 'بموعد مسبق',
          true, true, 'CERTIFIED_ACTIVE', 45, 'BOTH', now(), now()),
         ($4, $2, 'Amira AVS', $5, 'AVS', 'AVS', 'Tunis', 'تونس',
          'Tunis', 'تونس', 'Accompagnement scolaire', 'مرافقة مدرسية', 'Disponible', 'متاح',
          true, true, 'CERTIFIED_ACTIVE', 60, 'BOTH', now(), now())`,
      [specProfileAId, userAId, specSlugA, avsProfileAId, avsSlugA],
    );

    // 1. Practitioner A edits Specialist availability in FR (desktop 1440 & mobile 375)
    await signInAssured(page, db, origin, emailA, password);
    await page.goto("/fr/specialist/disponibilites");
    await expect(page.getByRole("heading", { name: "Gestion des disponibilités" })).toBeVisible();

    // Remove all existing default rules so our test slot is deterministic
    const removeButtons = page.locator('[data-weekday] button[aria-label^="Supprimer la plage"]');
    while ((await removeButtons.count()) > 0) {
      await removeButtons.first().click();
    }

    // Add custom range on tomorrow and day after tomorrow: 10:30 - 12:00
    await page.locator("#rule-weekday").selectOption(String(tomorrowWeekday));
    await page.locator("#rule-modality").selectOption("IN_PERSON");
    await page.locator("#rule-start").fill("10:30");
    await page.locator("#rule-end").fill("12:00");
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();

    await page.locator("#rule-weekday").selectOption(String(dayAfterWeekday));
    await page.locator("#rule-modality").selectOption("ONLINE");
    await page.locator("#rule-start").fill("14:00");
    await page.locator("#rule-end").fill("15:30");
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();

    const savePromise = page.waitForResponse(
      (res) => res.url().includes("/api/practitioner/availability") && res.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "Enregistrer les disponibilités" }).click();
    const saveRes = await savePromise;
    expect(saveRes.status()).toBe(200);
    await expect(page.getByText("Grille hebdomadaire enregistrée")).toBeVisible();

    // Add a holiday exception on tomorrow so the next available slot shifts to dayAfterIso 14:00
    await page.locator("#exc-reason").selectOption("HOLIDAY");
    await page.locator("#exc-start-date").fill(tomorrowIso);
    await page.locator("#exc-end-date").fill(tomorrowIso);
    await page.locator("#exc-label").fill("Congé de test");

    const excPromise = page.waitForResponse(
      (res) => res.url().includes("/api/practitioner/availability/exceptions") && res.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Ajouter l’exception" }).click();
    const excRes = await excPromise;
    expect(excRes.status()).toBe(201);
    const createdExcId = (await excRes.json()).exception.id as string;
    await expect(page.getByText("Congé de test")).toBeVisible();

    await checkAndShot(page, "specialist-availability-fr", 1440);
    await checkAndShot(page, "specialist-availability-fr", 375);

    // Check public specialist profile shows Next available slot = 14:00 (since tomorrow is blocked by holiday)
    await page.goto(`/fr/specialistes/${specSlugA}`);
    const nextSlotBanner = page.getByTestId("next-available-slot");
    await expect(nextSlotBanner).toBeVisible();
    await expect(nextSlotBanner).toContainText("Prochaine disponibilité");
    await expect(nextSlotBanner).toContainText("14:00");
    await checkAndShot(page, "specialist-public-fr", 1440);
    await checkAndShot(page, "specialist-public-fr", 375);

    // 2. Practitioner A switches to Arabic AVS availability page and checks RTL, Arabic weekdays, times dir="ltr" at 375 & 1440
    await page.goto("/ar/avs/espace/disponibilites");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { name: "إدارة التوافر والمواعيد" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "الإثنين" })).toBeVisible();
    await expect(page.locator('[dir="ltr"]').first()).toBeVisible();

    await checkAndShot(page, "avs-availability-ar", 1440);
    await checkAndShot(page, "avs-availability-ar", 375);

    // Check public AVS profile in Arabic shows Next available slot
    await page.goto(`/ar/avs/${avsSlugA}`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByTestId("next-available-slot")).toContainText("أقرب موعد متاح");
    await checkAndShot(page, "avs-public-ar", 1440);
    await checkAndShot(page, "avs-public-ar", 375);

    // 3. Another authenticated practitioner (User B) CANNOT edit User A's profile, rules, or exceptions -> 403
    const browserB = await browser.newPage({ baseURL });
    try {
      await signInAssured(browserB, db, origin, emailB, password);

      const patchProfile403 = await browserB.request.patch("/api/practitioner/profile", {
        headers: { origin },
        data: { profileId: specProfileAId, bioFr: "Modification non autorisée" },
      });
      expect(patchProfile403.status()).toBe(403);

      const putAvail403 = await browserB.request.put("/api/practitioner/availability", {
        headers: { origin },
        data: {
          profileId: specProfileAId,
          availabilityStatusLabel: "UNAVAILABLE",
          acceptedModalities: "BOTH",
          rules: [],
        },
      });
      expect(putAvail403.status()).toBe(403);

      const postExc403 = await browserB.request.post("/api/practitioner/availability/exceptions", {
        headers: { origin },
        data: {
          profileId: specProfileAId,
          startDate: dayAfterIso,
          endDate: dayAfterIso,
          allDay: true,
          reason: "HOLIDAY",
        },
      });
      expect(postExc403.status()).toBe(403);

      const delExc403 = await browserB.request.delete(
        `/api/practitioner/availability/exceptions/${createdExcId}?profileId=${specProfileAId}`,
        { headers: { origin } },
      );
      expect(delExc403.status()).toBe(403);
    } finally {
      await browserB.close();
    }
  } finally {
    await db.query(`DELETE FROM avs_profiles WHERE user_id = ANY($1)`, [[userAId, userBId]]);
    await db.query(`DELETE FROM audit_logs WHERE actor_user_id = ANY($1)`, [[userAId, userBId]]);
    await db.query(`DELETE FROM "user" WHERE id = ANY($1)`, [[userAId, userBId]]);
    await db.end();
  }
});
