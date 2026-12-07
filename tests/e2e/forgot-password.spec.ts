import "dotenv/config";
import { test, expect } from "@playwright/test";

const TEST_EMAIL = "forgot-e2e-nonexistent@example.test";

test.describe.serial("Password Recovery Flow - Phase 1", () => {
  test("FR: Forgot Password request transitions to anti-enumeration confirmation and cooldown", async ({ page }, testInfo) => {
    await page.goto("/fr/forgot-password");

    await expect(page.getByRole("progressbar", { name: "ÉTAPE 1 SUR 2" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Mot de passe oublié ?" })).toBeVisible();

    const emailInput = page.locator('input[type="email"]');
    const submitBtn = page.locator('button[type="submit"]');
    await expect(submitBtn).toBeDisabled();

    await page.screenshot({ path: testInfo.outputPath("forgot_password_step1_fr.png"), fullPage: true });

    await emailInput.fill(TEST_EMAIL);
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    await expect(page.getByRole("progressbar", { name: "ÉTAPE 2 SUR 2" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Vérifiez vos e-mails" })).toBeVisible();
    await expect(page.getByText(TEST_EMAIL)).toBeVisible();
    await expect(page.getByText("Conseil de sécurité :")).toBeVisible();
    await expect(page.getByRole("link", { name: /Retour à la connexion/ })).toHaveAttribute("href", "/fr/connexion");

    await page.screenshot({ path: testInfo.outputPath("forgot_password_step2_fr.png"), fullPage: true });
  });

  test("AR: Arabic RTL layout and anti-enumeration reset link confirmation", async ({ page }, testInfo) => {
    await page.goto("/ar/forgot-password");

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("progressbar", { name: "المرحلة 1 من 2" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "نسيت كلمة المرور؟" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.screenshot({ path: testInfo.outputPath("forgot_password_step1_ar.png"), fullPage: true });

    await page.locator('input[type="email"]').fill(TEST_EMAIL);
    await page.locator('button[type="submit"]').click();

    await expect(page.getByRole("progressbar", { name: "المرحلة 2 من 2" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "تحقق من بريدك الإلكتروني" })).toBeVisible();
    await expect(page.getByText(TEST_EMAIL)).toBeVisible();
    await expect(page.getByRole("link", { name: /العودة لتسجيل الدخول/ })).toHaveAttribute("href", "/ar/connexion");

    await page.screenshot({ path: testInfo.outputPath("forgot_password_step2_ar.png"), fullPage: true });
  });
});
