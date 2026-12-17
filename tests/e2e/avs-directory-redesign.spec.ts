import { expect, test } from "@playwright/test";

for (const locale of ["fr", "ar"] as const) {
  const ar = locale === "ar";

  test(`directory instant filtering, bottom sheet and profile navigation [${locale}]`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${locale}/avs`, { waitUntil: "load" });
    await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
    await expect(page.locator("main input[type='search']")).toHaveCount(0);
    await expect(page.getByRole("button", { name: ar ? "تطبيق الفلاتر" : "Appliquer les filtres" })).toHaveCount(0);

    // Instant certified checkbox updates URL right away
    await page.locator('main input[type="checkbox"]').check();
    await expect(page).toHaveURL(/certified=true/);

    // Instant chip click updates URL
    const topicsNav = page.getByRole("navigation", { name: ar ? "اختصاصات شائعة" : "Besoins fréquents" });
    await topicsNav.locator("a").nth(1).click();
    await expect(page).toHaveURL(/specialty=/);
    await expect(page).toHaveURL(/certified=true/);

    await page.getByRole("link", { name: ar ? "إعادة الضبط" : "Réinitialiser", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/avs$`));

    // Phone bottom sheet check
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole("button", { name: ar ? "تصفية" : "Filtres" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await expect(sheet.locator("#avs-mobile-gov")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    const profile = page.locator(".anei-avs-card").first();
    await expect(profile).toBeVisible();
    await profile.locator(".anei-avs-card-link").click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/avs/[^/?#]+`));
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator(".avs-booking-widget")).toBeVisible();
  });

  test(`booking shows the chosen appointment and supports keyboard dismissal [${locale}]`, async ({ page }) => {
    await page.goto(`/${locale}/avs`);
    const profileLinks = page.locator(".anei-avs-card-link");
    await expect(profileLinks.first()).toBeVisible();
    const hrefs = await profileLinks.evaluateAll(links => links.map(link => (link as HTMLAnchorElement).href));
    const widget = page.locator(".avs-booking-widget");
    for (const href of hrefs) {
      await page.goto(href);
      await expect(widget).toBeVisible();
      if (await widget.locator(".anei-avs-date-options button:enabled").count()) break;
    }
    await expect(widget.locator(".anei-avs-date-options button:enabled").first()).toBeVisible();
    await page.locator(".anei-avs-booking-link").click();
    await expect(page).toHaveURL(/#avs-rendezvous$/);

    const date = widget.locator(".anei-avs-date-options button:enabled").first();
    await date.click();
    await expect(date).toHaveAttribute("aria-pressed", "true");
    const slot = widget.locator(".anei-avs-time-options button").last();
    await slot.click();
    const slotText = await slot.innerText();
    await expect(widget.locator(".anei-avs-selected-slot")).toContainText(slotText);

    const book = widget.locator(".anei-avs-booking-review button");
    await book.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: ar ? "يرجى تسجيل الدخول أو إنشاء حساب" : "Connexion obligatoire pour réserver" })).toBeVisible();
    await expect(dialog.locator(".anei-avs-modal-selection")).toContainText(slotText);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(book).toBeFocused();
  });
}
