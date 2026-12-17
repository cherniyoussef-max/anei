import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, test } from "@playwright/test";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  verifyIsolatedRunDatabaseOwnership,
} from "./fixtures/isolated-auth";

const SCREENSHOT_DIR = process.env.ANEI_CLICTOPAY_SCREENSHOTS;

async function saveShot(page: import("@playwright/test").Page, filename: string) {
  if (!SCREENSHOT_DIR) return;
  await mkdir(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(SCREENSHOT_DIR, filename), fullPage: true });
}

const RESPONSIVE_WIDTHS = [375, 768, 1024, 1280, 1440] as const;

async function assertNoHorizontalOverflow(page: import("@playwright/test").Page) {
  const original = page.viewportSize();
  for (const width of RESPONSIVE_WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(
      (w) => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        width: w,
      }),
      width,
    );
    expect(
      overflow.scrollWidth,
      `Horizontal overflow on ${page.url()} at ${width}px (scrollWidth=${overflow.scrollWidth})`,
    ).toBeLessThanOrEqual(width);
  }
  if (original) {
    await page.setViewportSize(original);
  }
}

test.describe.serial("ClicToPay end-to-end checkout, AVS booking payment, and admin refund (FR & AR)", () => {
  test.beforeEach(({ baseURL }) => {
    const dbUrl = process.env.TEST_DATABASE_URL;
    const isLocal = (val?: string) =>
      Boolean(val && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(val).hostname));
    test.skip(
      !isLocal(baseURL) || !isLocal(dbUrl) || process.env.ANEI_E2E_ENABLE_CLICTOPAY !== "true",
      "Requires local app with ENABLE_CLICTOPAY=true, fake ClicToPay server, and disposable E2E DB.",
    );
  });

  test("course purchase via fake ClicToPay (FR pay + AR pay + decline)", async ({ page }) => {
    test.setTimeout(150_000);
    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();

    const courseId = randomUUID();
    const courseSlug = `clictopay-e2e-course-${courseId}`;
    const learnerFr = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "ctp-course-fr",
    });
    const learnerAr = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "ctp-course-ar",
    });

    try {
      await verifyIsolatedRunDatabaseOwnership(db);
      await db.query(
        `INSERT INTO courses
          (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
           category, level, mode, trainer_name, duration_minutes, price_millimes, published, featured,
           objectives, created_at, updated_at)
         VALUES ($1,$2,'Formation Inclusion ClicToPay','دورة التربية الدامجة','Résumé','ملخص','Description','وصف',
                 'Pédagogie','beginner','online','ANEI',90,45000,true,false,$3::jsonb,now(),now())`,
        [courseId, courseSlug, JSON.stringify({ fr: [], ar: [] })],
      );

      // 1. FR course purchase -> fake ClicToPay -> Pay -> success
      await signInWithIsolatedUser(page, learnerFr, "DemoLearner!2026", { locale: "fr" });
      await page.goto(`/fr/formations/${courseSlug}`);
      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(page.getByRole("button", { name: /ClicToPay/i })).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await saveShot(page, "course-checkout-fr-1440.png");

      await page.getByRole("button", { name: "S’inscrire et payer" }).click();
      await page.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
      await expect(page.getByTestId("fake-clictopay-pay")).toBeVisible();
      await saveShot(page, "fake-clictopay-fr-1440.png");

      await page.getByTestId("fake-clictopay-pay").click();
      await page.waitForURL(/\/fr\/paiement\/succes\?order=/, { timeout: 20_000 });
      await expect(page.getByRole("heading", { name: "Votre accès est activé" })).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await saveShot(page, "payment-success-fr-1440.png");

      const enrollmentFr = await db.query(
        `SELECT status FROM enrollments WHERE user_id = $1 AND course_id = $2`,
        [learnerFr.userId, courseId],
      );
      expect(enrollmentFr.rows[0]?.status).toBe("active");

      // 1b. Replayed return URL for the already-paid order -> stays paid & idempotent (1 enrollment)
      const paidPaymentRow = await db.query(
        `SELECT o.id AS order_id, p.external_payment_id
         FROM orders o JOIN payments p ON p.order_id = o.id
         WHERE o.user_id = $1 AND o.status = 'paid' LIMIT 1`,
        [learnerFr.userId],
      );
      const paidOrderId = paidPaymentRow.rows[0].order_id as string;
      const paidExtId = paidPaymentRow.rows[0].external_payment_id as string;

      const replayResp = await page.request.get(
        `/api/payments/clictopay/return?order=${encodeURIComponent(paidOrderId)}&orderId=${encodeURIComponent(paidExtId)}&locale=fr`,
        { maxRedirects: 0 },
      );
      expect(replayResp.status()).toBe(303);
      expect(replayResp.headers()["location"]).toContain(`/fr/paiement/succes?order=${paidOrderId}`);
      const enrollmentCountReplay = await db.query(
        `SELECT count(*) FROM enrollments WHERE user_id = $1 AND course_id = $2`,
        [learnerFr.userId, courseId],
      );
      expect(Number(enrollmentCountReplay.rows[0].count)).toBe(1);

      // 1c. Tampered return URL: swapping another user's pending order id with a paid orderId -> zero state change
      const tamperedOrderId = randomUUID();
      await db.query(
        `INSERT INTO orders (id, user_id, item_type, item_id, item_label, amount_millimes, status, provider, idempotency_key, created_at, updated_at)
         VALUES ($1,$2,'course',$3,'Tamper Course',45000,'pending','clictopay',$4,now(),now())`,
        [tamperedOrderId, learnerAr.userId, courseId, randomUUID()],
      );
      await db.query(
        `INSERT INTO payments (id, order_id, provider, external_payment_id, status, amount_millimes, created_at, updated_at)
         VALUES ($1,$2,'clictopay',$3,'pending',45000,now(),now())`,
        [randomUUID(), tamperedOrderId, `unpaid-ext-${tamperedOrderId}`],
      );
      const tamperResp = await page.request.get(
        `/api/payments/clictopay/return?order=${encodeURIComponent(tamperedOrderId)}&orderId=${encodeURIComponent(paidExtId)}&locale=fr`,
        { maxRedirects: 0 },
      );
      expect(tamperResp.status()).toBe(303);
      expect(tamperResp.headers()["location"]).toContain("/fr/paiement/echec");
      const tamperedRow = await db.query(`SELECT status FROM orders WHERE id = $1`, [tamperedOrderId]);
      expect(tamperedRow.rows[0]?.status).toBe("pending");
      const tamperedEnrolled = await db.query(
        `SELECT count(*) FROM enrollments WHERE user_id = $1 AND course_id = $2`,
        [learnerAr.userId, courseId],
      );
      expect(Number(tamperedEnrolled.rows[0].count)).toBe(0);

      // 2. AR course purchase (mobile 375px) -> fake ClicToPay -> Decline -> echec, then retry -> Pay -> success
      const contextAr = await page.context().browser()!.newContext({ baseURL: new URL(page.url()).origin });
      const pageAr = await contextAr.newPage();
      try {
        await signInWithIsolatedUser(pageAr, learnerAr, "DemoLearner!2026", { locale: "ar" });
        await pageAr.setViewportSize({ width: 375, height: 812 });
        await pageAr.goto(`/ar/formations/${courseSlug}`);
        await expect(pageAr.getByRole("button", { name: /ClicToPay/i })).toBeVisible();
        await assertNoHorizontalOverflow(pageAr);
        await saveShot(pageAr, "course-checkout-ar-375.png");

        // First attempt: Decline
        await pageAr.getByRole("button", { name: "التسجيل والدفع" }).click();
        await pageAr.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
        await pageAr.getByTestId("fake-clictopay-decline").click();
        await pageAr.waitForURL(/\/ar\/paiement\/echec\?order=/, { timeout: 20_000 });
        await expect(pageAr.locator("h1")).toBeVisible();
        await assertNoHorizontalOverflow(pageAr);
        await saveShot(pageAr, "payment-failure-ar-375.png");

        const notEnrolled = await db.query(
          `SELECT count(*) FROM enrollments WHERE user_id = $1 AND course_id = $2`,
          [learnerAr.userId, courseId],
        );
        expect(Number(notEnrolled.rows[0].count)).toBe(0);

        // Second attempt: Pay
        await pageAr.goto(`/ar/formations/${courseSlug}`);
        await pageAr.getByRole("button", { name: "التسجيل والدفع" }).click();
        await pageAr.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
        await saveShot(pageAr, "fake-clictopay-ar-375.png");
        await pageAr.getByTestId("fake-clictopay-pay").click();
        await pageAr.waitForURL(/\/ar\/paiement\/succes\?order=/, { timeout: 20_000 });
        await expect(pageAr.getByRole("heading", { name: "تم تفعيل وصولك" })).toBeVisible();
        await assertNoHorizontalOverflow(pageAr);
        await saveShot(pageAr, "payment-success-ar-375.png");
      } finally {
        await contextAr.close();
      }
    } finally {
      await db.query(
        `DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE user_id = ANY($1))`,
        [[learnerFr.userId, learnerAr.userId]],
      );
      await db.query(`DELETE FROM orders WHERE user_id = ANY($1)`, [[learnerFr.userId, learnerAr.userId]]);
      await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]);
      await learnerFr.cleanup();
      await learnerAr.cleanup();
      await db.end();
    }
  });

  test("AVS/specialist online booking payment through fake ClicToPay (FR & AR) + admin refund & Flouci (ancien)", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();

    const practitioner = await createIsolatedUser({
      templateEmail: "specialist@anei.local",
      prefix: "ctp-spec",
      personaOverride: { persona: "SPECIALIST", status: "ACTIVE" },
    });
    const parentFr = await createIsolatedUser({
      templateEmail: "parent@anei.local",
      prefix: "ctp-parent-fr",
    });
    const parentAr = await createIsolatedUser({
      templateEmail: "parent@anei.local",
      prefix: "ctp-parent-ar",
    });
    const admin = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: "ctp-admin",
    });

    const profileId = randomUUID();
    const profileSlug = `ctp-spec-${profileId}`;
    const legacyOrderId = randomUUID();
    const legacyPaymentId = randomUUID();

    try {
      await verifyIsolatedRunDatabaseOwnership(db);
      await db.query(
        `INSERT INTO avs_profiles
          (id, slug, user_id, display_name, city_fr, city_ar, specialty_fr, specialty_ar,
           availability_fr, availability_ar, directory_type, category,
           in_person_price_millimes, online_visio_price_millimes, certified, verification_status, created_at, updated_at)
         VALUES ($1,$2,$3,'Dr. ClicToPay Test','Tunis','تونس','Orthophonie','تقويم النطق',
                 'Sur rendez-vous','بموعد','SPECIALIST','ORTHOPHONISTE',40000,36000,true,'CERTIFIED_ACTIVE',now(),now())`,
        [profileId, profileSlug, practitioner.userId],
      );

      // Seed one historical Flouci payment row to verify "Flouci (ancien)" rendering in Admin Payments.
      await db.query(
        `INSERT INTO orders (id, user_id, item_type, item_id, item_label, amount_millimes, status, provider, idempotency_key, created_at, updated_at)
         VALUES ($1,$2,'resource',$3,'Ressource historique Flouci',15000,'paid','flouci',$4,now(),now())`,
        [legacyOrderId, parentFr.userId, randomUUID(), randomUUID()],
      );
      await db.query(
        `INSERT INTO payments (id, order_id, provider, external_payment_id, status, amount_millimes, created_at, updated_at)
         VALUES ($1,$2,'flouci',$3,'paid',15000,now(),now())`,
        [legacyPaymentId, legacyOrderId, `flouci-legacy-${legacyPaymentId}`],
      );

      // 1. Parent FR books online consultation -> Step 4 "Payer via ClicToPay" -> Pay -> HELD_IN_ESCROW
      const ctxFr = await browser.newContext({ baseURL });
      const pageFr = await ctxFr.newPage();
      let frBookingId = "";
      try {
        await pageFr.setViewportSize({ width: 1440, height: 900 });
        await signInWithIsolatedUser(pageFr, parentFr, "DemoParent!!2026", { locale: "fr" });
        await pageFr.goto(`/fr/specialistes/${profileSlug}`);
        const widget = pageFr.locator(".specialist-booking-widget");
        await widget.getByRole("button", { name: /En ligne \(Visioconférence\)/ }).click();
        await widget.locator(".anei-avs-time-options button").first().click();
        await widget.getByRole("button", { name: /Prendre ce rendez-vous/ }).click();

        const dialog = pageFr.getByRole("dialog");
        await expect(dialog.getByTestId("booking-step-child")).toBeVisible();
        await dialog.locator("#avs-booking-child-name").fill("Yassine");
        await dialog.locator("#avs-booking-child-needs").fill("Séance de suivi orthophonique en ligne.");
        await dialog.getByTestId("booking-next-btn").click();
        await expect(dialog.getByTestId("booking-step-pay")).toBeVisible();
        await dialog.locator("#avs-booking-parent-phone").fill("+21622000111");

        const bookingRespPromise = pageFr.waitForResponse(
          (res) => res.url().endsWith("/api/avs/bookings") && res.request().method() === "POST",
        );
        await dialog.getByTestId("booking-pay-submit").click();
        const bookingResp = await bookingRespPromise;
        expect(bookingResp.status()).toBe(201);
        frBookingId = (await bookingResp.json()).booking.id;

        await pageFr.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
        await pageFr.getByTestId("fake-clictopay-pay").click();
        await pageFr.waitForURL(/\/fr\/paiement\/succes\?order=/, { timeout: 20_000 });
        await expect(pageFr.getByRole("heading", { name: "Paiement du rendez-vous confirmé" })).toBeVisible();

        await pageFr.goto("/fr/mes-rendez-vous");
        await expect(pageFr.getByText("Payé · fonds sécurisés").first()).toBeVisible();
        await assertNoHorizontalOverflow(pageFr);
        await saveShot(pageFr, "booking-paid-fr-1440.png");
      } finally {
        await ctxFr.close();
      }

      const frRow = await db.query(
        `SELECT payment_status, escrow_status FROM avs_booking_requests WHERE id = $1`,
        [frBookingId],
      );
      expect(frRow.rows[0]?.payment_status).toBe("HELD_IN_ESCROW");
      expect(frRow.rows[0]?.escrow_status).toBe("HELD_IN_ESCROW");

      // 2. Parent AR books online consultation via mobile sheet -> decline -> retry from /ar/mes-rendez-vous -> HELD_IN_ESCROW
      const ctxAr = await browser.newContext({ baseURL });
      const pageAr = await ctxAr.newPage();
      let arBookingId = "";
      try {
        await pageAr.setViewportSize({ width: 375, height: 812 });
        await signInWithIsolatedUser(pageAr, parentAr, "DemoParent!!2026", { locale: "ar" });
        await pageAr.goto(`/ar/specialistes/${profileSlug}`);
        await pageAr.getByTestId("booking-sticky-bar").getByRole("button").click();

        const dialog = pageAr.getByRole("dialog");
        await expect(dialog.getByTestId("booking-step-format")).toBeVisible();
        await dialog.getByRole("button", { name: /عن بعد/ }).click();
        await dialog.getByTestId("booking-next-btn").click();
        await expect(dialog.getByTestId("booking-step-day")).toBeVisible();
        await dialog.getByTestId("booking-next-btn").click();
        await expect(dialog.getByTestId("booking-step-time")).toBeVisible();
        await dialog.getByTestId("booking-step-time").getByRole("button").last().click();
        await dialog.getByTestId("booking-next-btn").click();

        await expect(dialog.getByTestId("booking-step-child")).toBeVisible();
        await dialog.locator("#avs-booking-child-name").fill("أمين");
        await dialog.locator("#avs-booking-child-needs").fill("متابعة تقويم النطق عن بعد.");
        await dialog.getByTestId("booking-next-btn").click();
        await expect(dialog.getByTestId("booking-step-pay")).toBeVisible();
        await dialog.locator("#avs-booking-parent-phone").fill("+21622000222");

        const bookingRespPromise = pageAr.waitForResponse(
          (res) => res.url().endsWith("/api/avs/bookings") && res.request().method() === "POST",
        );
        await dialog.getByTestId("booking-pay-submit").click();
        const bookingResp = await bookingRespPromise;
        expect(bookingResp.status()).toBe(201);
        arBookingId = (await bookingResp.json()).booking.id;

        await pageAr.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
        await pageAr.getByTestId("fake-clictopay-decline").click();
        await pageAr.waitForURL(/\/ar\/paiement\/echec\?order=/, { timeout: 20_000 });

        await pageAr.goto("/ar/mes-rendez-vous");
        const payFromList = pageAr.getByRole("button", { name: /الدفع عبر ClicToPay/ }).first();
        await expect(payFromList).toBeVisible();
        await payFromList.click();
        await pageAr.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
        await pageAr.getByTestId("fake-clictopay-pay").click();
        await pageAr.waitForURL(/\/ar\/paiement\/succes\?order=/, { timeout: 20_000 });
        await expect(pageAr.getByRole("heading", { name: "تم تأكيد دفع الموعد" })).toBeVisible();

        await pageAr.goto("/ar/mes-rendez-vous");
        await expect(pageAr.getByText("مدفوع ومؤمّن").first()).toBeVisible();
        await assertNoHorizontalOverflow(pageAr);
        await saveShot(pageAr, "booking-paid-ar-375.png");
      } finally {
        await ctxAr.close();
      }

      const arRow = await db.query(
        `SELECT payment_status, escrow_status FROM avs_booking_requests WHERE id = $1`,
        [arBookingId],
      );
      expect(arRow.rows[0]?.payment_status).toBe("HELD_IN_ESCROW");

      // 3. Admin Payments page (FR 1440 & AR 375) + Flouci (ancien) + Refund via confirmation dialog
      const ctxAdmin = await browser.newContext({ baseURL });
      const pageAdmin = await ctxAdmin.newPage();
      try {
        await pageAdmin.setViewportSize({ width: 1440, height: 900 });
        await signInWithIsolatedUser(pageAdmin, admin, "DemoAdmin!!2026", { locale: "fr" });
        await pageAdmin.goto(`/fr/admin/payments?q=${encodeURIComponent(parentFr.email)}`);
        await expect(pageAdmin.getByText("Flouci (ancien)")).toBeVisible();
        await expect(pageAdmin.getByText("ClicToPay").first()).toBeVisible();
        await assertNoHorizontalOverflow(pageAdmin);
        await saveShot(pageAdmin, "admin-payments-fr-1440.png");

        // Trigger Refund dialog on the ClicToPay row
        await pageAdmin.getByRole("button", { name: "Rembourser" }).first().click();
        const refundDialog = pageAdmin.getByRole("dialog");
        await expect(refundDialog.getByRole("heading", { name: "Confirmer le remboursement" })).toBeVisible();
        await refundDialog.locator("textarea").fill("Annulation parent > 24h");
        await refundDialog.locator('input[type="checkbox"]').check();
        await saveShot(pageAdmin, "admin-refund-dialog-fr-1440.png");

        const refundResponse = pageAdmin.waitForResponse(
          (res) => /\/api\/admin\/payments\/.*\/refund/.test(res.url()) && res.request().method() === "POST",
        );
        await refundDialog.getByRole("button", { name: "Confirmer le remboursement" }).click();
        expect((await refundResponse).status()).toBe(200);
        await expect(pageAdmin.locator("table .admin-status", { hasText: "Remboursé" }).first()).toBeVisible();

        // Check AR mobile view on admin payments
        await pageAdmin.setViewportSize({ width: 375, height: 812 });
        await pageAdmin.goto(`/ar/admin/payments?q=${encodeURIComponent(parentAr.email)}`);
        await expect(pageAdmin.getByText("ClicToPay").first()).toBeVisible();
        await assertNoHorizontalOverflow(pageAdmin);
        await saveShot(pageAdmin, "admin-payments-ar-375.png");
      } finally {
        await ctxAdmin.close();
      }
    } finally {
      const userIds = [practitioner.userId, parentFr.userId, parentAr.userId, admin.userId];
      await db.query(
        `DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE user_id = ANY($1))`,
        [userIds],
      );
      await db.query(`DELETE FROM orders WHERE user_id = ANY($1)`, [userIds]);
      await db.query(`DELETE FROM avs_booking_requests WHERE avs_profile_id = $1`, [profileId]);
      await db.query(`DELETE FROM avs_profiles WHERE id = $1`, [profileId]);
      await practitioner.cleanup();
      await parentFr.cleanup();
      await parentAr.cleanup();
      await admin.cleanup();
      await db.end();
    }
  });
});
