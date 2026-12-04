import { expect, test } from "@playwright/test";

for (const locale of ["fr", "ar"] as const) {
  const ar = locale === "ar";

  test(`specialist examples, filters, and simulation [${locale}]`, async ({ page }) => {
    const directory = `/${locale}/specialistes`;
    await page.goto(directory);
    await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
    const cards = page.locator(".anei-specialist-example");
    await expect(cards).toHaveCount(4);
    const hrefs = await cards.locator("a").evaluateAll(links => links.map(link => link.getAttribute("href")));

    await page.locator("#specialist-search").fill(ar ? "التخاطب" : "orthophonie");
    await page.locator("#specialist-search").press("Enter");
    await expect(cards).toHaveCount(1);
    await page.goto(directory);
    const filterToggle = page.locator(".anei-avs-filters summary");
    await expect(filterToggle).toBeVisible();
    await filterToggle.press("Enter");
    await expect(page.locator("#specialist-region")).toBeVisible();
    await page.locator("#specialist-region").selectOption("Sfax");
    await page.locator("#specialist-mode").selectOption("ONLINE_VISIO");
    await page.getByRole("button", { name: ar ? "تطبيق الفلاتر" : "Appliquer les filtres" }).click();
    await expect(page).toHaveURL(/governorate=Sfax/);
    await expect(page).toHaveURL(/mode=ONLINE_VISIO/);
    await expect(cards).toHaveCount(1);
    await page.goto(directory);
    await page.locator(".anei-avs-filters summary").click();
    await page.locator('input[name="certified"]').check();
    await page.getByRole("button", { name: ar ? "تطبيق الفلاتر" : "Appliquer les filtres" }).click();
    await expect(cards).toHaveCount(0);

    const bookingRequests: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/api/avs/bookings")) bookingRequests.push(request.url());
    });
    for (const href of hrefs) {
      await page.goto(href!);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const booking = page.locator(".specialist-booking-widget");
      const online = booking.getByRole("button", { name: ar ? "عن بعد (فيديو)" : "En ligne (Visioconférence)" });
      if (href?.endsWith("psychomotricite")) await expect(online).toHaveCount(0);
      else await online.click();
      const day = booking.locator(".anei-avs-date-options button:enabled").nth(1);
      await day.click();
      await expect(day).toHaveAttribute("aria-pressed", "true");
      const time = booking.locator(".anei-avs-time-options button").last();
      await time.click();
      await expect(booking.locator(".anei-avs-selected-slot")).toContainText(await time.innerText());
      await booking.getByRole("button", { name: ar ? "إكمال التجربة" : "Terminer la simulation" }).click();
      await expect(booking.getByRole("status")).toContainText(ar ? "اكتملت التجربة" : "Simulation terminée");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
    expect(bookingRequests).toEqual([]);
  });
}
