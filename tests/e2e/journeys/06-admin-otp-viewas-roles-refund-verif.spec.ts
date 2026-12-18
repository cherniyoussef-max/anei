import "dotenv/config";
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
import {
  assertNoHorizontalOverflow,
  extractOtpFromMailpit,
  saveJourneyShot,
} from "./helpers";

async function signInWithMailpitOtp(
  page: Page,
  email: string,
  password: string,
  locale: "fr" | "ar",
  expectedUrlRegex: RegExp,
) {
  await isolateRateLimitFingerprint(page);
  const ar = locale === "ar";
  await page.goto(`/${locale}/connexion`);
  await page.locator("#login-email-input").fill(email);
  await page.locator("#login-password-input").fill(password);
  await page.locator('form.auth-form button[type="submit"]').click();

  await expect(page.locator('[data-login-step="2"]')).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: ar ? /إرسال رمز التحقق/ : /Envoyer le code de vérification/ }).click();
  const otpInput = page.locator("#auth-otp-input");
  await expect(otpInput).toBeVisible({ timeout: 15_000 });
  const otpCode = await extractOtpFromMailpit(email);
  await otpInput.fill(otpCode);
  await page.waitForURL(expectedUrlRegex, { timeout: 20_000 });
}

async function completeSudoIfOpen(page: Page, password: string) {
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible", timeout: 4_000 }).catch(() => undefined);
  const visible = await dialog.isVisible().catch(() => false);
  if (!visible) return;
  const pwd = dialog.locator('input[type="password"]');
  if ((await pwd.count()) > 0) {
    await pwd.fill(password);
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog).toBeHidden({ timeout: 10_000 });
  }
}

test.describe("Journey 06: Admin OTP (Mailpit) -> View-As read-only -> Team roles (Finance) -> Refund (fake ClicToPay) -> Verification board", () => {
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
    { locale: "fr" as const, width: 1440, height: 900 },
    { locale: "ar" as const, width: 375, height: 812 },
  ]) {
    test(`${scenario.locale.toUpperCase()} ${scenario.width}: Admin OTP via Mailpit, View-As all spaces (403 read-only), Finance role scope, ClicToPay refund & Verification board`, async ({
      browser,
      baseURL,
    }, testInfo) => {
      test.skip(testInfo.project.name === "mobile-chromium", "Runs explicit 1440px FR and 375px AR viewports.");
      test.setTimeout(240_000);

      const ar = scenario.locale === "ar";
      const db = new Client({ connectionString: getTestDbUrl() });
      await db.connect();

      const superAdmin = await createIsolatedUser({
        templateEmail: "admin@anei.local",
        prefix: `j06-super-${scenario.locale}`,
        name: ar ? "مدير النظام" : "Super Admin J06",
      });
      const financeCandidate = await createIsolatedUser({
        templateEmail: "learner@anei.local",
        prefix: `j06-fin-${scenario.locale}`,
        name: ar ? "موظف المالية" : "Finance Staff J06",
      });
      const buyer = await createIsolatedUser({
        templateEmail: "learner@anei.local",
        prefix: `j06-buyer-${scenario.locale}`,
        name: ar ? "مشتري الاختبار" : "Buyer J06",
      });

      const courseId = randomUUID();
      const courseSlug = `j06-refund-course-${scenario.locale}-${courseId.slice(0, 8)}`;

      try {
        await verifyIsolatedRunDatabaseOwnership(db);

        // Allow financeCandidate to be promoted to admin staff
        await db.query(`UPDATE "user" SET is_preview_account = false WHERE id = $1`, [financeCandidate.userId]);
        await db.query(`DELETE FROM admin_staff_role WHERE user_id = $1`, [financeCandidate.userId]);

        // Seed a paid course so buyer pays via fake ClicToPay and admin refunds it
        await db.query(
          `INSERT INTO courses (
            id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
            category, level, mode, trainer_name, duration_minutes, price_millimes, published, featured, objectives, created_at, updated_at
          ) VALUES ($1,$2,'Formation Remboursement J06','دورة الاسترداد J06','Résumé','ملخص','Desc','وصف','Pédagogie','beginner','online','ANEI',60,40000,true,false,'{"fr":[],"ar":[]}'::jsonb,now(),now())`,
          [courseId, courseSlug],
        );

        // Buyer completes fake ClicToPay purchase
        const buyerCtx = await browser.newContext({ baseURL });
        const buyerPage = await buyerCtx.newPage();
        try {
          await signInWithIsolatedUser(buyerPage, buyer, "DemoLearner!2026", { locale: scenario.locale });
          await buyerPage.goto(`/${scenario.locale}/formations/${courseSlug}`);
          await buyerPage.getByRole("button", { name: ar ? "التسجيل والدفع" : "S’inscrire et payer" }).click();
          await buyerPage.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
          await buyerPage.getByTestId("fake-clictopay-pay").click();
          await buyerPage.waitForURL(new RegExp(`/${scenario.locale}/paiement/succes\\?order=`), { timeout: 20_000 });
        } finally {
          await buyerCtx.close();
        }

        // 1. Super Admin signs in via REAL Mailpit OTP
        const adminCtx = await browser.newContext({ baseURL, viewport: { width: scenario.width, height: scenario.height } });
        const adminPage = await adminCtx.newPage();
        const pageErrors: string[] = [];
        const unexpectedHttpFailures: string[] = [];
        let allowExpectedReadOnlyPatch403 = false;
        let allowExpectedSudoChallenge403 = false;
        adminPage.on("pageerror", (err) => pageErrors.push(`pageerror: ${err.message}`));
        adminPage.on("response", (res) => {
          const status = res.status();
          if (status >= 400) {
            const url = res.url();
            if (allowExpectedReadOnlyPatch403 && status === 403 && url.endsWith("/api/account/profile")) {
              return;
            }
            if (allowExpectedSudoChallenge403 && (status === 403 || status === 428) && url.includes("/api/admin/team")) {
              return;
            }
            unexpectedHttpFailures.push(`${status} ${res.request().method()} ${url}`);
          }
        });

        try {
          await signInWithMailpitOtp(
            adminPage,
            superAdmin.email,
            "DemoAdmin!!2026",
            scenario.locale,
            new RegExp(`/${scenario.locale}/admin`),
          );

          const assuranceRow = await db.query<{ method: string }>(
            `SELECT method FROM auth_session_assurance WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
            [superAdmin.userId],
          );
          expect(assuranceRow.rows[0]?.method).toBe("EMAIL");
          await assertNoHorizontalOverflow(adminPage, `admin-home-${scenario.locale}-${scenario.width}`);
          await saveJourneyShot(adminPage, `j06-admin-home-${scenario.locale}-${scenario.width}.png`);

          // 2. View as each space (read-only enforced)
          const viewAsTrigger = adminPage.getByTestId("admin-dashboard-view-as");
          await expect(viewAsTrigger).toBeVisible();
          await viewAsTrigger.click();
          await adminPage.getByTestId("view-as-option-PARENT").click();
          await adminPage.waitForURL(new RegExp(`/${scenario.locale}/parent`), { timeout: 20_000 });
          await expect(adminPage.getByTestId("view-as-banner")).toBeVisible();

          allowExpectedReadOnlyPatch403 = true;
          const roPatch = await adminPage.evaluate(async () => {
            const r = await fetch("/api/account/profile", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ firstName: "ShouldFail" }),
            });
            return { status: r.status, body: await r.json().catch(() => null) };
          });
          allowExpectedReadOnlyPatch403 = false;
          expect(roPatch.status).toBe(403);
          expect(roPatch.body?.error).toBe("PREVIEW_READ_ONLY");

          for (const space of [
            { persona: "STUDENT", path: `/${scenario.locale}/dashboard` },
            { persona: "TEACHER", path: `/${scenario.locale}/teacher` },
            { persona: "AVS", path: `/${scenario.locale}/avs/espace` },
            { persona: "SPECIALIST", path: `/${scenario.locale}/specialist` },
            { persona: "ORGANIZATION", path: `/${scenario.locale}/organization` },
          ]) {
            await adminPage.getByTestId("view-as-banner-switcher").selectOption(space.persona);
            await adminPage.waitForURL(`**${space.path}`, { timeout: 20_000 });
            await expect(adminPage.getByTestId("view-as-banner")).toBeVisible();
          }
          await saveJourneyShot(adminPage, `j06-view-as-banner-${scenario.locale}-${scenario.width}.png`);

          await adminPage.getByTestId("view-as-exit-button").click();
          await adminPage.waitForURL(new RegExp(`/${scenario.locale}/admin`), { timeout: 20_000 });

          // 3. Team roles: invite Finance-only admin
          await adminPage.goto(`/${scenario.locale}/admin/team`);
          const supportBox = adminPage.getByTestId("invite-role-SUPPORT");
          if (await supportBox.isChecked()) {
            await supportBox.uncheck();
          }
          await adminPage.getByTestId("invite-role-FINANCE").check();
          await adminPage.locator('input[type="email"]').fill(financeCandidate.email);
          allowExpectedSudoChallenge403 = true;
          await adminPage.getByTestId("invite-staff-submit").click();
          await completeSudoIfOpen(adminPage, "DemoAdmin!!2026");
          allowExpectedSudoChallenge403 = false;
          await expect(adminPage.getByTestId(`team-member-${financeCandidate.userId}`)).toBeVisible({ timeout: 15_000 });

          // Verify Finance-only admin sees only Finance nav & is blocked from Verification/Users/Courses/Team
          const finCtx = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
          const finPage = await finCtx.newPage();
          try {
            await signInWithIsolatedUser(finPage, financeCandidate, "DemoLearner!2026", {
              locale: scenario.locale,
            });
            await finPage.goto(`/${scenario.locale}/admin`);
            await expect(finPage.locator("aside nav a[href]").first()).toBeVisible({ timeout: 20_000 });
            const navHrefs = await finPage
              .locator("aside nav a[href]")
              .evaluateAll((els) => els.map((el) => el.getAttribute("href")));
            expect(navHrefs).toContain(`/${scenario.locale}/admin/payments`);
            expect(navHrefs).toContain(`/${scenario.locale}/admin/orders`);
            expect(navHrefs).not.toContain(`/${scenario.locale}/admin/verification`);
            expect(navHrefs).not.toContain(`/${scenario.locale}/admin/users`);
            expect(navHrefs).not.toContain(`/${scenario.locale}/admin/team`);
            expect(navHrefs).not.toContain(`/${scenario.locale}/admin/courses`);

            await finPage.goto(`/${scenario.locale}/admin/payments`);
            expect(finPage.url()).toContain(`/${scenario.locale}/admin/payments`);
            const blockedRes = await finPage.request.get("/api/admin/practitioner-applications");
            expect(blockedRes.status()).toBe(403);
            await saveJourneyShot(finPage, `j06-finance-scoped-${scenario.locale}.png`);
          } finally {
            await finCtx.close();
          }

          // 4. Refund payment via fake ClicToPay
          await adminPage.goto(`/${scenario.locale}/admin/payments?q=${encodeURIComponent(buyer.email)}`);
          await expect(adminPage.getByText("ClicToPay").first()).toBeVisible();
          await adminPage.getByRole("button", { name: ar ? "استرداد" : "Rembourser" }).first().click();

          const refundDialog = adminPage.getByRole("dialog");
          await expect(refundDialog).toBeVisible();
          await refundDialog.locator("textarea").fill("Annulation test J06");
          await refundDialog.locator('input[type="checkbox"]').check();

          const refundPromise = adminPage.waitForResponse(
            (res) => /\/api\/admin\/payments\/.*\/refund/.test(res.url()) && res.request().method() === "POST",
            { timeout: 15_000 },
          );
          await refundDialog.getByRole("button", { name: ar ? "تأكيد الاسترداد" : "Confirmer le remboursement" }).click();
          expect((await refundPromise).status()).toBe(200);
          await saveJourneyShot(adminPage, `j06-admin-refund-${scenario.locale}-${scenario.width}.png`);

          const refundedDb = await db.query<{ status: string; refunded_millimes: number }>(
            `SELECT p.status, p.refunded_millimes
             FROM payments p
             JOIN orders o ON o.id = p.order_id
             WHERE o.user_id = $1 AND o.item_id = $2
             LIMIT 1`,
            [buyer.userId, courseId],
          );
          expect(refundedDb.rows[0]?.status).toBe("refunded");
          expect(refundedDb.rows[0]?.refunded_millimes).toBe(40000);

          // 5. Verification board
          await adminPage.goto(`/${scenario.locale}/admin/verification`);
          await expect(adminPage.locator("h1")).toBeVisible();
          await assertNoHorizontalOverflow(adminPage, `admin-verification-${scenario.locale}-${scenario.width}`);
          await saveJourneyShot(adminPage, `j06-admin-verification-${scenario.locale}-${scenario.width}.png`);

          expect(pageErrors).toEqual([]);
          expect(unexpectedHttpFailures).toEqual([]);
        } finally {
          await adminCtx.close();
        }
      } finally {
        await db.query(`DELETE FROM payment_refunds WHERE payment_id IN (SELECT p.id FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.user_id = $1)`, [buyer.userId]).catch(() => undefined);
        await db.query(`DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE user_id = $1)`, [buyer.userId]).catch(() => undefined);
        await db.query(`DELETE FROM orders WHERE user_id = $1`, [buyer.userId]).catch(() => undefined);
        await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]).catch(() => undefined);
        await db.query(`DELETE FROM admin_staff_role WHERE user_id = $1`, [financeCandidate.userId]).catch(() => undefined);
        await superAdmin.cleanup();
        await financeCandidate.cleanup();
        await buyer.cleanup();
        await db.end();
      }
    });
  }
});
