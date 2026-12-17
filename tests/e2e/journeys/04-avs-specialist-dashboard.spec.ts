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

test.describe("Journey 04: AVS and Specialist edit profile & availability -> receive booking -> confirm on dashboard", () => {
  for (const scenario of [
    { locale: "fr" as const, width: 1440, height: 900 },
    { locale: "ar" as const, width: 375, height: 812 },
  ]) {
    test(`${scenario.locale.toUpperCase()} ${scenario.width}: AVS and Specialist edit profile & availability, receive bookings, and confirm on dashboards`, async ({
      browser,
      baseURL,
    }, testInfo) => {
      test.skip(testInfo.project.name === "mobile-chromium", "Runs explicit 1440px FR and 375px AR viewports.");
      test.setTimeout(240_000);
      test.skip(!process.env.TEST_DATABASE_URL || !baseURL, "Requires TEST_DATABASE_URL and PLAYWRIGHT_BASE_URL.");

      const ar = scenario.locale === "ar";
      const db = new Client({ connectionString: getTestDbUrl() });
      await db.connect();

      const practitioner = await createIsolatedUser({
        templateEmail: "specialist@anei.local",
        prefix: `j04-prac-${scenario.locale}`,
        name: ar ? "د. آمنة السالمي" : "Dr. Amira Ben Salah",
        personaOverride: { persona: "SPECIALIST", status: "ACTIVE" },
      });
      const parent = await createIsolatedUser({
        templateEmail: "parent@anei.local",
        prefix: `j04-parent-${scenario.locale}`,
        personaOverride: { persona: "PARENT", status: "ACTIVE" },
      });

      const specProfileId = randomUUID();
      const avsProfileId = randomUUID();
      const specSlug = `j04-spec-${scenario.locale}-${specProfileId.slice(0, 8)}`;
      const avsSlug = `j04-avs-${scenario.locale}-${avsProfileId.slice(0, 8)}`;

      // Deterministic Tunis dates (tomorrow holiday, day after tomorrow 14:00 slot)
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
        await verifyIsolatedRunDatabaseOwnership(db);

        // Give practitioner both SPECIALIST and AVS active personas
        await db.query(
          `INSERT INTO persona_membership (id, user_id, persona, status, is_primary, created_at, updated_at)
           VALUES (gen_random_uuid()::text, $1, 'AVS', 'ACTIVE', false, now(), now())
           ON CONFLICT (user_id, persona) DO UPDATE SET status = 'ACTIVE'`,
          [practitioner.userId],
        );

        await db.query(
          `INSERT INTO avs_profiles (
             id, user_id, display_name, slug, directory_type, category, city_fr, city_ar,
             governorate_fr, governorate_ar, specialty_fr, specialty_ar, availability_fr, availability_ar,
             bio_fr, bio_ar, hourly_rate_millimes, in_person_price_millimes, online_visio_price_millimes,
             experience_years, phone, email,
             certified, visible, verification_status, consultation_duration_minutes, accepted_modalities, created_at, updated_at
           ) VALUES
             ($1, $2, $3, $4, 'SPECIALIST', 'ORTHOPHONISTE', 'Tunis', 'تونس',
              'Tunis', 'تونس', 'Orthophonie', 'تقويم النطق', 'Sur rendez-vous', 'بموعد مسبق',
              'Pratique orthophonique inclusive.', 'تقويم النطق والمرافقة التربوية.', 50000, 50000, 40000, 4, '+21698123456', $8,
              true, true, 'CERTIFIED_ACTIVE', 45, 'BOTH', now(), now()),
             ($5, $2, $6, $7, 'AVS', 'AVS', 'Tunis', 'تونس',
              'Tunis', 'تونس', 'Accompagnement scolaire', 'مرافقة مدرسية', 'Disponible', 'متاح',
              'Accompagnement scolaire inclusif en milieu ordinaire.', 'مرافقة مدرسية دامجة للتلامذ في الأقسام العادية.', 35000, 35000, 35000, 3, '+21698123456', $8,
              true, true, 'CERTIFIED_ACTIVE', 60, 'BOTH', now(), now())`,
          [
            specProfileId,
            practitioner.userId,
            practitioner.name,
            specSlug,
            avsProfileId,
            ar ? "سلمى المرافقة" : "Amira AVS",
            avsSlug,
            practitioner.email,
          ],
        );

        const pracCtx = await browser.newContext({ baseURL, viewport: { width: scenario.width, height: scenario.height } });
        const pracPage = await pracCtx.newPage();
        const tracker = attachRuntimeErrorTracker(pracPage);

        try {
          await signInWithIsolatedUser(pracPage, practitioner, "DemoSpec!!2026Tunisie", { locale: scenario.locale });

          // 1. Specialist edits profile on /{locale}/specialist/consultations -> Profil & Tarifs tab
          await pracPage.goto(`/${scenario.locale}/specialist/consultations`);
          await expect(pracPage.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
          await pracPage.getByRole("tab", { name: ar ? "بيانات الملف والأسعار" : "Profil & Tarifs" }).click();
          const bioInput = pracPage.locator("textarea").first();
          await bioInput.fill(ar ? "خبرة متخصصة في المرافقة وتقويم النطق." : "Pratique orthophonique inclusive certifiée.");
          const specProfPromise = pracPage.waitForResponse(
            (res) => res.url().endsWith("/api/practitioner/profile") && res.request().method() === "PATCH",
            { timeout: 15_000 },
          );
          await pracPage.getByRole("button", { name: ar ? "حفظ التغييرات" : "Enregistrer les modifications" }).click();
          expect((await specProfPromise).status()).toBe(200);
          await expect(
            pracPage.getByText(ar ? "تم حفظ التعديلات بنجاح." : "Profil et tarifs mis à jour avec succès."),
          ).toBeVisible();
          await saveJourneyShot(pracPage, `j04-spec-profile-${scenario.locale}-${scenario.width}.png`);

          // 2. Specialist edits availability on /{locale}/specialist/disponibilites
          await pracPage.goto(`/${scenario.locale}/specialist/disponibilites`);
          await expect(
            pracPage.getByRole("heading", { name: ar ? "إدارة التوافر والمواعيد" : "Gestion des disponibilités" }),
          ).toBeVisible();
          const removeButtons = pracPage.locator(
            `[data-weekday] button[aria-label^="${ar ? "حذف فترة" : "Supprimer la plage"}"]`,
          );
          while ((await removeButtons.count()) > 0) {
            await removeButtons.first().click();
          }
          await pracPage.locator("#rule-weekday").selectOption(String(tomorrowWeekday));
          await pracPage.locator("#rule-modality").selectOption("IN_PERSON");
          await pracPage.locator("#rule-start").fill("10:30");
          await pracPage.locator("#rule-end").fill("12:00");
          await pracPage.getByRole("button", { name: ar ? "إضافة الفترة" : "Ajouter", exact: true }).click();

          await pracPage.locator("#rule-weekday").selectOption(String(dayAfterWeekday));
          await pracPage.locator("#rule-modality").selectOption("ONLINE");
          await pracPage.locator("#rule-start").fill("14:00");
          await pracPage.locator("#rule-end").fill("15:30");
          await pracPage.getByRole("button", { name: ar ? "إضافة الفترة" : "Ajouter", exact: true }).click();

          await pracPage.locator("#rule-weekday").selectOption(String(dayAfterWeekday));
          await pracPage.locator("#rule-modality").selectOption("IN_PERSON");
          await pracPage.locator("#rule-start").fill("16:00");
          await pracPage.locator("#rule-end").fill("17:30");
          await pracPage.getByRole("button", { name: ar ? "إضافة الفترة" : "Ajouter", exact: true }).click();

          const availPut = pracPage.waitForResponse(
            (res) => res.url().includes("/api/practitioner/availability") && res.request().method() === "PUT",
            { timeout: 15_000 },
          );
          await pracPage.getByRole("button", { name: ar ? "حفظ التوافر" : "Enregistrer les disponibilités" }).click();
          expect((await availPut).status()).toBe(200);

          await pracPage.locator("#exc-reason").selectOption("HOLIDAY");
          await pracPage.locator("#exc-start-date").fill(tomorrowIso);
          await pracPage.locator("#exc-end-date").fill(tomorrowIso);
          await pracPage.locator("#exc-label").fill("Congé J04");
          const excPost = pracPage.waitForResponse(
            (res) => res.url().includes("/api/practitioner/availability/exceptions") && res.request().method() === "POST",
            { timeout: 15_000 },
          );
          await pracPage.getByRole("button", { name: ar ? "إضافة الاستثناء" : "Ajouter l’exception" }).click();
          expect((await excPost).status()).toBe(201);
          await assertNoHorizontalOverflow(pracPage, `spec-availability-${scenario.locale}-${scenario.width}`);
          await saveJourneyShot(pracPage, `j04-spec-availability-${scenario.locale}-${scenario.width}.png`);

          // Verify DB rules & next available slot on public profile
          const ruleCount = await db.query<{ cnt: string }>(
            `SELECT count(*)::text AS cnt FROM practitioner_availability_rule WHERE practitioner_profile_id = $1`,
            [specProfileId],
          );
          expect(Number(ruleCount.rows[0]?.cnt ?? "0")).toBe(3);

          await pracPage.goto(`/${scenario.locale}/specialistes/${specSlug}`);
          await expect(pracPage.getByTestId("next-available-slot")).toContainText("14:00");

          // 3. AVS edits profile on /{locale}/avs/espace -> Mon profil annuaire tab & availability on /{locale}/avs/espace/disponibilites
          await pracPage.goto(`/${scenario.locale}/avs/espace`);
          await pracPage.getByRole("tab", { name: ar ? "ملفي في الدليل العام" : "Mon profil annuaire" }).click();
          const avsProfPromise = pracPage.waitForResponse(
            (res) => res.url().endsWith("/api/avs/profile") && res.request().method() === "PATCH",
            { timeout: 15_000 },
          );
          await pracPage.getByRole("button", { name: ar ? "حفظ وتحديث الملف العام" : "Enregistrer et publier" }).click();
          expect((await avsProfPromise).status()).toBe(200);
          await assertNoHorizontalOverflow(pracPage, `avs-profile-${scenario.locale}-${scenario.width}`);
          await saveJourneyShot(pracPage, `j04-avs-profile-${scenario.locale}-${scenario.width}.png`);

          await pracPage.goto(`/${scenario.locale}/avs/espace/disponibilites`);
          await expect(
            pracPage.getByRole("heading", { name: ar ? "إدارة التوافر والمواعيد" : "Gestion des disponibilités" }),
          ).toBeVisible();
          const avsRemoveBtns = pracPage.locator(
            `[data-weekday] button[aria-label^="${ar ? "حذف فترة" : "Supprimer la plage"}"]`,
          );
          while ((await avsRemoveBtns.count()) > 0) {
            await avsRemoveBtns.first().click();
          }
          await pracPage.locator("#rule-weekday").selectOption(String(dayAfterWeekday));
          await pracPage.locator("#rule-modality").selectOption("IN_PERSON");
          await pracPage.locator("#rule-start").fill("09:00");
          await pracPage.locator("#rule-end").fill("12:00");
          await pracPage.getByRole("button", { name: ar ? "إضافة الفترة" : "Ajouter", exact: true }).click();
          const avsAvailPut = pracPage.waitForResponse(
            (res) => res.url().includes("/api/practitioner/availability") && res.request().method() === "PUT",
            { timeout: 15_000 },
          );
          await pracPage.getByRole("button", { name: ar ? "حفظ التوافر" : "Enregistrer les disponibilités" }).click();
          expect((await avsAvailPut).status()).toBe(200);
          await assertNoHorizontalOverflow(pracPage, `avs-availability-${scenario.locale}-${scenario.width}`);

          // 4. Parent completes Round 5 UI booking + ClicToPay payment for Specialist and on-site booking for AVS
          const parentCtx = await browser.newContext({
            baseURL,
            viewport: { width: scenario.width, height: scenario.height },
          });
          const parentPage = await parentCtx.newPage();
          let specBookingId = "";
          let avsBookingId = "";
          try {
            await signInWithIsolatedUser(parentPage, parent, "DemoParent!!2026", { locale: scenario.locale });
            const origin = new URL(baseURL!).origin;

            await parentPage.goto(`/${scenario.locale}/specialistes/${specSlug}`);
            const hold = await createSpecialistBookingHoldViaUi(parentPage, {
              locale: scenario.locale,
              modality: ar ? "ONLINE" : "IN_PERSON",
              childName: ar ? "سليم التلميذ" : "Selim Elève",
              childNeeds: "Consultation orthophonie en cabinet.",
              parentPhone: "+21622111333",
              expectedTotalTnd: ar ? 46 : 57.5,
              expectedFeeText: ar ? "46" : "57,5",
              viewportWidth: scenario.width,
            });
            specBookingId = hold.bookingId;

            await assertSpecialistCannotConfirmBeforePayment(pracPage, origin, scenario.locale, specBookingId);
            await completeFakeClicToPayBookingCheckout(parentPage, scenario.locale, "pay");

            const avsRes = await parentPage.request.post("/api/avs/bookings", {
              headers: { origin },
              data: {
                avsProfileId: avsProfileId,
                parentName: parent.name,
                parentPhone: "+21622111333",
                parentEmail: parent.email,
                childName: ar ? "نور التلميذة" : "Nour Elève",
                needDescription: "Accompagnement scolaire en classe.",
                requestedDate: dayAfterIso,
                requestedTimeSlot: "09:00 - 1h",
                meetingType: "IN_PERSON",
                paymentMethod: "PAY_ON_SITE",
              },
            });
            expect(avsRes.status()).toBe(201);
            avsBookingId = ((await avsRes.json()) as { booking: { id: string } }).booking.id;
          } finally {
            await parentCtx.close();
          }

          // 5. Specialist sees paid booking on dashboard & confirms it
          await pracPage.goto(`/${scenario.locale}/specialist/consultations`);
          await expect(pracPage.locator("main")).toContainText(ar ? "سليم التلميذ" : "Selim Elève");
          const specConfirmPromise = pracPage.waitForResponse(
            (res) => res.url().includes(`/api/practitioner/bookings/${specBookingId}`) && res.request().method() === "PATCH",
            { timeout: 15_000 },
          );
          await pracPage.getByRole("button", { name: ar ? "تأكيد الموعد" : "Confirmer ce rendez-vous" }).first().click();
          expect((await specConfirmPromise).status()).toBe(200);
          await saveJourneyShot(pracPage, `j04-spec-booking-confirmed-${scenario.locale}-${scenario.width}.png`);

          // 6. AVS sees booking on dashboard & confirms it
          await pracPage.goto(`/${scenario.locale}/avs/espace`);
          const bookingMgr = pracPage.locator("#avs-booking-manager");
          await bookingMgr.scrollIntoViewIfNeeded();
          await expect(pracPage.locator("main")).toContainText(ar ? "نور التلميذة" : "Nour Elève");
          await saveJourneyShot(pracPage, `j04-avs-booking-card-${scenario.locale}-${scenario.width}.png`);
          const avsConfirmBtn = pracPage.getByRole("button", { name: ar ? "تأكيد الموعد" : "Confirmer le RDV" }).first();
          await expect(
            avsConfirmBtn,
            "Bug in AvsDashboardManager.tsx: only checks status==='PENDING', hiding Confirm/Decline buttons for new 'AWAITING_PRACTITIONER_CONFIRMATION' bookings",
          ).toBeVisible({ timeout: 5_000 });
          const avsConfirmPromise = pracPage.waitForResponse(
            (res) => res.url().includes(`/api/avs/bookings/${avsBookingId}`) && res.request().method() === "PATCH",
            { timeout: 15_000 },
          );
          await avsConfirmBtn.click();
          expect((await avsConfirmPromise).status()).toBe(200);
          await saveJourneyShot(pracPage, `j04-avs-booking-confirmed-${scenario.locale}-${scenario.width}.png`);

          const confirmedRows = await db.query<{ id: string; status: string }>(
            `SELECT id, status FROM avs_booking_requests WHERE id = ANY($1::text[])`,
            [[specBookingId, avsBookingId]],
          );
          expect(confirmedRows.rows.every((r) => r.status === "CONFIRMED")).toBe(true);
          expect(tracker.getErrors()).toEqual([]);
        } finally {
          await pracCtx.close();
        }
      } finally {
        await db.query(`DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE user_id = $1)`, [parent.userId]).catch(() => undefined);
        await db.query(`DELETE FROM orders WHERE user_id = $1`, [parent.userId]).catch(() => undefined);
        await db.query(`DELETE FROM avs_booking_requests WHERE avs_profile_id = ANY($1::text[])`, [[specProfileId, avsProfileId]]).catch(() => undefined);
        await db.query(`DELETE FROM avs_profiles WHERE id = ANY($1::text[])`, [[specProfileId, avsProfileId]]).catch(() => undefined);
        await parent.cleanup();
        await practitioner.cleanup();
        await db.end();
      }
    });
  }
});
