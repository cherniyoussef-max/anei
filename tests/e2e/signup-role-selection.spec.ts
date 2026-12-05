import { test, expect } from "@playwright/test";

for (const locale of ["fr", "ar"] as const) {
  const ar = locale === "ar";

  test(`photos, role selection, and all signup stages [${locale}]`, async ({ page }) => {
    await page.setViewportSize({ width: ar ? 375 : 1440, height: 900 });
    await page.goto(`/${locale}/inscription?role=avs`);
    await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
    const cards = page.locator(".anei-auth-role");
    const radios = cards.getByRole("radio");
    await expect(cards).toHaveCount(6);
    await expect(radios.nth(3)).toBeChecked();
    for (const [index, role] of ["student", "parent", "teacher", "avs", "specialist", "organization"].entries()) {
      const photo = cards.nth(index).locator("img");
      await expect.poll(async () => decodeURIComponent(await photo.getAttribute("src") ?? "")).toContain(`/media/auth-profiles/${role}.webp`);
    }

    await radios.nth(3).focus();
    await page.keyboard.press("ArrowDown");
    await expect(radios.nth(4)).toBeChecked();
    const next = page.getByRole("button", { name: ar ? "متابعة" : "Continuer", exact: true });
    if (ar) await expect(next).toBeInViewport();
    await next.click();
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await expect(page.locator(".anei-auth-profile-summary")).toContainText(ar ? "أخصائي" : "Spécialiste");

    await page.route("**/api/auth/check-availability", route => route.fulfill({ json: { emailAvailable: true, phoneAvailable: true } }));
    await page.locator("#register-given-name").fill("Sara");
    await page.locator("#register-family-name").fill("Maher");
    await page.locator("#register-email").fill("anei-ui@example.com");
    await page.locator("#register-phone").fill("25478136");
    await next.click();
    await expect(page.locator("[aria-current=step]")).toContainText(ar ? "التفاصيل" : "Détails");
    await page.getByRole("button", { name: ar ? /أخصائي نفسي عيادي/ : /Psychologue Clinicien/ }).press("Space");
    await expect(page.getByRole("button", { name: ar ? /أخصائي نفسي عيادي/ : /Psychologue Clinicien/ })).toHaveAttribute("aria-pressed", "true");

    await next.click();
    await expect(page.locator("[aria-current=step]")).toContainText(ar ? "الأمان" : "Sécurité");
    await page.locator("#register-password").fill("SamplePass!74");
    await page.getByRole("button", { name: ar ? "إظهار كلمة المرور" : "Afficher le mot de passe" }).click();
    await expect(page.locator("#register-password")).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: ar ? "تغيير الصفة" : "Changer de profil" }).click();
    await expect(radios.nth(4)).toBeChecked();
    await next.click();
    await expect(page.locator("#register-given-name")).toHaveValue("Sara");
  });

  test(`login keyboard actions and form labels [${locale}]`, async ({ page }) => {
    await page.goto(`/${locale}/connexion`);
    const email = page.getByRole("textbox", { name: ar ? "البريد الإلكتروني" : "Email", exact: true });
    await expect(email).toHaveAttribute("autocomplete", "username");
    const password = page.locator("#login-password-input");
    await expect(password).toHaveAttribute("autocomplete", "current-password");
    await page.getByRole("button", { name: ar ? "إظهار كلمة المرور" : "Afficher le mot de passe" }).press("Space");
    await expect(password).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: ar ? "إخفاء كلمة المرور" : "Masquer le mot de passe" }).press("Space");
    await expect(password).toHaveAttribute("type", "password");
    await expect(page.getByRole("link", { name: ar ? "نسيت كلمة المرور؟" : "Mot de passe oublié ?" })).toHaveAttribute("href", `/${locale}/mot-de-passe-oublie`);
  });
}

test("legacy register links reach the localized profile selector", async ({ page }) => {
  for (const locale of ["fr", "ar"]) {
    await page.goto(`/${locale}/register`);
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    const roles = page.getByRole("radio");
    await expect(roles).toHaveCount(6);
    await expect(roles.first()).toBeChecked();
  }
});
