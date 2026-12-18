import "dotenv/config";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, test } from "@playwright/test";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  verifyIsolatedRunDatabaseOwnership,
} from "../fixtures/isolated-auth";
import {
  assertNoHorizontalOverflow,
  assertSpecialistCannotConfirmBeforePayment,
  attachRuntimeErrorTracker,
  completeFakeClicToPayBookingCheckout,
  createSpecialistBookingHoldViaUi,
  saveJourneyShot,
} from "./helpers";

test.describe("Journey 03: Parent add child -> find specialist -> book slot (Round 5 holds + 15% fee) -> pay (fake ClicToPay) -> both sides listed -> cancellation status", () => {
  test.beforeEach(({ baseURL }) => {
    const dbUrl = process.env.TEST_DATABASE_URL;
    const isLocal = (val?: string) =>
      Boolean(val && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(val).hostname));
    test.skip(
      !isLocal(baseURL) || !isLocal(dbUrl) || process.env.ANEI_E2E_ENABLE_CLICTOPAY !== "true",
      "Requires local app with ENABLE_CLICTOPAY=true, fake ClicToPay, and disposable E2E DB.",
    );
  });

  for (const scenario of [
    {
      locale: "fr" as const,
      width: 1440,
      height: 900,
      childFirst: "Yassine",
      childLast: "Mansouri",
      phone: "+21622000111",
      modality: "ONLINE" as const,
      expectedTotalTnd: 46,
      expectedTotalMillimes: 46000,
      expectedFeeText: "46 DT",
    },
    {
      locale: "ar" as const,
      width: 375,
      height: 812,
      childFirst: "أمين",
      childLast: "بن سالم",
      phone: "+21622000222",
      modality: "IN_PERSON" as const,
      expectedTotalTnd: 57.5,
      expectedTotalMillimes: 57500,
      expectedFeeText: "57,5",
    },
  ]) {
    test(`${scenario.locale.toUpperCase()} ${scenario.width}: parent adds child, books specialist slot, checks specialist cannot see/confirm before payment, pays via fake ClicToPay, verifies both dashboards & cancellation gap`, async ({
      browser,
      baseURL,
    }, testInfo) => {
      test.skip(testInfo.project.name === "mobile-chromium", "Runs explicit 1440px FR and 375px AR viewports.");
      test.setTimeout(180_000);

      const ar = scenario.locale === "ar";
      const db = new Client({ connectionString: getTestDbUrl() });
      await db.connect();

      const specialist = await createIsolatedUser({
        templateEmail: "specialist@anei.local",
        prefix: `j03-spec-${scenario.locale}`,
        name: ar ? "د. مريم العيادي" : "Dr. Meriem Ayadi",
        personaOverride: { persona: "SPECIALIST", status: "ACTIVE" },
      });
      const parent = await createIsolatedUser({
        templateEmail: "parent@anei.local",
        prefix: `j03-parent-${scenario.locale}`,
        personaOverride: { persona: "PARENT", status: "ACTIVE" },
      });

      const profileId = randomUUID();
      const profileSlug = `j03-spec-${scenario.locale}-${profileId.slice(0, 8)}`;

      try {
        await verifyIsolatedRunDatabaseOwnership(db);
        await db.query(
          `INSERT INTO avs_profiles
            (id, slug, user_id, display_name, city_fr, city_ar, specialty_fr, specialty_ar,
             availability_fr, availability_ar, directory_type, category, consultation_duration_minutes, accepted_modalities,
             in_person_price_millimes, online_visio_price_millimes, hourly_rate_millimes,
             certified, visible, verification_status, created_at, updated_at)
           VALUES ($1,$2,$3,$4,'Tunis','تونس','Orthophonie','تقويم النطق',
                   'Sur rendez-vous','بموعد','SPECIALIST','ORTHOPHONISTE',45,'BOTH',
                   50000,40000,50000,true,true,'CERTIFIED_ACTIVE',now(),now())`,
          [profileId, profileSlug, specialist.userId, specialist.name],
        );

        // Seed weekly availability rules across all weekdays so Round 5 computeFreeSlots returns real slots any day
        for (let weekday = 0; weekday <= 6; weekday += 1) {
          await db.query(
            `INSERT INTO practitioner_availability_rule
              (id, practitioner_profile_id, weekday, start_minute, end_minute, slot_minutes, modality, active, created_at, updated_at)
             VALUES
              ($1, $3, $4, 600, 720, 45, 'IN_PERSON', true, now(), now()),
              ($2, $3, $4, 1020, 1110, 45, 'ONLINE', true, now(), now())`,
            [randomUUID(), randomUUID(), profileId, weekday],
          );
        }

        const origin = new URL(baseURL!).origin;
        const parentCtx = await browser.newContext({ baseURL, viewport: { width: scenario.width, height: scenario.height } });
        const parentPage = await parentCtx.newPage();
        const specCtx = await browser.newContext({ baseURL, viewport: { width: scenario.width, height: scenario.height } });
        const specPage = await specCtx.newPage();
        const tracker = attachRuntimeErrorTracker(parentPage);
        let bookingId = "";

        try {
          await signInWithIsolatedUser(parentPage, parent, "DemoParent!!2026", { locale: scenario.locale });
          await signInWithIsolatedUser(specPage, specialist, "DemoSpec!!2026Tunisie", { locale: scenario.locale });

          // 1. Add a child on /{locale}/parent/enfants
          await parentPage.goto(`/${scenario.locale}/parent/enfants`);
          await expect(parentPage.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
          await assertNoHorizontalOverflow(parentPage, `parent-children-${scenario.locale}-${scenario.width}`);

          await parentPage.getByRole("button", { name: ar ? /إضافة طفل/ : /Ajouter (un|mon premier) enfant/ }).first().click();
          const childDialog = parentPage.getByRole("dialog");
          await expect(childDialog).toBeVisible();
          await childDialog.locator("#child-first-name").fill(scenario.childFirst);
          await childDialog.locator("#child-last-name").fill(scenario.childLast);

          const addChildPromise = parentPage.waitForResponse(
            (res) => res.url().endsWith("/api/parent/children") && res.request().method() === "POST",
          );
          await childDialog.locator('button[type="submit"]').click();
          const addChildRes = await addChildPromise;
          expect(addChildRes.status()).toBe(201);
          await expect(childDialog).toBeHidden({ timeout: 10_000 });
          await expect(parentPage.locator("main")).toContainText(scenario.childFirst);
          await saveJourneyShot(parentPage, `j03-child-added-${scenario.locale}-${scenario.width}.png`);

          const linkDb = await db.query<{ student_user_id: string; status: string }>(
            `SELECT psl.student_user_id, psl.status
             FROM parent_student_link psl
             JOIN "user" u ON u.id = psl.student_user_id
             WHERE psl.parent_user_id = $1 AND u.name ILIKE $2
             LIMIT 1`,
            [parent.userId, `%${scenario.childFirst}%`],
          );
          expect(linkDb.rows[0]?.status).toBe("ACTIVE");
          const linkedChildId = linkDb.rows[0]!.student_user_id;

          // 2. Find specialist in directory & open profile
          await parentPage.goto(`/${scenario.locale}/specialistes?category=ORTHOPHONISTE&certified=true`);
          await expect(parentPage.getByRole("heading", { name: specialist.name })).toBeVisible({ timeout: 15_000 });
          await assertNoHorizontalOverflow(parentPage, `specialists-dir-${scenario.locale}-${scenario.width}`);
          await parentPage.goto(`/${scenario.locale}/specialistes/${profileSlug}`);

          // 3. Round 5 booking widget (desktop CTA on 1440, sticky bar + 5-step sheet on 375) -> AWAITING_PAYMENT hold
          const hold = await createSpecialistBookingHoldViaUi(parentPage, {
            locale: scenario.locale,
            modality: scenario.modality,
            childName: `${scenario.childFirst} ${scenario.childLast}`,
            childNeeds: ar ? "حصة متابعة في تقويم النطق." : "Séance de suivi orthophonique en ligne.",
            parentPhone: scenario.phone,
            expectedTotalTnd: scenario.expectedTotalTnd,
            expectedFeeText: scenario.expectedFeeText,
            linkedChildId,
            pickTime: scenario.locale === "fr" ? "last" : "first",
            viewportWidth: scenario.width,
          });
          bookingId = hold.bookingId;

          // 4. Before payment: specialist sees NO confirmation request, NO notification, NO Confirm button, and API rejects with 409
          await assertSpecialistCannotConfirmBeforePayment(specPage, origin, scenario.locale, bookingId);

          // 5. Complete payment on fake ClicToPay
          await completeFakeClicToPayBookingCheckout(parentPage, scenario.locale, "pay");

          const paidRow = await db.query<{
            status: string;
            payment_status: string;
            escrow_status: string;
            amount_millimes: number;
          }>(
            `SELECT status, payment_status, escrow_status, amount_millimes
             FROM avs_booking_requests WHERE id = $1`,
            [bookingId],
          );
          expect(paidRow.rows[0]?.status).toBe("AWAITING_PRACTITIONER_CONFIRMATION");
          expect(paidRow.rows[0]?.payment_status).toBe("HELD_IN_ESCROW");
          expect(paidRow.rows[0]?.escrow_status).toBe("HELD_IN_ESCROW");
          expect(paidRow.rows[0]?.amount_millimes).toBe(scenario.expectedTotalMillimes);

          // 6a. Appointment listed on Parent's /mes-rendez-vous
          await parentPage.goto(`/${scenario.locale}/mes-rendez-vous`);
          await expect(parentPage.getByText(ar ? "مدفوع ومؤمّن" : "Payé · fonds sécurisés").first()).toBeVisible();
          await expect(parentPage.locator("main")).toContainText(scenario.childFirst);
          await assertNoHorizontalOverflow(parentPage, `parent-appointments-${scenario.locale}-${scenario.width}`);
          await saveJourneyShot(parentPage, `j03-parent-appointments-${scenario.locale}-${scenario.width}.png`);

          // Verify self-service cancel button is available with accessible >= 44px touch target
          const parentCancelBtn = parentPage
            .getByTestId(`learner-booking-${bookingId}`)
            .getByRole("button", { name: ar ? /إلغاء الموعد/ : /Annuler le rendez-vous/ });
          await expect(parentCancelBtn).toBeVisible();
          const cancelBtnBox = await parentCancelBtn.boundingBox();
          expect(cancelBtnBox).not.toBeNull();
          expect(cancelBtnBox!.height).toBeGreaterThanOrEqual(44);

          // 6b. After payment: appointment is now actionable on Specialist's consultations dashboard
          await specPage.goto(`/${scenario.locale}/specialist/consultations`);
          await expect(specPage.locator("main")).toContainText(scenario.childFirst);
          await expect(
            specPage.getByRole("button", { name: ar ? "تأكيد الموعد" : "Confirmer ce rendez-vous" }).first(),
          ).toBeVisible();
          await assertNoHorizontalOverflow(specPage, `specialist-consultations-${scenario.locale}-${scenario.width}`);
          await saveJourneyShot(specPage, `j03-specialist-consultations-${scenario.locale}-${scenario.width}.png`);

          expect(tracker.getErrors()).toEqual([]);
        } finally {
          await specCtx.close();
          await parentCtx.close();
        }
      } finally {
        await db.query(`DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE user_id = $1)`, [parent.userId]).catch(() => undefined);
        await db.query(`DELETE FROM orders WHERE user_id = $1`, [parent.userId]).catch(() => undefined);
        await db.query(`DELETE FROM avs_booking_requests WHERE avs_profile_id = $1`, [profileId]).catch(() => undefined);
        await db.query(`DELETE FROM avs_profiles WHERE id = $1`, [profileId]).catch(() => undefined);
        await db.query(`DELETE FROM parent_student_link WHERE parent_user_id = $1`, [parent.userId]).catch(() => undefined);
        await parent.cleanup();
        await specialist.cleanup();
        await db.end();
      }
    });
  }
});
