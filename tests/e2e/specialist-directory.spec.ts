import { expect, test } from "@playwright/test";

for (const locale of ["fr", "ar"] as const) {
  const ar = locale === "ar";

  test(`specialist directory instant chips, filters, no fake examples [${locale}]`, async ({ page }) => {
    const directory = `/${locale}/specialistes`;
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(directory, { waitUntil: "load" });
    await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");

    // Fake "Exemples de consultations" section is removed
    await expect(page.locator(".anei-specialist-example")).toHaveCount(0);

    // No second search input on the list page, no Apply filters button
    await expect(page.locator("main input[type='search']")).toHaveCount(0);
    await expect(page.getByRole("button", { name: ar ? "تطبيق الفلاتر" : "Appliquer les filtres" })).toHaveCount(0);

    // Published specialist cards are visible
    const cards = page.locator(".anei-avs-card");
    await expect(cards.first()).toBeVisible();
    const firstHref = await cards.first().locator("a.anei-avs-card-link").getAttribute("href");
    expect(firstHref).toBeTruthy();

    // Only one way to filter by discipline (chips); clicking a chip updates URL instantly
    const disciplineNav = page.getByRole("navigation", { name: ar ? "التخصصات" : "Disciplines" });
    await expect(disciplineNav).toBeVisible();
    await expect(page.locator("#specialist-desktop-category")).toHaveCount(0);
    const orthoChip = disciplineNav.locator("a").nth(1);
    await orthoChip.click();
    await expect(page).toHaveURL(/category=/);

    // Reset via "Toutes" / "الكل" chip
    await disciplineNav.locator("a").first().click();
    await expect(page).not.toHaveURL(/category=/);

    // Instant governorate & mode selects update URL immediately
    const regionSelect = page.locator("#specialist-desktop-region");
    await expect(regionSelect).toBeVisible();
    await regionSelect.selectOption({ index: 1 });
    await expect(page).toHaveURL(/governorate=/);

    const modeSelect = page.locator("#specialist-desktop-mode");
    await modeSelect.selectOption("ONLINE_VISIO");
    await expect(page).toHaveURL(/mode=ONLINE_VISIO/);

    // Certified checkbox updates URL immediately
    await page.locator('main input[type="checkbox"]').check();
    await expect(page).toHaveURL(/certified=true/);

    // Reset link clears all filters
    await page.getByRole("link", { name: ar ? "إعادة الضبط" : "Réinitialiser", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/specialistes$`));

    // Phone 375px: extra filters open in bottom sheet
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole("button", { name: ar ? "تصفية" : "Filtres" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await expect(sheet.locator("#specialist-mobile-region")).toBeVisible();
    await expect(sheet.locator("#specialist-mobile-mode")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    // Navigating to a real published specialist profile works
    await page.goto(firstHref!, { waitUntil: "load" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
}
