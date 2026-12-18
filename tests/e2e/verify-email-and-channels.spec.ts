import "dotenv/config";
import { test, expect } from "@playwright/test";
import {
  createIsolatedUser,
  isolateRateLimitFingerprint,
  signInWithIsolatedUser,
} from "./fixtures/isolated-auth";

test.describe("Phase 3 — Email Verification & Channel Security Journey", () => {
  test("FR: verify-email pending page displays modern verification card and tips", async ({ page }, testInfo) => {
    await page.goto("/fr/verify-email?email=enseignant%40anei.education");

    await expect(page.getByRole("progressbar", { name: "ÉTAPE 2 SUR 2" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Vérifiez votre boîte e-mail" })).toBeVisible();
    await expect(page.getByText("e***@anei.education", { exact: true })).toBeVisible();

    await expect(page.getByText("Vous n’avez rien reçu ?")).toBeVisible();
    await expect(page.locator("main ul li")).toHaveCount(3);
    await expect(page.locator("main ul li").first()).toContainText("Spam");

    await expect(page.getByRole("button", { name: /Renvoyer l’e-mail de confirmation/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Utiliser un autre compte/ })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.screenshot({ path: testInfo.outputPath("verify_email_pending_fr.png"), fullPage: true });
  });

  test("AR: verify-email pending page displays true RTL mirroring and Arabic typography", async ({ page }, testInfo) => {
    await page.goto("/ar/verify-email?email=professeur.arabe%40anei.education");

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("progressbar", { name: "المرحلة 2 من 2" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "تأكيد الحساب" })).toBeVisible();
    await expect(page.getByText("p***@anei.education", { exact: true })).toBeVisible();
    await expect(page.getByText("لم تستلم الرسالة بعد؟")).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.screenshot({ path: testInfo.outputPath("verify_email_pending_ar.png"), fullPage: true });
  });

  test("FR: verify-email expired token renders friendly fallback and resend form", async ({ page }, testInfo) => {
    await page.goto("/fr/verify-email?error=TOKEN_EXPIRED&email=expirer%40anei.education");

    await expect(page.getByRole("heading", { level: 1, name: "Lien de vérification expiré" })).toBeVisible();
    await expect(page.getByText("e***@anei.education", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Renvoyer l’e-mail de confirmation/ })).toBeVisible();

    await page.screenshot({ path: testInfo.outputPath("verify_email_expired_fr.png"), fullPage: true });
  });

  test("AR: verify-email invalid token renders Arabic alert and return action", async ({ page }, testInfo) => {
    await page.goto("/ar/verify-email?error=INVALID_TOKEN");

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1, name: "رابط غير صالح" })).toBeVisible();
    await expect(page.getByRole("link", { name: /العودة إلى تسجيل الدخول/ })).toBeVisible();

    await page.screenshot({ path: testInfo.outputPath("verify_email_invalid_ar.png"), fullPage: true });
  });

  test("FR & AR: verification-channel renders channel selector cards and OTP step", async ({ page }, testInfo) => {
    const teacher = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "chan-fr",
      emailDomain: "example.test",
      personaOverride: { persona: "TEACHER", status: "PENDING_REVIEW" },
    });

    try {
      await isolateRateLimitFingerprint(page);
      await signInWithIsolatedUser(page, teacher, "DemoLearner!2026", { locale: "fr", assureSession: false });
      await page.goto("/fr/verification-channel");

      const channelCard = page.locator(".auth-channel-card").first();
      await expect(channelCard).toBeVisible();
      await expect(channelCard).toHaveClass(/is-selected/);

      await page.screenshot({ path: testInfo.outputPath("verification_channel_selector_fr.png"), fullPage: true });

      const sendBtn = page.getByRole("button", { name: /Envoyer le code de vérification/ });
      await expect(sendBtn).toBeVisible();
      await sendBtn.click();

      const otpInput = page.locator("#auth-otp-input");
      await expect(otpInput).toBeVisible();
      await expect(otpInput).toHaveAttribute("autocomplete", "one-time-code");
      await expect(otpInput).toHaveAttribute("inputmode", "numeric");
      await expect(page.locator(".auth-otp-badge")).toContainText("Expire dans");
      await expect(page.locator(".auth-link-btn:has-text('Changer de canal')")).toBeVisible();

      // Verify 6 OTP boxes fit cleanly inside the OTP card at 320px and 375px viewports
      for (const width of [320, 375]) {
        await page.setViewportSize({ width, height: 812 });
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
          .toBe(true);
        const fitsCard = await page.evaluate(() => {
          const group = document.querySelector('[role="group"][aria-label*="Code de vérification"]');
          const card = group?.closest(".rounded-2xl");
          if (!group || !card) return false;
          const cardRect = card.getBoundingClientRect();
          const inputs = Array.from(group.querySelectorAll("input"));
          return (
            inputs.length === 6 &&
            inputs.every((input) => {
              const r = input.getBoundingClientRect();
              return r.left >= cardRect.left - 1 && r.right <= cardRect.right + 1 && r.width >= 26;
            })
          );
        });
        expect(fitsCard).toBe(true);
      }

      await page.screenshot({ path: testInfo.outputPath("verification_channel_otp_fr.png"), fullPage: true });

      // Pasting a 6-digit code into any OTP box fills all 6 boxes
      const thirdBox = page.locator('[role="group"] input').nth(2);
      await thirdBox.evaluate((el) => {
        const dt = new DataTransfer();
        dt.setData("text/plain", "482913");
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      });
      await expect(page.locator('[role="group"] input').nth(0)).toHaveValue("4");
      await expect(page.locator('[role="group"] input').nth(5)).toHaveValue("3");
    } finally {
      await teacher.cleanup();
    }
  });

  test("AR: verification-channel renders Arabic RTL layout, channel selection, and OTP step", async ({ page }, testInfo) => {
    const teacher = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "chan-ar",
      emailDomain: "example.test",
      personaOverride: { persona: "TEACHER", status: "PENDING_REVIEW" },
    });

    try {
      await isolateRateLimitFingerprint(page);
      await signInWithIsolatedUser(page, teacher, "DemoLearner!2026", { locale: "ar", assureSession: false });
      await page.goto("/ar/verification-channel");

      const html = page.locator("html");
      await expect(html).toHaveAttribute("dir", "rtl");
      const channelCard = page.locator(".auth-channel-card").first();
      await expect(channelCard).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      await page.screenshot({ path: testInfo.outputPath("verification_channel_selector_ar.png"), fullPage: true });

      const sendBtn = page.getByRole("button", { name: /إرسال رمز التحقق/ });
      await expect(sendBtn).toBeVisible();
      await sendBtn.click();

      const otpInput = page.locator("#auth-otp-input");
      await expect(otpInput).toBeVisible();
      await expect(page.locator("h1, h2").first()).not.toContainText("OTP");
      await expect(page.locator(".auth-otp-badge")).toContainText("ينتهي خلال");

      // Check 320px RTL viewport: zero overflow, boxes stay LTR left-to-right and fit inside card
      await page.setViewportSize({ width: 320, height: 812 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);
      const arLayout = await page.evaluate(() => {
        const group = document.querySelector('[role="group"][aria-label*="رمز"]');
        const card = group?.closest(".rounded-2xl");
        if (!group || !card) return { ok: false, reason: "missing group or card" };
        const cardRect = card.getBoundingClientRect();
        const inputs = Array.from(group.querySelectorAll("input"));
        const rects = inputs.map((el) => el.getBoundingClientRect());
        const fits = rects.every((r) => r.left >= cardRect.left - 1 && r.right <= cardRect.right + 1);
        const ltrOrder = rects.every((r, idx) => idx === 0 || rects[idx - 1].left < r.left);
        return { ok: inputs.length === 6 && fits && ltrOrder, fits, ltrOrder };
      });
      expect(arLayout.ok).toBe(true);

      await page.screenshot({ path: testInfo.outputPath("verification_channel_otp_ar.png"), fullPage: true });
    } finally {
      await teacher.cleanup();
    }
  });

  test("FR: invitation page with invalid token renders friendly fallback", async ({ page }, testInfo) => {
    await page.goto("/fr/invitation/invalid-test-token-12345678");

    const fallback = page.locator(".auth-missing-token");
    await expect(fallback).toBeVisible();
    await expect(fallback.locator("h3")).toContainText("Lien d’invitation non valide");
    await expect(page.getByRole("link", { name: "Retour à la connexion" })).toBeVisible();

    await page.screenshot({ path: testInfo.outputPath("invitation_invalid_fr.png"), fullPage: true });
  });

  test("AR: invitation page with invalid token renders Arabic RTL fallback", async ({ page }, testInfo) => {
    await page.goto("/ar/invitation/invalid-test-token-12345678");

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    const fallback = page.locator(".auth-missing-token");
    await expect(fallback).toBeVisible();
    await expect(fallback.locator("h3")).toContainText("رابط الدعوة غير صالح");
    await expect(page.getByRole("link", { name: "العودة إلى تسجيل الدخول" })).toBeVisible();

    await page.screenshot({ path: testInfo.outputPath("invitation_invalid_ar.png"), fullPage: true });
  });
});
