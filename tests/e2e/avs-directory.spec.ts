import { test, expect } from "@playwright/test";

test.describe("AVS Directory and Booking Platform (FR & AR)", () => {
  for (const locale of ["fr", "ar"] as const) {
    const isAr = locale === "ar";

    test(`verifies AVS directory listing, filtering, and cards [${locale}]`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const response = await page.goto(`/${locale}/avs`, { waitUntil: "load" });
      expect(response?.status()).toBe(200);

      // Verify HTML language and direction
      const html = page.locator("html");
      await expect(html).toHaveAttribute("dir", isAr ? "rtl" : "ltr");
      await expect(html).toHaveAttribute("lang", locale);

      // Single search in header only (no second search box on /avs)
      await expect(page.locator("main input[type='search']")).toHaveCount(0);
      await expect(page.locator("header #header-site-search")).toBeVisible();

      // Instant filter controls on desktop
      const governorateSelect = page.locator("#avs-desktop-gov");
      await expect(governorateSelect).toBeVisible();

      // Quick instant filter specialty chips
      const topicsNav = page.getByRole("navigation", { name: isAr ? "اختصاصات شائعة" : "Besoins fréquents" });
      const filterPills = topicsNav.locator("a");
      await expect(filterPills.first()).toBeVisible();

      // Verify AVS cards
      const avsCards = page.locator(".avs-card");
      await expect(avsCards.first()).toBeVisible();
      const cardCount = await avsCards.count();
      expect(cardCount).toBeGreaterThan(0);

      const firstCard = avsCards.first();
      await expect(firstCard.locator(".avs-card-name")).toBeVisible();
      await expect(firstCard.locator('a[href*="/avs/"]').first()).toBeVisible();

      // Clicking a specialty chip updates URL immediately
      await filterPills.nth(1).click();
      await expect(page).toHaveURL(/specialty=/);
    });

    test(`verifies AVS detailed profile page and pedagogical sections [${locale}]`, async ({ page }) => {
      const response = await page.goto(`/${locale}/avs/salma-karray`);
      expect(response?.status()).toBe(200);

      // Profile hero
      const profileName = page.locator("h1");
      await expect(profileName).toContainText(isAr ? "سلمى" : "Salma");

      // Verify booking widget
      const bookingWidget = page.locator(".avs-booking-widget");
      await expect(bookingWidget).toBeVisible();
      await expect(bookingWidget.locator("button").first()).toBeVisible();
    });
  }

  test("completes end-to-end appointment booking flow from AVS directory [fr]", async ({ page }) => {
    await page.goto("/fr/avs");

    const profileLinks = page.locator('.avs-card a:has-text("Consulter le profil")');
    await expect(profileLinks.first()).toBeVisible();
    const hrefs = await profileLinks.evaluateAll((links) =>
      links.map((link) => (link as HTMLAnchorElement).getAttribute("href")).filter((h): h is string => Boolean(h)),
    );

    const bookingWidget = page.locator(".avs-booking-widget");
    let foundBookable = false;
    for (const href of hrefs) {
      await page.goto(href);
      await expect(bookingWidget).toBeVisible();
      const hasSlots = (await bookingWidget.locator(".anei-avs-date-options button:enabled").count()) > 0;
      const hasModalTrigger = (await bookingWidget.locator('button:has-text("Prendre ce rendez-vous")').count()) > 0;
      if (hasSlots && hasModalTrigger) {
        foundBookable = true;
        break;
      }
    }
    expect(foundBookable).toBe(true);

    // Verify at least one modality option is shown (Sur place or En ligne)
    await expect(
      bookingWidget.locator('button:has-text("Sur place"), button:has-text("En ligne")').first(),
    ).toBeVisible();

    // Click "Prendre ce rendez-vous"
    const bookBtn = bookingWidget.locator('button:has-text("Prendre ce rendez-vous")');
    await expect(bookBtn).toBeVisible();
    await bookBtn.click();

    // Verify accessible booking modal opened
    const modal = page.getByRole("dialog");
    await expect(modal).toBeVisible();
  });
});
