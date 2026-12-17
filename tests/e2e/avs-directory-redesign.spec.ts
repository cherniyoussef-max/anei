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
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${locale}/avs`);
    const profileLinks = page.locator(".anei-avs-card-link");
    await expect(profileLinks.first()).toBeVisible();
    const hrefs = await profileLinks.evaluateAll((links) =>
      links.map((link) => (link as HTMLAnchorElement).getAttribute("href")).filter((h): h is string => Boolean(h)),
    );
    const widget = page.locator(".avs-booking-widget");
    for (const href of hrefs) {
      await page.goto(href);
      await expect(widget).toBeVisible();
      if (
        (await widget.locator(".anei-avs-date-options button:enabled").count()) > 0 &&
        (await widget.getByTestId("booking-desktop-cta").count()) > 0
      ) {
        break;
      }
    }
    const dateBtn = widget.locator(".anei-avs-date-options button:enabled").first();
    await expect(dateBtn).toBeVisible();
    await dateBtn.click();
    await expect(dateBtn).toHaveAttribute("aria-pressed", "true");

    const slotBtn = widget.locator(".anei-avs-time-options button").last();
    await slotBtn.click();
    const slotText = (await slotBtn.innerText()).trim();
    await expect(widget.locator(".anei-avs-selected-slot")).toContainText(slotText);

    const bookBtn = widget.getByTestId("booking-desktop-cta");
    await bookBtn.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("booking-step-auth")).toBeVisible();
    await expect(dialog.getByTestId("booking-step-auth")).toContainText(slotText);

    // Check sign-in redirect link preserves mode, date, slot, and book=1 via ?next=
    const loginHref = await dialog.getByTestId("booking-auth-login").getAttribute("href");
    expect(loginHref).toBeTruthy();
    const outerUrl = new URL(loginHref!, "http://localhost");
    const nextParam = outerUrl.searchParams.get("next");
    expect(nextParam).toBeTruthy();
    const nextUrl = new URL(nextParam!, "http://localhost");
    expect(nextUrl.pathname).toMatch(new RegExp(`^/${locale}/avs/`));
    expect(nextUrl.searchParams.get("mode")).toMatch(/^(IN_PERSON|ONLINE)$/);
    expect(nextUrl.searchParams.get("date")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(nextUrl.searchParams.get("slot")).toBe(slotText);
    expect(nextUrl.searchParams.get("book")).toBe("1");

    // Keyboard dismissal closes the sheet and restores focus to the trigger button
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(bookBtn).toBeFocused();
  });
}
