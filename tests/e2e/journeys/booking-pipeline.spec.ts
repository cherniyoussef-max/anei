import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, test, type Page } from "@playwright/test";
import {
  createIsolatedUser,
  getTestDbUrl,
  isolateRateLimitFingerprint,
  signInWithIsolatedUser,
  verifyIsolatedRunDatabaseOwnership,
} from "../fixtures/isolated-auth";
import { reportScreenshotDir } from "../fixtures/report-dir";

const MAILPIT_URL = process.env.ANEI_MAILPIT_URL?.trim() || process.env.MAILPIT_URL?.trim() || "http://127.0.0.1:8025";

async function fetchLatestOtpFromMailpit(recipientEmail: string): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const listRes = await fetch(`${MAILPIT_URL}/api/v1/messages?limit=20`);
    if (listRes.ok) {
      const listJson = (await listRes.json()) as {
        messages?: Array<{ ID: string; To?: Array<{ Address?: string }> }>;
      };
      const match = (listJson.messages ?? []).find((msg) =>
        (msg.To ?? []).some((to) => to.Address?.toLowerCase() === recipientEmail.toLowerCase()),
      );
      if (match) {
        const detailRes = await fetch(`${MAILPIT_URL}/api/v1/message/${match.ID}`);
        if (detailRes.ok) {
          const detail = (await detailRes.json()) as { Text?: string; HTML?: string };
          const body = `${detail.Text ?? ""} ${detail.HTML ?? ""}`;
          const codeMatch = body.match(/\b(\d{6})\b/);
          if (codeMatch?.[1]) return codeMatch[1];
        }
      }
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for OTP email in Mailpit for ${recipientEmail}`);
}

async function signInViaUi(page: Page, email: string, password: string) {
  await isolateRateLimitFingerprint(page);
  await page.locator("#login-email-input").fill(email);
  await page.locator("#login-password-input").fill(password);
  await page.locator('form.auth-form button[type="submit"]').click();

  // Handle optional email assurance OTP step via Mailpit if prompted
  const sendOtpBtn = page.getByRole("button", { name: /Envoyer le code de vérification|إرسال رمز التحقق/ });
  const appeared = await sendOtpBtn.waitFor({ state: "visible", timeout: 12_000 }).then(() => true).catch(() => false);
  if (appeared) {
    const [otpRes] = await Promise.all([
      page.waitForResponse((res) => res.url().includes("/api/auth/assurance/send-otp") && res.request().method() === "POST"),
      sendOtpBtn.click(),
    ]);
    expect(otpRes.status(), await otpRes.text().catch(() => "")).toBe(200);
    const otp = await fetchLatestOtpFromMailpit(email);
    await page.locator("#auth-otp-input").waitFor({ state: "visible", timeout: 10_000 });
    await page.locator("#auth-otp-input").fill(otp);
    const verifyBtn = page.getByRole("button", {
      name: /Confirmer et accéder|تأكيد الرمز والمتابعة|Vérifier|تأكيد/,
    });
    if (await verifyBtn.isVisible().catch(() => false)) {
      await verifyBtn.click();
    }
  }
}

test.describe.serial("Round 5 Booking Pipeline (Seeded Profiles, FR 1440 & AR 375, Fake ClicToPay)", () => {
  test.beforeEach(({ baseURL }) => {
    const dbUrl = process.env.TEST_DATABASE_URL;
    const isLocal = (val?: string) =>
      Boolean(val && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(val).hostname));
    test.skip(
      !isLocal(baseURL) || !isLocal(dbUrl) || process.env.ANEI_E2E_ENABLE_CLICTOPAY !== "true",
      "Requires local app with ENABLE_CLICTOPAY=true, fake ClicToPay server, Mailpit, and disposable E2E DB.",
    );
  });

  test("FR 1440 full specialist journey: search -> slot -> visitor login -> child -> ClicToPay decline & pay -> spaces & slot consumed", async ({
    browser,
    page,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();

    const parent = await createIsolatedUser({
      templateEmail: "parent@anei.local",
      prefix: "r5-parent-fr",
    });
    const childId = randomUUID();
    const childEmail = `r5-child-${childId.slice(0, 8)}@example.test`;
    const createdBookingIds: string[] = [];

    try {
      await verifyIsolatedRunDatabaseOwnership(db);

      // Link a child to the isolated parent so the child step offers linked-child selection
      await db.query(
        `INSERT INTO "user" (id, name, email, email_verified, profile_type, created_at, updated_at)
         VALUES ($1, 'Rayan Ben Salem', $2, true, 'learner', now(), now())`,
        [childId, childEmail],
      );
      await db.query(
        `INSERT INTO parent_student_link
          (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, 'MOTHER', 'ACTIVE', 'ADMIN', 'VERIFIED_BY_ADMIN', now(), $2, now(), now())`,
        [randomUUID(), parent.userId, childId],
      );

      await page.setViewportSize({ width: 1440, height: 900 });

      // 1. Search seeded specialist "Amina"
      await page.goto("/fr/specialistes?q=Amina");
      await expect(page.getByRole("heading", { name: "Dr. Amina Trabelsi" })).toBeVisible();
      await page.getByRole("link", { name: /Consulter le profil/i }).first().click();
      await page.waitForURL(/\/fr\/specialistes\/dr-amina-trabelsi/);

      // Verify initials skip "Dr." ("AT"), single discipline label ("Orthophoniste"), price card fee note, no TND / no 0% commission copy
      await expect(page.locator(".anei-practitioner-avatar")).toHaveText("AT");
      await expect(page.locator(".anei-practitioner-chip-discipline").first()).toHaveText("Orthophoniste");
      await expect(page.getByText("50 DT").first()).toBeVisible();
      await expect(page.getByText(/\+ 15% frais de plateforme/i).first()).toBeVisible();
      await expect(page.getByText(/50\s*TND|zéro commission|Paiement direct sur place/i)).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);

      // 2. Pick format, day, and time as visitor; desktop button shows real fee-inclusive total (57,5 DT)
      const widget = page.locator(".specialist-booking-widget");
      const inPersonBtn = widget.getByRole("button", { name: /Sur place/i });
      await expect(inPersonBtn).toContainText("57,5 DT");
      await expect(inPersonBtn).toContainText("dont 7,5 DT de frais de plateforme");
      await inPersonBtn.click();
      const firstEnabledDay = widget.locator(".anei-avs-date-options button:enabled").first();
      await firstEnabledDay.click();
      const firstTimeBtn = widget.locator(".anei-avs-time-options button").first();
      const pickedTime = (await firstTimeBtn.innerText()).trim();
      await firstTimeBtn.click();

      const desktopCta = widget.getByTestId("booking-desktop-cta");
      await expect(desktopCta).toContainText("Prendre rendez-vous · 57,5 DT");
      const ctaText = await desktopCta.innerText();
      const buttonAmount = parseFloat((ctaText.match(/([\d.,]+)\s*DT/i)?.[1] ?? "0").replace(",", "."));
      expect(buttonAmount).toBe(57.5);
      await desktopCta.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByTestId("booking-step-auth")).toBeVisible();

      // 3. Visitor signs in and returns to the SAME profile with the SAME slot selected
      await dialog.getByTestId("booking-auth-login").click();
      await page.waitForURL(/\/fr\/connexion\?next=/);
      await signInViaUi(page, parent.email, "DemoParent!!2026");

      await page.waitForURL(/\/fr\/specialistes\/dr-amina-trabelsi\?.*mode=IN_PERSON.*book=1/, { timeout: 25_000 });
      const returnedDialog = page.getByRole("dialog");
      await expect(returnedDialog.getByTestId("booking-step-child")).toBeVisible({ timeout: 15_000 });
      await expect(returnedDialog.getByTestId("booking-step-child")).toContainText(pickedTime);

      // 4. Choose the linked child & fill need
      await returnedDialog.getByTestId(`child-preset-${childId}`).click();
      await expect(returnedDialog.locator("#avs-booking-child-name")).toHaveValue("Rayan Ben Salem");
      await returnedDialog.locator("#avs-booking-child-needs").fill("Bilan orthophonique complet pour trouble du langage.");
      await returnedDialog.getByTestId("booking-next-btn").click();

      // 5. Pay step -> ClicToPay DECLINE first (and assert ClicToPay Montant matches button total)
      await expect(returnedDialog.getByTestId("booking-step-pay")).toBeVisible();
      await returnedDialog.locator("#avs-booking-parent-phone").fill("+21622111333");

      const bookingRespPromise = page.waitForResponse(
        (res) => res.url().endsWith("/api/avs/bookings") && res.request().method() === "POST",
      );
      await returnedDialog.getByTestId("booking-pay-submit").click();
      const bookingResp = await bookingRespPromise;
      expect(bookingResp.status()).toBe(201);
      const bookingId = (await bookingResp.json()).booking.id as string;
      createdBookingIds.push(bookingId);

      await page.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
      const clictopayAmountText = await page.locator("body").innerText();
      const clictopayAmount = parseFloat(clictopayAmountText.match(/([\d.,]+)\s*TND/i)?.[1]?.replace(",", ".") ?? "0");
      expect(clictopayAmount).toBe(buttonAmount);

      await page.getByTestId("fake-clictopay-decline").click();
      await page.waitForURL(/\/fr\/paiement\/echec\?order=/, { timeout: 20_000 });
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

      // Retry from Mes rendez-vous -> ClicToPay SUCCESS
      await page.getByRole("link", { name: /Mes rendez-vous/i }).click();
      await page.waitForURL(/\/fr\/mes-rendez-vous/);
      await page.getByRole("button", { name: /Payer via ClicToPay/i }).first().click();
      await page.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
      await page.getByTestId("fake-clictopay-pay").click();
      await page.waitForURL(/\/fr\/paiement\/succes\?order=/, { timeout: 20_000 });
      await expect(page.getByRole("heading", { name: "Paiement du rendez-vous confirmé" })).toBeVisible();

      // 6. Verify DB state
      const dbRow = await db.query<{
        payment_status: string;
        escrow_status: string;
        payment_mode: string;
        requested_date: string;
        requested_time_slot: string;
        paid_at: Date | null;
      }>(
        `SELECT payment_status, escrow_status, payment_mode, requested_date, requested_time_slot, paid_at
         FROM avs_booking_requests WHERE id = $1`,
        [bookingId],
      );
      expect(dbRow.rows[0]?.payment_mode).toBe("PLATFORM_ESCROW");
      expect(dbRow.rows[0]?.payment_status).toBe("HELD_IN_ESCROW");
      expect(dbRow.rows[0]?.escrow_status).toBe("HELD_IN_ESCROW");
      expect(dbRow.rows[0]?.paid_at).not.toBeNull();
      const bookedDate = dbRow.rows[0]!.requested_date;

      // 7. Verify parent's "Mes rendez-vous"
      await page.goto("/fr/mes-rendez-vous");
      await expect(page.getByText("Payé · fonds sécurisés").first()).toBeVisible();
      await expect(page.getByText("Rayan Ben Salem").first()).toBeVisible();

      // 8. Verify appointment appears in Dr. Amina's specialist space
      const specCtx = await browser.newContext({ baseURL });
      const specPage = await specCtx.newPage();
      try {
        await specPage.setViewportSize({ width: 1440, height: 900 });
        await signInWithIsolatedUser(
          specPage,
          { email: "specialist@anei.local" },
          "DemoSpec!!2026Tunisie",
          { locale: "fr" },
        );
        await specPage.goto("/fr/specialist/consultations");
        await expect(specPage.getByText("Rayan Ben Salem").first()).toBeVisible();
      } finally {
        await specCtx.close();
      }

      // 9. Verify the booked slot is NO LONGER FREE on Dr. Amina's profile
      await page.goto("/fr/specialistes/dr-amina-trabelsi");
      // Same mode and day as the booking above: the first date can be disabled (e.g. a Sunday).
      const profileWidget = page.locator(".specialist-booking-widget");
      await profileWidget.getByRole("button", { name: /Sur place/i }).click();
      const dayBtn = profileWidget.locator(".anei-avs-date-options button:enabled").first();
      await dayBtn.click();
      const remainingTimes = await page.locator(".specialist-booking-widget .anei-avs-time-options button").allInnerTexts();
      expect(remainingTimes.map((t) => t.trim())).not.toContain(pickedTime);
      expect(bookedDate).toBeTruthy();
    } finally {
      if (createdBookingIds.length > 0) {
        await db.query(
          `DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE item_type = 'booking' AND item_id = ANY($1))`,
          [createdBookingIds],
        );
        await db.query(`DELETE FROM orders WHERE item_type = 'booking' AND item_id = ANY($1)`, [createdBookingIds]);
        await db.query(`DELETE FROM avs_booking_requests WHERE id = ANY($1)`, [createdBookingIds]);
      }
      await db.query(`DELETE FROM parent_student_link WHERE student_user_id = $1`, [childId]);
      await db.query(`DELETE FROM "user" WHERE id = $1`, [childId]);
      await parent.cleanup();
      await db.end();
    }
  });

  test("AR 375 phone sticky bar + full-screen sheet + back/close slot retention + no-slot profiles + AVS request flow", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();

    const parentAr = await createIsolatedUser({
      templateEmail: "parent@anei.local",
      prefix: "r5-parent-ar",
    });
    const createdBookingIds: string[] = [];

    try {
      await verifyIsolatedRunDatabaseOwnership(db);
      await page.setViewportSize({ width: 375, height: 812 });
      await signInWithIsolatedUser(page, parentAr, "DemoParent!!2026", { locale: "ar" });

      // 1. AR 375 on seeded specialist Dr. Karim Mansour
      await page.goto("/ar/specialistes/dr-karim-mansour");
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.locator(".anei-practitioner-avatar")).toHaveText("KM");
      await expect(page.locator(".anei-practitioner-chip-discipline").first()).toHaveText("أخصائي نفسي");
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

      // Sticky bottom bar visible on phone with real fee-inclusive total (60 DT + 15% = 69 DT on default IN_PERSON, then ONLINE = 57,5 د.ت)
      const stickyBar = page.getByTestId("booking-sticky-bar");
      await expect(stickyBar).toBeVisible();
      await expect(stickyBar).toContainText("69");
      await stickyBar.getByRole("button").click();

      const sheet = page.getByRole("dialog");
      await expect(sheet.getByTestId("booking-step-format")).toBeVisible();
      const onlineChoice = sheet.getByRole("button", { name: /عن بعد/ });
      await expect(onlineChoice).toContainText("57,5");
      await expect(onlineChoice).toContainText("7,5");
      await onlineChoice.click();
      await sheet.getByTestId("booking-next-btn").click();

      await expect(sheet.getByTestId("booking-step-day")).toBeVisible();
      await sheet.getByTestId("booking-next-btn").click();

      await expect(sheet.getByTestId("booking-step-time")).toBeVisible();
      const chosenTimeBtn = sheet.getByTestId("booking-step-time").getByRole("button").last();
      const chosenTime = (await chosenTimeBtn.innerText()).trim();
      await chosenTimeBtn.click();

      // Test Back keeps state, Close keeps state
      await sheet.getByTestId("booking-back-btn").click();
      await expect(sheet.getByTestId("booking-step-day")).toBeVisible();
      await sheet.getByTestId("booking-next-btn").click();
      await expect(sheet.getByTestId("booking-step-time")).toBeVisible();
      await sheet.getByTestId("booking-close-btn").click();
      await expect(sheet).not.toBeVisible();

      // Reopen sticky bar -> sticky bar now reflects updated ONLINE total (57,5 د.ت)
      await expect(stickyBar).toContainText("57,5");
      const stickyAmountText = await stickyBar.getByRole("button").innerText();
      const mobileButtonAmount = parseFloat(
        (stickyAmountText.match(/([\d.,]+)\s*(?:د\.ت|DT)/i)?.[1] ?? "0").replace(",", "."),
      );
      expect(mobileButtonAmount).toBe(57.5);
      await stickyBar.getByRole("button").click();
      await expect(sheet.getByTestId("booking-step-format")).toBeVisible();
      await expect(sheet.getByRole("button", { name: /عن بعد/ })).toHaveAttribute("aria-pressed", "true");
      await sheet.getByTestId("booking-next-btn").click();
      await sheet.getByTestId("booking-next-btn").click();
      await expect(sheet.getByRole("button", { name: chosenTime })).toHaveAttribute("aria-pressed", "true");
      await sheet.getByTestId("booking-next-btn").click();

      // Child -> Pay -> Fake ClicToPay Pay (amount matches mobile sticky bar total)
      await expect(sheet.getByTestId("booking-step-child")).toBeVisible();
      await sheet.locator("#avs-booking-child-name").fill("ياسين");
      await sheet.locator("#avs-booking-child-needs").fill("استشارة نفسية عصبية عن بعد.");
      await sheet.getByTestId("booking-next-btn").click();

      await expect(sheet.getByTestId("booking-step-pay")).toBeVisible();
      await sheet.locator("#avs-booking-parent-phone").fill("+21622999444");
      const specBookingPromise = page.waitForResponse(
        (res) => res.url().endsWith("/api/avs/bookings") && res.request().method() === "POST",
      );
      await sheet.getByTestId("booking-pay-submit").click();
      const specRes = await specBookingPromise;
      expect(specRes.status()).toBe(201);
      createdBookingIds.push((await specRes.json()).booking.id as string);

      await page.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
      const mobileClictopayText = await page.locator("body").innerText();
      const mobileClictopayAmount = parseFloat(
        mobileClictopayText.match(/([\d.,]+)\s*TND/i)?.[1]?.replace(",", ".") ?? "0",
      );
      expect(mobileClictopayAmount).toBe(mobileButtonAmount);

      await page.getByTestId("fake-clictopay-pay").click();
      await page.waitForURL(/\/ar\/paiement\/succes\?order=/, { timeout: 20_000 });
      await expect(page.getByRole("heading", { name: "تم تأكيد دفع الموعد" })).toBeVisible();

      // 2. Directory cards & no-slot profiles show calm messages without booking buttons
      await page.goto("/fr/specialistes?q=Mehdi");
      await expect(page.getByTestId("card-no-slots").first()).toContainText("Pas de créneau disponible");
      await page.goto("/ar/specialistes/dr-mehdi-jaziri");
      await expect(page.getByTestId("no-slots-notice")).toBeVisible();
      await expect(page.getByTestId("booking-sticky-bar")).toHaveCount(0);
      await expect(page.getByRole("button", { name: /حجز موعد|متابعة الحجز|Prendre/ })).toHaveCount(0);

      await page.goto("/ar/avs?q=Aymen");
      await expect(page.getByTestId("card-no-slots").first()).toContainText("لا توجد مواعيد متاحة");
      await page.goto("/ar/avs/aymen-chaabane");
      await expect(page.getByTestId("no-slots-notice")).toBeVisible();
      await expect(page.getByTestId("booking-sticky-bar")).toHaveCount(0);
      await expect(page.getByRole("link", { name: /عرض المواعيد|Voir les créneaux/ })).toHaveCount(0);

      // 3. AVS request flow still works without payment (Salma Karray, FR 1440)
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/fr/avs/salma-karray");
      await expect(page.locator(".anei-practitioner-avatar")).toHaveText("SK");
      const avsWidget = page.locator(".avs-booking-widget");
      await avsWidget.getByTestId("booking-desktop-cta").click();
      const avsDialog = page.getByRole("dialog");
      await expect(avsDialog.getByTestId("booking-step-child")).toBeVisible();
      await avsDialog.locator("#avs-booking-child-name").fill("Nour");
      await avsDialog.locator("#avs-booking-child-needs").fill("Accompagnement scolaire quotidien.");
      await avsDialog.getByTestId("booking-next-btn").click();
      await expect(avsDialog.getByTestId("booking-step-pay")).toBeVisible();
      await avsDialog.locator("#avs-booking-parent-phone").fill("+21622555666");

      const avsResPromise = page.waitForResponse(
        (res) => res.url().endsWith("/api/avs/bookings") && res.request().method() === "POST",
      );
      await avsDialog.getByTestId("booking-pay-submit").click();
      const avsRes = await avsResPromise;
      expect(avsRes.status()).toBe(201);
      const avsBody = (await avsRes.json()).booking as { id: string; paymentStatus: string };
      createdBookingIds.push(avsBody.id);
      expect(avsBody.paymentStatus).toBe("PAY_ON_SITE");
      await expect(avsDialog.getByTestId("booking-step-done")).toBeVisible();
    } finally {
      if (createdBookingIds.length > 0) {
        await db.query(
          `DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE item_type = 'booking' AND item_id = ANY($1))`,
          [createdBookingIds],
        );
        await db.query(`DELETE FROM orders WHERE item_type = 'booking' AND item_id = ANY($1)`, [createdBookingIds]);
        await db.query(`DELETE FROM avs_booking_requests WHERE id = ANY($1)`, [createdBookingIds]);
      }
      await parentAr.cleanup();
      await db.end();
    }
  });

  test("Abandoned checkout holds slot, releases it once hold_expires_at passes, shows Expiré non payé, and fake slugs 404", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();

    const parent = await createIsolatedUser({
      templateEmail: "parent@anei.local",
      prefix: "r5-hold-abandoned",
    });
    const createdBookingIds: string[] = [];

    try {
      await verifyIsolatedRunDatabaseOwnership(db);

      // Item 3 check: deleted fake example profile renders normal 404 page instead of "Exemple fictif"
      await page.goto("/fr/specialistes/exemple-orthophonie");
      await expect(page.getByText("Exemple fictif")).toHaveCount(0);
      await expect(page.locator("body")).toContainText(/introuvable|404/i);

      await page.setViewportSize({ width: 1440, height: 900 });
      await signInWithIsolatedUser(page, parent, "DemoParent!!2026", { locale: "fr" });
      await page.goto("/fr/specialistes/dr-amina-trabelsi");

      const widget = page.locator(".avs-booking-widget");
      await widget.getByRole("button", { name: /Sur place/i }).click();
      const firstDayBtn = widget.locator(".anei-avs-date-options button:enabled").first();
      const pickedDayAria = (await firstDayBtn.getAttribute("aria-label")) ?? "";
      await firstDayBtn.click();
      const firstTimeBtn = widget.locator(".anei-avs-time-options button").first();
      const pickedSlotText = (await firstTimeBtn.innerText()).trim();
      await firstTimeBtn.click();

      await widget.getByTestId("booking-desktop-cta").click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByTestId("booking-step-child")).toBeVisible();
      await dialog.locator("#avs-booking-child-name").fill("Sami");
      await dialog.locator("#avs-booking-child-needs").fill("Évaluation orthophonique initiale.");
      await dialog.getByTestId("booking-next-btn").click();

      // Verify 20-minute hold countdown banner is shown on the pay step
      await expect(dialog.getByTestId("booking-step-pay")).toBeVisible();
      await expect(dialog.getByTestId("booking-hold-countdown")).toContainText(
        "Créneau réservé pour vous pendant 20 min",
      );
      await dialog.locator("#avs-booking-parent-phone").fill("+21622444555");

      const bookingRespPromise = page.waitForResponse(
        (res) => res.url().endsWith("/api/avs/bookings") && res.request().method() === "POST",
      );
      await dialog.getByTestId("booking-pay-submit").click();
      const bookingResp = await bookingRespPromise;
      expect(bookingResp.status()).toBe(201);
      const bookingJson = (await bookingResp.json()) as {
        booking: { id: string; status: string; holdExpiresAt: string | null };
      };
      const bookingId = bookingJson.booking.id;
      createdBookingIds.push(bookingId);
      expect(bookingJson.booking.status).toBe("AWAITING_PAYMENT");
      expect(bookingJson.booking.holdExpiresAt).not.toBeNull();

      // Redirect reaches ClicToPay, then family closes/abandons without completing checkout
      await page.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });

      // While active, the held slot must NOT be offered as free on the specialist page
      await page.goto("/fr/specialistes/dr-amina-trabelsi");
      await widget.getByRole("button", { name: /Sur place/i }).click();
      const heldDayBtn = widget.getByRole("button", { name: pickedDayAria });
      if ((await heldDayBtn.count()) > 0 && (await heldDayBtn.isEnabled())) {
        await heldDayBtn.click();
        await expect(widget.locator(".anei-avs-time-options button", { hasText: pickedSlotText })).toHaveCount(0);
      }

      // Simulate hold expiry in database
      await db.query(
        `UPDATE avs_booking_requests SET hold_expires_at = now() - interval '2 minutes' WHERE id = $1`,
        [bookingId],
      );

      // Reload specialist page -> lazy expireBookingHolds() cancels the hold and releases the slot
      await page.goto("/fr/specialistes/dr-amina-trabelsi");
      await widget.getByRole("button", { name: /Sur place/i }).click();
      await widget.getByRole("button", { name: pickedDayAria }).click();
      await expect(widget.locator(".anei-avs-time-options button", { hasText: pickedSlotText })).toHaveCount(1);

      // Verify Mes rendez-vous shows the abandoned hold as "Expiré, non payé" with no Pay CTA
      await page.goto("/fr/mes-rendez-vous");
      const bookingCard = page.getByTestId(`learner-booking-${bookingId}`);
      await expect(bookingCard).toContainText("Expiré, non payé");
      await expect(bookingCard.getByRole("button", { name: /Payer via ClicToPay/i })).toHaveCount(0);
    } finally {
      if (createdBookingIds.length > 0) {
        await db.query(
          `DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE item_type = 'booking' AND item_id = ANY($1))`,
          [createdBookingIds],
        );
        await db.query(`DELETE FROM orders WHERE item_type = 'booking' AND item_id = ANY($1)`, [createdBookingIds]);
        await db.query(`DELETE FROM avs_booking_requests WHERE id = ANY($1)`, [createdBookingIds]);
      }
      await parent.cleanup();
      await db.end();
    }
  });

  test("FR 1440 family free cancellation (>= 24h) refunds 100%, notifies via Mailpit, and frees slot", async ({
    page,
    browser,
  }) => {
    test.setTimeout(150_000);
    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();

    const parent = await createIsolatedUser({
      templateEmail: "parent@anei.local",
      prefix: "cxl-fr-parent",
    });
    const createdBookingIds: string[] = [];
    const shotDir = reportScreenshotDir("25-cancellation");

    try {
      await verifyIsolatedRunDatabaseOwnership(db);
      await page.setViewportSize({ width: 1440, height: 900 });
      await signInWithIsolatedUser(page, parent, "DemoParent!!2026", { locale: "fr" });

      // Check policy line on specialist profile pricing card and /fr/conditions
      await page.goto("/fr/specialistes/dr-amina-trabelsi");
      await expect(page.locator("main")).toContainText("Annulation gratuite (100 %)");
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);

      const widget = page.locator(".avs-booking-widget");
      await widget.getByRole("button", { name: /En ligne/i }).click();
      // Pick the furthest available weekday (>= 24h ahead)
      const dayButtons = widget.locator(".anei-avs-date-options button:enabled");
      const lastDayIdx = (await dayButtons.count()) - 1;
      const pickedDayBtn = dayButtons.nth(lastDayIdx);
      const pickedDayAria = (await pickedDayBtn.getAttribute("aria-label")) ?? "";
      await pickedDayBtn.click();

      const timeButtons = widget.locator(".anei-avs-time-options button");
      const pickedTimeBtn = timeButtons.last();
      const pickedTime = (await pickedTimeBtn.innerText()).trim();
      await pickedTimeBtn.click();

      await widget.getByTestId("booking-desktop-cta").click();
      const dialog = page.getByRole("dialog");
      await dialog.locator("#avs-booking-child-name").fill("Ines Ben Ali");
      await dialog.locator("#avs-booking-child-needs").fill("Suivi orthophonique programmé.");
      await dialog.getByTestId("booking-next-btn").click();

      await expect(dialog.getByTestId("booking-step-pay")).toBeVisible();
      await expect(dialog.getByTestId("booking-step-pay")).toContainText("Politique d'annulation");
      await dialog.locator("#avs-booking-parent-phone").fill("+21622111222");

      const bookingRespPromise = page.waitForResponse(
        (res) => res.url().endsWith("/api/avs/bookings") && res.request().method() === "POST",
      );
      await dialog.getByTestId("booking-pay-submit").click();
      const bookingResp = await bookingRespPromise;
      expect(bookingResp.status()).toBe(201);
      const { booking } = (await bookingResp.json()) as { booking: { id: string } };
      createdBookingIds.push(booking.id);

      await page.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
      await page.locator('button[name="action"][value="pay"]').click();
      await page.waitForURL(/\/fr\/paiement\/succes/, { timeout: 20_000 });

      // Specialist confirms the booking
      const specCtx = await browser.newContext();
      const specPage = await specCtx.newPage();
      try {
        await signInWithIsolatedUser(
          specPage,
          { email: "specialist@anei.local" },
          "DemoSpec!!2026Tunisie",
          { locale: "fr" },
        );
        await specPage.goto("/fr/specialist/consultations");
        const specCard = specPage.getByTestId(`practitioner-booking-${booking.id}`);
        await expect(specCard).toBeVisible();
        await specCard.getByRole("button", { name: /Confirmer ce rendez-vous/i }).click();
        await expect(specCard).toContainText("Confirmé");
      } finally {
        await specCtx.close();
      }

      // Parent cancels free (>= 24h) on /fr/mes-rendez-vous
      await page.goto("/fr/mes-rendez-vous");
      const bookingCard = page.getByTestId(`learner-booking-${booking.id}`);
      await expect(bookingCard).toContainText("Rendez-vous confirmé");
      await page.getByTestId(`learner-booking-cancel-${booking.id}`).click();

      const previewSummary = page.getByTestId("cancel-preview-summary");
      await expect(previewSummary).toContainText("Annulation gratuite (remboursement à 100 %)");
      await page.screenshot({ path: `${shotDir}/fr-1440-cancel-preview.png` });

      await page.locator("#learner-cancel-reason").fill("Empêchement familial imprévu");
      const cancelPromise = page.waitForResponse(
        (res) => res.url().includes(`/api/avs/bookings/${booking.id}/cancel`) && res.request().method() === "POST",
      );
      await page.getByTestId("confirm-cancel-booking-btn").click();
      const cancelRes = await cancelPromise;
      expect(cancelRes.status()).toBe(200);

      await expect(bookingCard).toContainText("Remboursé");
      await page.screenshot({ path: `${shotDir}/fr-1440-cancelled-rdv.png` });

      // Assert DB state
      const dbRow = await db.query<{
        status: string;
        payment_status: string;
        cancellation_reason: string;
        amount_millimes: number;
        refund_amount_millimes: number;
        practitioner_kept_millimes: number;
        platform_kept_millimes: number;
      }>(
        `SELECT status, payment_status, cancellation_reason, amount_millimes, refund_amount_millimes,
                practitioner_kept_millimes, platform_kept_millimes
         FROM avs_booking_requests WHERE id = $1`,
        [booking.id],
      );
      expect(dbRow.rows[0]?.status).toBe("CANCELLED");
      expect(dbRow.rows[0]?.payment_status).toBe("REFUNDED_TO_PARENT");
      expect(dbRow.rows[0]?.cancellation_reason).toBe("FAMILY_FREE");
      expect(dbRow.rows[0]?.refund_amount_millimes).toBe(dbRow.rows[0]?.amount_millimes);
      expect(dbRow.rows[0]?.practitioner_kept_millimes).toBe(0);
      expect(dbRow.rows[0]?.platform_kept_millimes).toBe(0);

      // Assert slot is free again on specialist profile
      await page.goto("/fr/specialistes/dr-amina-trabelsi");
      await widget.getByRole("button", { name: /En ligne/i }).click();
      await widget.getByRole("button", { name: pickedDayAria }).click();
      await expect(widget.locator(".anei-avs-time-options button", { hasText: pickedTime })).toHaveCount(1);

      // Assert Mailpit received cancellation email for parent
      const mpRes = await fetch(`${MAILPIT_URL}/api/v1/messages?limit=30`);
      expect(mpRes.ok).toBe(true);
      const mpJson = (await mpRes.json()) as {
        messages?: Array<{ Subject?: string; To?: Array<{ Address?: string }> }>;
      };
      const hasCancelEmail = (mpJson.messages ?? []).some(
        (m) =>
          (m.To ?? []).some((t) => t.Address?.toLowerCase() === parent.email.toLowerCase()) &&
          /annulé|Remboursement/i.test(m.Subject ?? ""),
      );
      expect(hasCancelEmail).toBe(true);
    } finally {
      if (createdBookingIds.length > 0) {
        await db.query(
          `DELETE FROM outbox_event WHERE aggregate_type = 'booking' AND aggregate_id = ANY($1)`,
          [createdBookingIds],
        );
        await db.query(
          `DELETE FROM payment_refunds WHERE order_id IN (SELECT id FROM orders WHERE item_type = 'booking' AND item_id = ANY($1))`,
          [createdBookingIds],
        );
        await db.query(
          `DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE item_type = 'booking' AND item_id = ANY($1))`,
          [createdBookingIds],
        );
        await db.query(`DELETE FROM orders WHERE item_type = 'booking' AND item_id = ANY($1)`, [createdBookingIds]);
        await db.query(`DELETE FROM avs_booking_requests WHERE id = ANY($1)`, [createdBookingIds]);
      }
      await parent.cleanup();
      await db.end();
    }
  });

  test("AR 375 RTL family late cancellation (< 24h confirmed) -> 50% refund & 85/15 kept split", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();

    const parentAr = await createIsolatedUser({
      templateEmail: "parent@anei.local",
      prefix: "cxl-ar-parent",
    });
    const createdBookingIds: string[] = [];
    const shotDir = reportScreenshotDir("25-cancellation");

    try {
      await verifyIsolatedRunDatabaseOwnership(db);
      await page.setViewportSize({ width: 375, height: 812 });
      await signInWithIsolatedUser(page, parentAr, "DemoParent!!2026", { locale: "ar" });

      // Book and pay via AR 375 sheet on Dr. Karim Mansour
      await page.goto("/ar/specialistes/dr-karim-mansour");
      await page.getByTestId("booking-sticky-bar").getByRole("button").click();
      const sheet = page.getByRole("dialog");
      await sheet.getByTestId("booking-next-btn").click(); // format
      await sheet.getByTestId("booking-next-btn").click(); // day
      await sheet.getByTestId("booking-step-time").getByRole("button").last().click();
      await sheet.getByTestId("booking-next-btn").click(); // time -> child
      await sheet.locator("#avs-booking-child-name").fill("يوسف العربي");
      await sheet.locator("#avs-booking-child-needs").fill("متابعة نفسية تربوية.");
      await sheet.getByTestId("booking-next-btn").click();
      await sheet.locator("#avs-booking-parent-phone").fill("+21622333444");

      const bookingRespPromise = page.waitForResponse(
        (res) => res.url().endsWith("/api/avs/bookings") && res.request().method() === "POST",
      );
      await sheet.getByTestId("booking-pay-submit").click();
      const bookingResp = await bookingRespPromise;
      expect(bookingResp.status()).toBe(201);
      const { booking } = (await bookingResp.json()) as { booking: { id: string } };
      createdBookingIds.push(booking.id);

      await page.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
      await page.locator('button[name="action"][value="pay"]').click();
      await page.waitForURL(/\/ar\/paiement\/succes/, { timeout: 20_000 });

      // Move slot to 3 hours ahead (Tunis wall clock) & mark CONFIRMED so cancellation is strictly < 24h & before start
      const nearFuture = new Date(Date.now() + 3 * 3600_000);
      const tunisDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Tunis" }).format(nearFuture);
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Africa/Tunis",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(nearFuture);
      const hh = (parts.find((p) => p.type === "hour")?.value ?? "12").padStart(2, "0");
      const mm = (parts.find((p) => p.type === "minute")?.value ?? "00").padStart(2, "0");
      await db.query(
        `UPDATE avs_booking_requests
         SET status = 'CONFIRMED', requested_date = $1, requested_time_slot = $2, updated_at = now()
         WHERE id = $3`,
        [tunisDate, `${hh}:${mm} (45m)`, booking.id],
      );

      await page.goto("/ar/mes-rendez-vous");
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

      await page.getByTestId(`learner-booking-cancel-${booking.id}`).click();
      const previewSummary = page.getByTestId("cancel-preview-summary");
      await expect(previewSummary).toContainText("إلغاء متأخر");
      await expect(previewSummary).toContainText("50٪");
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
      await page.screenshot({ path: `${shotDir}/ar-375-late-cancel-preview.png` });

      const cancelPromise = page.waitForResponse(
        (res) => res.url().includes(`/api/avs/bookings/${booking.id}/cancel`) && res.request().method() === "POST",
      );
      await page.getByTestId("confirm-cancel-booking-btn").click();
      expect((await cancelPromise).status()).toBe(200);

      const card = page.getByTestId(`learner-booking-${booking.id}`);
      await expect(card).toContainText("استرداد جزئي");
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
      await page.screenshot({ path: `${shotDir}/ar-375-late-cancelled.png` });

      const dbRow = await db.query<{
        status: string;
        payment_status: string;
        cancellation_reason: string;
        amount_millimes: number;
        avs_payout_millimes: number;
        platform_fee_millimes: number;
        refund_amount_millimes: number;
        practitioner_kept_millimes: number;
        platform_kept_millimes: number;
      }>(
        `SELECT status, payment_status, cancellation_reason, amount_millimes, avs_payout_millimes,
                platform_fee_millimes, refund_amount_millimes, practitioner_kept_millimes, platform_kept_millimes
         FROM avs_booking_requests WHERE id = $1`,
        [booking.id],
      );
      const r = dbRow.rows[0]!;
      expect(r.status).toBe("CANCELLED");
      expect(r.payment_status).toBe("PARTIALLY_REFUNDED");
      expect(r.cancellation_reason).toBe("FAMILY_LATE");
      expect(r.practitioner_kept_millimes).toBe(Math.round(r.avs_payout_millimes * 0.5));
      expect(r.platform_kept_millimes).toBe(Math.round(r.platform_fee_millimes * 0.5));
      expect(r.refund_amount_millimes).toBe(r.amount_millimes - r.practitioner_kept_millimes - r.platform_kept_millimes);
    } finally {
      if (createdBookingIds.length > 0) {
        await db.query(
          `DELETE FROM outbox_event WHERE aggregate_type = 'booking' AND aggregate_id = ANY($1)`,
          [createdBookingIds],
        );
        await db.query(
          `DELETE FROM payment_refunds WHERE order_id IN (SELECT id FROM orders WHERE item_type = 'booking' AND item_id = ANY($1))`,
          [createdBookingIds],
        );
        await db.query(
          `DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE item_type = 'booking' AND item_id = ANY($1))`,
          [createdBookingIds],
        );
        await db.query(`DELETE FROM orders WHERE item_type = 'booking' AND item_id = ANY($1)`, [createdBookingIds]);
        await db.query(`DELETE FROM avs_booking_requests WHERE id = ANY($1)`, [createdBookingIds]);
      }
      await parentAr.cleanup();
      await db.end();
    }
  });

  test("Practitioner dashboard excludes unpaid holds and practitioner cancel requires reason with 100% refund", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();

    const parent = await createIsolatedUser({
      templateEmail: "parent@anei.local",
      prefix: "cxl-prac-parent",
    });
    const createdBookingIds: string[] = [];
    const shotDir = reportScreenshotDir("25-cancellation");

    try {
      await verifyIsolatedRunDatabaseOwnership(db);
      await page.setViewportSize({ width: 1440, height: 900 });

      // 1) Parent initiates an unpaid AWAITING_PAYMENT hold (abandons before payment)
      await signInWithIsolatedUser(page, parent, "DemoParent!!2026", { locale: "fr" });
      await page.goto("/fr/specialistes/dr-amina-trabelsi");
      const widget = page.locator(".avs-booking-widget");
      const firstDayBtn = widget.locator(".anei-avs-date-options button:enabled").first();
      await firstDayBtn.click();
      await widget.locator(".anei-avs-time-options button").first().click();
      await widget.getByTestId("booking-desktop-cta").click();
      const dialog = page.getByRole("dialog");
      await dialog.locator("#avs-booking-child-name").fill("UnpaidHoldKid");
      await dialog.locator("#avs-booking-child-needs").fill("Hold test not paid.");
      await dialog.getByTestId("booking-next-btn").click();
      await dialog.locator("#avs-booking-parent-phone").fill("+21622000999");

      const holdResPromise = page.waitForResponse(
        (res) => res.url().endsWith("/api/avs/bookings") && res.request().method() === "POST",
      );
      await dialog.getByTestId("booking-pay-submit").click();
      const holdRes = await holdResPromise;
      const holdJson = (await holdRes.json()) as { booking: { id: string } };
      createdBookingIds.push(holdJson.booking.id);
      // The widget redirects to the payment page on its own; let that finish (the parent abandons there)
      // so the next navigation is not aborted by it.
      await page.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });

      // 2) Parent creates & pays a second booking on another slot
      await page.goto("/fr/specialistes/dr-amina-trabelsi");
      await widget.locator(".anei-avs-date-options button:enabled").nth(1).click();
      await widget.locator(".anei-avs-time-options button").nth(1).click();
      await widget.getByTestId("booking-desktop-cta").click();
      await dialog.locator("#avs-booking-child-name").fill("PaidPracCancelKid");
      await dialog.locator("#avs-booking-child-needs").fill("Paid booking for practitioner cancel.");
      await dialog.getByTestId("booking-next-btn").click();
      await dialog.locator("#avs-booking-parent-phone").fill("+21622000888");
      const paidResPromise = page.waitForResponse(
        (res) => res.url().endsWith("/api/avs/bookings") && res.request().method() === "POST",
      );
      await dialog.getByTestId("booking-pay-submit").click();
      const paidJson = (await (await paidResPromise).json()) as { booking: { id: string } };
      createdBookingIds.push(paidJson.booking.id);
      await page.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
      await page.locator('button[name="action"][value="pay"]').click();
      await page.waitForURL(/\/fr\/paiement\/succes/, { timeout: 20_000 });

      // 3) Sign in as Dr. Amina -> verify UnpaidHoldKid is NOT shown, PaidPracCancelKid IS shown, then cancel with reason
      const specCtx = await page.context().browser()!.newContext();
      const specPage = await specCtx.newPage();
      try {
        await specPage.setViewportSize({ width: 1440, height: 900 });
        await signInWithIsolatedUser(
          specPage,
          { email: "specialist@anei.local" },
          "DemoSpec!!2026Tunisie",
          { locale: "fr" },
        );
        await specPage.goto("/fr/specialist/consultations");
        await expect(specPage.locator("main")).not.toContainText("UnpaidHoldKid");
        await expect(specPage.locator("main")).not.toContainText("Paiement en attente");

        const paidCard = specPage.getByTestId(`practitioner-booking-${paidJson.booking.id}`);
        await expect(paidCard).toBeVisible();
        await specPage.getByTestId(`practitioner-cancel-${paidJson.booking.id}`).click();
        await expect(specPage.getByRole("dialog")).toContainText("100 %");
        await specPage.screenshot({ path: `${shotDir}/fr-1440-practitioner-cancel-modal.png` });

        await specPage.locator("#prac-cancel-reason").fill("Indisponibilité médicale urgente");
        const cancelRespPromise = specPage.waitForResponse(
          (res) => res.url().includes(`/api/practitioner/bookings/${paidJson.booking.id}`) && res.request().method() === "PATCH",
        );
        await specPage.getByTestId("confirm-practitioner-cancel-btn").click();
        expect((await cancelRespPromise).status()).toBe(200);
        await expect(paidCard).toContainText("Annulé par vous");
        await expect(paidCard).toContainText("0,000");

        const dbRow = await db.query<{
          status: string;
          payment_status: string;
          cancellation_reason: string;
          cancelled_by_role: string;
          refund_amount_millimes: number;
          amount_millimes: number;
        }>(
          `SELECT status, payment_status, cancellation_reason, cancelled_by_role, refund_amount_millimes, amount_millimes
           FROM avs_booking_requests WHERE id = $1`,
          [paidJson.booking.id],
        );
        expect(dbRow.rows[0]?.status).toBe("CANCELLED");
        expect(dbRow.rows[0]?.payment_status).toBe("REFUNDED_TO_PARENT");
        expect(dbRow.rows[0]?.cancellation_reason).toBe("PRACTITIONER");
        expect(dbRow.rows[0]?.cancelled_by_role).toBe("PRACTITIONER");
        expect(dbRow.rows[0]?.refund_amount_millimes).toBe(dbRow.rows[0]?.amount_millimes);
      } finally {
        await specCtx.close();
      }
    } finally {
      if (createdBookingIds.length > 0) {
        await db.query(
          `DELETE FROM outbox_event WHERE aggregate_type = 'booking' AND aggregate_id = ANY($1)`,
          [createdBookingIds],
        );
        await db.query(
          `DELETE FROM payment_refunds WHERE order_id IN (SELECT id FROM orders WHERE item_type = 'booking' AND item_id = ANY($1))`,
          [createdBookingIds],
        );
        await db.query(
          `DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE item_type = 'booking' AND item_id = ANY($1))`,
          [createdBookingIds],
        );
        await db.query(`DELETE FROM orders WHERE item_type = 'booking' AND item_id = ANY($1)`, [createdBookingIds]);
        await db.query(`DELETE FROM avs_booking_requests WHERE id = ANY($1)`, [createdBookingIds]);
      }
      await parent.cleanup();
      await db.end();
    }
  });

  test("FR 1440 admin console shows 3-in-30-days practitioner flag and retries REFUND_PENDING booking without refund row", async ({
    page,
    browser,
  }) => {
    test.setTimeout(150_000);
    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();

    const admin = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: "cxl-admin",
    });
    const parent = await createIsolatedUser({
      templateEmail: "parent@anei.local",
      prefix: "cxl-adm-parent",
    });
    const createdBookingIds: string[] = [];
    const shotDir = reportScreenshotDir("25-cancellation");

    try {
      await verifyIsolatedRunDatabaseOwnership(db);

      const profileRes = await db.query<{ id: string }>(
        `SELECT id FROM avs_profiles WHERE slug = 'dr-amina-trabelsi' LIMIT 1`,
      );
      const profileId = profileRes.rows[0]!.id;

      // 1) Create a real paid booking through ClicToPay so fake ClicToPay can refund it when admin clicks Retry
      await page.setViewportSize({ width: 1440, height: 900 });
      await signInWithIsolatedUser(page, parent, "DemoParent!!2026", { locale: "fr" });
      await page.goto("/fr/specialistes/dr-amina-trabelsi");

      const widget = page.locator(".avs-booking-widget");
      const lastDayIdx = (await widget.locator(".anei-avs-date-options button:enabled").count()) - 1;
      await widget.locator(".anei-avs-date-options button:enabled").nth(lastDayIdx).click();
      await widget.locator(".anei-avs-time-options button").last().click();
      await widget.getByTestId("booking-desktop-cta").click();

      const dialog = page.getByRole("dialog");
      await dialog.locator("#avs-booking-child-name").fill("AdminRetryKid");
      await dialog.locator("#avs-booking-child-needs").fill("Test admin pending refund retry.");
      await dialog.getByTestId("booking-next-btn").click();
      await dialog.locator("#avs-booking-parent-phone").fill("+21622777888");

      const bookingRespPromise = page.waitForResponse(
        (res) => res.url().endsWith("/api/avs/bookings") && res.request().method() === "POST",
      );
      await dialog.getByTestId("booking-pay-submit").click();
      const { booking } = (await (await bookingRespPromise).json()) as { booking: { id: string } };
      createdBookingIds.push(booking.id);

      await page.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
      await page.locator('button[name="action"][value="pay"]').click();
      await page.waitForURL(/\/fr\/paiement\/succes/, { timeout: 20_000 });

      // Simulate crash state: booking is CANCELLED + REFUND_PENDING with NO payment_refunds row yet,
      // plus 3 recent PRACTITIONER cancellations in the past 30 days on Dr. Amina's profile.
      await db.query(
        `UPDATE avs_booking_requests
         SET status = 'CANCELLED',
             payment_status = 'REFUND_PENDING',
             escrow_status = 'NOT_APPLICABLE',
             cancellation_reason = 'PRACTITIONER',
             cancelled_by_role = 'PRACTITIONER',
             cancelled_at = now(),
             refund_amount_millimes = amount_millimes,
             practitioner_kept_millimes = 0,
             platform_kept_millimes = 0,
             updated_at = now()
         WHERE id = $1`,
        [booking.id],
      );

      for (let i = 0; i < 2; i += 1) {
        const syntheticId = randomUUID();
        createdBookingIds.push(syntheticId);
        await db.query(
          `INSERT INTO avs_booking_requests
            (id, avs_profile_id, parent_user_id, parent_name, parent_email, parent_phone, child_name, need_description,
             requested_date, requested_time_slot, meeting_type, status, amount_millimes, platform_fee_millimes,
             avs_payout_millimes, payment_mode, platform_commission_percent, net_practitioner_payout_millimes,
             escrow_status, payment_status, payment_method, cancellation_reason, cancelled_at, cancelled_by_role,
             refund_amount_millimes, practitioner_kept_millimes, platform_kept_millimes, created_at, updated_at)
           VALUES
            ($1, $2, $3, 'Parent Hist', $4, '+21622000100', 'Hist Kid', 'Need',
             (current_date + ($5::int * interval '1 day'))::date, '09:00 (45m)', 'IN_PERSON', 'CANCELLED',
             0, 0, 0, 'PAY_ON_SITE', 0, 0, 'NOT_APPLICABLE', 'PAY_ON_SITE', 'PAY_ON_SITE',
             'PRACTITIONER', now() - interval '2 days', 'PRACTITIONER', NULL, NULL, NULL, now(), now())`,
          [syntheticId, profileId, parent.userId, parent.email, 20 + i],
        );
      }

      // 2) Admin signs in at 1440x900 and verifies 3-in-30-days badge + pending refunds retry
      const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const adminPage = await adminCtx.newPage();
      try {
        await signInWithIsolatedUser(adminPage, admin, "DemoAdmin!!2026", { locale: "fr" });

        await adminPage.goto("/fr/admin/avs");
        const flagBadge = adminPage.getByTestId(`practitioner-cancel-flag-${profileId}`);
        await expect(flagBadge).toBeVisible();
        await expect(flagBadge).toContainText(/Alerte : 3 annulations \/ 30j/);
        await expect.poll(() => adminPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
        await adminPage.screenshot({ path: `${shotDir}/fr-1440-admin-3-in-30-flag.png` });

        await adminPage.goto("/fr/admin/payments");
        const pendingSection = adminPage.getByTestId("admin-pending-refunds-section");
        await expect(pendingSection).toBeVisible();
        const orphanRow = adminPage.getByTestId(`pending-refund-row-${booking.id}`);
        await expect(orphanRow).toBeVisible();
        await expect(orphanRow).toContainText(/À initier \(REFUND_PENDING\)/);
        await expect.poll(() => adminPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
        await adminPage.screenshot({ path: `${shotDir}/fr-1440-admin-pending-refunds.png` });

        const retryPromise = adminPage.waitForResponse(
          (res) => res.url().includes(`/api/admin/payments/refunds/${booking.id}/retry`) && res.request().method() === "POST",
        );
        await adminPage.getByTestId(`retry-refund-${booking.id}`).click();
        expect((await retryPromise).status()).toBe(200);
        await expect(pendingSection).toContainText("Remboursement exécuté avec succès");

        const refundDb = await db.query<{ status: string }>(
          `SELECT status FROM payment_refunds WHERE order_id IN (SELECT id FROM orders WHERE item_type = 'booking' AND item_id = $1)`,
          [booking.id],
        );
        expect(refundDb.rows).toHaveLength(1);
        expect(refundDb.rows[0]?.status).toBe("succeeded");
      } finally {
        await adminCtx.close();
      }
    } finally {
      if (createdBookingIds.length > 0) {
        await db.query(
          `DELETE FROM outbox_event WHERE aggregate_type = 'booking' AND aggregate_id = ANY($1)`,
          [createdBookingIds],
        );
        await db.query(
          `DELETE FROM payment_refunds WHERE order_id IN (SELECT id FROM orders WHERE item_type = 'booking' AND item_id = ANY($1))`,
          [createdBookingIds],
        );
        await db.query(
          `DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE item_type = 'booking' AND item_id = ANY($1))`,
          [createdBookingIds],
        );
        await db.query(`DELETE FROM orders WHERE item_type = 'booking' AND item_id = ANY($1)`, [createdBookingIds]);
        await db.query(`DELETE FROM avs_booking_requests WHERE id = ANY($1)`, [createdBookingIds]);
      }
      await parent.cleanup();
      await admin.cleanup();
      await db.end();
    }
  });
});
