import { expect, test } from "@playwright/test";

for (const locale of ["fr", "ar"] as const) {
  const ar = locale === "ar";

  test(`the homepage routes visitors to learning and account access [${locale}]`, async ({ page }) => {
    await page.goto(`/${locale}`, { waitUntil: "domcontentloaded" });
    const hero = page.locator(".academy-home .top");
    await expect(hero.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(hero.getByRole("link", { name: ar ? /التكوين المستمر/ : /Formation continue/ }))
      .toHaveAttribute("href", `/${locale}/formations`);
    await hero.getByRole("link", { name: ar ? /بوابتكم الخاصة/ : /Votre espace/ }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/connexion$`));
    await expect(page.getByRole("main")).toHaveCount(1);

    await page.goto(`/${locale}`, { waitUntil: "domcontentloaded" });
    const discovery = page.locator("#domaines");
    for (const route of ["formations", "bibliotheque", "avs", "webinaires"]) {
      await expect(discovery.locator(`a[href="/${locale}/${route}"]`)).toBeVisible();
    }
  });

  test(`mobile public navigation opens, restores focus, and preserves locale [${locale}]`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/${locale}`, { waitUntil: "domcontentloaded" });
    const menu = page.getByRole("button", { name: ar ? "فتح القائمة" : "Ouvrir le menu" });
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
