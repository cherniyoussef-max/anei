import { expect, test } from "@playwright/test";

for (const locale of ["fr", "ar"] as const) {
  const ar = locale === "ar";

  test(`the homepage routes visitors to learning and account access [${locale}]`, async ({ page }) => {
    await page.goto(`/${locale}`, { waitUntil: "load" });
    const hero = page.locator(".prototype-home-hero");
    await expect(hero.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(hero.getByRole("link", { name: ar ? "ابدأ الآن" : "Commencer maintenant" }))
      .toHaveAttribute("href", `/${locale}/formations`);
    await hero.getByRole("button", { name: ar ? "الشريحة التالية" : "Diapositive suivante" }).click();
    await expect(hero.getByRole("link", { name: ar ? "ابحث عن مرافق" : "Trouver un AVS" }))
      .toHaveAttribute("href", `/${locale}/avs`);
    await page.locator("header").getByRole("link", { name: ar ? "تسجيل الدخول" : "Se connecter", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/connexion$`));
    await expect(page.getByRole("main")).toHaveCount(1);

    await page.goto(`/${locale}`, { waitUntil: "load" });
    const discovery = page.locator("#domaines");
    for (const route of ["formations", "bibliotheque", "avs", "webinaires"]) {
      await expect(discovery.locator(`a[href="/${locale}/${route}"]`)).toBeVisible();
    }
  });

  test(`mobile public navigation opens, restores focus, and preserves locale [${locale}]`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/${locale}`, { waitUntil: "load" });
    const menu = page.getByRole("button", { name: ar ? "فتح القائمة" : "Ouvrir le menu" });
    await expect(menu).toBeEnabled();
    await menu.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("link", { name: ar ? "التكوين" : "Formations", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(menu).toBeFocused();
    await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
  });
}
