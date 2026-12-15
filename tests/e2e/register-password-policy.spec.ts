import { test, expect } from "@playwright/test";

for (const locale of ["fr", "ar"] as const) {
  const ar = locale === "ar";

  test(`register step 4 shows 15-char inline error for 12-char password [${locale}]`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${locale}/inscription?role=specialist`);

    const next = page.getByRole("button", { name: ar ? "متابعة" : "Continuer", exact: true });
    await next.click();

    await page.route("**/api/auth/check-availability", (route) =>
      route.fulfill({ json: { emailAvailable: true, phoneAvailable: true } }),
    );
    await page.locator("#register-given-name").fill("Sara");
    await page.locator("#register-family-name").fill("Maher");
    await page.locator("#register-email").fill("anei-password-ui@example.com");
    await page.locator("#register-phone").fill("25478136");
    await next.click();

    await expect(page.locator("[aria-current=step]")).toContainText(ar ? "التفاصيل" : "Détails");
    await page.getByRole("button", { name: ar ? /أخصائي نفسي عيادي/ : /Psychologue Clinicien/ }).click();
    await next.click();

    await expect(page.locator("[aria-current=step]")).toContainText(ar ? "الأمان" : "Sécurité");

    const passwordInput = page.locator("#register-password");
    await expect(passwordInput).toHaveAttribute("minlength", "15");

    // Enter a 12-character password (meets character classes, fails length 15)
    await passwordInput.fill("AneiTest123!");

    const policyHelper = page.locator("#register-password-policy");
    await expect(policyHelper).toContainText(ar ? "15 حرفًا" : "15 caractères");
    await expect(policyHelper).toContainText("12/15");

    const inlineError = page.locator("#register-password-error");
    await expect(inlineError).toBeVisible();
    await expect(inlineError).toHaveAttribute("role", "alert");
    await expect(inlineError).toContainText(
      ar
        ? "كلمة المرور يجب أن تحتوي على 15 حرفًا على الأقل."
        : "Le mot de passe doit contenir au moins 15 caractères.",
    );
    await expect(passwordInput).toHaveAttribute("aria-invalid", "true");

    const submitBtn = page.getByRole("button", {
      name: ar ? "إنشاء الحساب وتأكيد الملف" : "Créer mon compte",
    });
    await expect(submitBtn).toBeDisabled();

    // Upgrading to a compliant 15-character password clears the inline error
    await passwordInput.fill("AneiSecure2026!");
    await expect(inlineError).toHaveCount(0);
    await expect(passwordInput).toHaveAttribute("aria-invalid", "false");
    await expect(policyHelper).toContainText(
      ar ? "الطول مطابق (15 حرفًا فأكثر)" : "Longueur conforme (15 caractères ou plus)",
    );

    // Server rejection (e.g. INVALID_INPUT) must render a readable localized error instead of raw codes
    await page.locator('input[autocomplete="new-password"]').nth(1).fill("AneiSecure2026!");
    await page.getByRole("checkbox").last().check();
    await page.route("**/api/auth/register-wizard", (route) =>
      route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: "INVALID_INPUT" }),
      }),
    );
    await submitBtn.click();

    const serverAlert = page.locator('[role="alert"]').first();
    await expect(serverAlert).toBeVisible();
    await expect(serverAlert).not.toContainText("INVALID_INPUT");
    await expect(serverAlert).toContainText(ar ? "15 حرفًا" : "15 caractères");
  });
}
