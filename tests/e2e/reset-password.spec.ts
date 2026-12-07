import "dotenv/config";
import { test, expect } from "@playwright/test";
import { Client } from "pg";
import {
  createIsolatedPasswordResetToken,
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
} from "./fixtures/isolated-auth";

test.describe.serial("Password Reset Flow - Phase 2", () => {
  test("FR: Missing token shows friendly recovery fallback state", async ({ page }, testInfo) => {
    await page.goto("/fr/reset-password");

    await expect(page.getByRole("heading", { level: 1, name: "Lien invalide ou expiré" })).toBeVisible();
    const requestBtn = page.getByRole("link", { name: /Demander un nouveau lien de réinitialisation/ });
    await expect(requestBtn).toBeVisible();
    await expect(requestBtn).toHaveAttribute("href", "/fr/mot-de-passe-oublie");
    await expect(page.getByRole("link", { name: "Retour à la connexion" })).toHaveAttribute("href", "/fr/connexion");

    await page.screenshot({ path: testInfo.outputPath("reset_password_missing_token_fr.png"), fullPage: true });
  });

  test("AR: Missing token shows Arabic RTL fallback state", async ({ page }, testInfo) => {
    await page.goto("/ar/reset-password");

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1, name: "رابط غير صالح أو منتهي الصلاحية" })).toBeVisible();
    const requestBtn = page.getByRole("link", { name: /طلب رابط جديد لإعادة التعيين/ });
    await expect(requestBtn).toBeVisible();
    await expect(requestBtn).toHaveAttribute("href", "/ar/mot-de-passe-oublie");

    await page.screenshot({ path: testInfo.outputPath("reset_password_missing_token_ar.png"), fullPage: true });
  });

  test("FR: Reset Password form validates 15-char strength meter, match state, and persists reset", async ({ page }, testInfo) => {
    const user = await createIsolatedUser({ templateEmail: "learner@anei.local", prefix: "reset-fr" });
    try {
      const token = await createIsolatedPasswordResetToken(user.userId, user.email);
      await page.goto(`/fr/reset-password?token=${token}&email=${encodeURIComponent(user.email)}`);

      await expect(page.getByRole("progressbar", { name: "ÉTAPE 2 SUR 2" })).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: "Nouveau mot de passe" })).toBeVisible();
      await expect(page.getByText(user.email)).toBeVisible();

      const passwordInput = page.getByPlaceholder("15 caractères minimum...");
      const confirmInput = page.getByPlaceholder("Retapez votre mot de passe...");
      const submitBtn = page.locator('button[type="submit"]');

      // Short password (< 15 chars)
      await passwordInput.fill("court123");
      await expect(page.getByText("Moins de 15 caractères")).toBeVisible();
      await expect(submitBtn).toBeDisabled();

      // Strong password (>= 15 chars)
      const strongPassword = "MonToutNouveauMotDePasse2026!";
      await passwordInput.fill(strongPassword);
      await expect(page.getByText("Excellent")).toBeVisible();

      // Mismatch then match
      await confirmInput.fill("AutreMotDePasse2026!");
      await expect(page.getByText("Les mots de passe ne correspondent pas")).toBeVisible();
      await expect(submitBtn).toBeDisabled();

      await confirmInput.fill(strongPassword);
      await expect(page.getByText("Les mots de passe correspondent")).toBeVisible();
      await expect(submitBtn).toBeEnabled();

      await page.screenshot({ path: testInfo.outputPath("reset_password_form_fr.png"), fullPage: true });

      await submitBtn.click();
      await page.waitForURL(/\/fr\/connexion\?reset=success/);

      // Token marked CONSUMED and new password works for sign-in
      const db = new Client({ connectionString: getTestDbUrl() });
      await db.connect();
      try {
        const res = await db.query<{ status: string }>(
          "SELECT status FROM password_reset_tokens WHERE user_id = $1",
          [user.userId],
        );
        expect(res.rows[0]?.status).toBe("CONSUMED");
      } finally {
        await db.end();
      }

      await signInWithIsolatedUser(page, user, strongPassword, { assureSession: false });
    } finally {
      await user.cleanup();
    }
  });

  test("AR: Arabic RTL layout, strength meter, and match indicator", async ({ page }, testInfo) => {
    const user = await createIsolatedUser({ templateEmail: "learner@anei.local", prefix: "reset-ar" });
    try {
      const token = await createIsolatedPasswordResetToken(user.userId, user.email);
      await page.goto(`/ar/reset-password?token=${token}`);

      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.getByRole("progressbar", { name: "المرحلة 2 من 2" })).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: "كلمة مرور جديدة" })).toBeVisible();

      const strongPassword = "MonNouveauMotDePasse2026!";
      await page.getByPlaceholder("15 حرفاً على الأقل...").fill(strongPassword);
      await expect(page.getByText("ممتازة")).toBeVisible();

      await page.getByPlaceholder("أعد كتابة كلمة المرور...").fill(strongPassword);
      await expect(page.getByText("كلمتا المرور متطابقتان")).toBeVisible();
      await expect(page.locator('button[type="submit"]')).toBeEnabled();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      await page.screenshot({ path: testInfo.outputPath("reset_password_form_ar.png"), fullPage: true });
    } finally {
      await user.cleanup();
    }
  });
});
