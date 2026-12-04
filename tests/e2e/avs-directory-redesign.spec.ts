import { expect, test } from "@playwright/test";

for (const locale of ["fr", "ar"] as const) {
  const ar = locale === "ar";

  test(`directory search, filtering and profile navigation [${locale}]`, async ({ page }) => {
    await page.goto(`/${locale}/avs`);
    await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
    const search = page.locator("#avs-search-input");
    await expect(search).toBeVisible();
    const filters = page.locator(".anei-avs-filters");
    await expect(filters.locator("select").first()).toBeHidden();
    await expect(filters.locator("summary")).toBeVisible();
    await filters.locator("summary").press("Enter");
    await filters.locator('input[type="checkbox"]').check();
    await filters.getByRole("button", { name: ar ? "تطبيق الفلاتر" : "Appliquer les filtres" }).click();
    await expect(page).toHaveURL(/certified=true/);
    await expect(page.locator(".anei-avs-filter-count")).toHaveText("1");

    await search.fill("anei-no-matching-profile-795");
    await search.press("Enter");
    await expect(page.locator(".anei-avs-card")).toHaveCount(0);
    await expect(page).toHaveURL(/certified=true/);
    await page.getByRole("link", { name: ar ? "إعادة الضبط" : "Réinitialiser", exact: true }).click();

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
