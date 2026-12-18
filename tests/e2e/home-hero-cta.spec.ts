import { expect, test } from "@playwright/test";

for (const locale of ["fr", "ar"] as const) {
  const ar = locale === "ar";

  test(`the homepage routes visitors to learning and account access [${locale}]`, async ({ page }, testInfo) => {
    await page.goto(`/${locale}`, { waitUntil: "load" });
    const hero = page.locator(".prototype-home-hero");
    await expect(hero.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(hero.getByRole("link", { name: ar ? "ابدأ الآن" : "Commencer maintenant" }))
      .toHaveAttribute("href", `/${locale}/formations`);
    await hero.getByRole("button", { name: ar ? "الشريحة التالية" : "Diapositive suivante" }).click();
    await expect(hero.getByRole("link", { name: ar ? "ابحث عن مرافق" : "Trouver un AVS" }))
      .toHaveAttribute("href", `/${locale}/avs`);
    if (testInfo.project.name === "mobile-chromium") {
      await page.getByRole("button", { name: ar ? "فتح القائمة" : "Ouvrir le menu" }).click();
      await page.getByRole("dialog").getByRole("link", { name: ar ? "تسجيل الدخول" : "Connexion", exact: true }).click();
    } else {
      await page.locator("header").getByRole("link", { name: ar ? "تسجيل الدخول" : "Connexion", exact: true }).click();
    }
    await expect(page).toHaveURL(new RegExp(`/${locale}/connexion$`));
    await expect(page.getByRole("main")).toHaveCount(1);

    await page.goto(`/${locale}`, { waitUntil: "load" });
    const discovery = page.locator("#domaines");
    for (const route of ["formations", "bibliotheque", "avs", "webinaires"]) {
      await expect(discovery.locator(`a[href="/${locale}/${route}"]`)).toBeVisible();
    }
  });

  test(`hero motion reverses smoothly and respects motion preferences [${locale}]`, async ({ page }, testInfo) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${locale}`, { waitUntil: "load" });
    const hero = page.locator(".prototype-home-hero");
    const next = hero.getByRole("button", { name: ar ? "الشريحة التالية" : "Diapositive suivante" });
    const previous = hero.getByRole("button", { name: ar ? "الشريحة السابقة" : "Diapositive précédente" });
    await expect(next).toBeEnabled();
    const slides = hero.locator(".prototype-home-copy");
    const running = slides.nth(1);
    const settledHeight = (await hero.boundingBox())!.height;

    await next.click();
    const forward = await running.evaluate((layer) => {
      const animation = layer.getAnimations().find(item => item.id === "anei-hero-slide")!;
      animation.pause();
      animation.currentTime = 85;
      const effect = animation.effect as KeyframeEffect;
      return { offset: effect.getKeyframes()[0].transform, opacity: Number(getComputedStyle(layer).opacity) };
    });
    expect(forward.offset).toBe(`translateX(${ar ? -28 : 28}px)`);
    expect(forward.opacity).toBeGreaterThan(0);
    expect(forward.opacity).toBeLessThan(1);

    // Reverse while the first transition is still in flight.
    await previous.click();
    const reverse = await running.evaluate((layer) => {
      const effect = layer.getAnimations().find(item => item.id === "anei-hero-slide")?.effect as KeyframeEffect;
      const frames = effect.getKeyframes();
      return { start: Number(frames[0].opacity), end: frames[1].transform };
    });
    expect(reverse.start).toBeCloseTo(forward.opacity, 3);
    expect(reverse.end).toBe(`translateX(${ar ? -28 : 28}px)`);
    await expect(previous).toBeFocused();
    await expect(hero.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(hero.getByRole("link", { name: ar ? "ابدأ الآن" : "Commencer maintenant" })).toBeVisible();

    for (const width of [375, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const height = (await hero.boundingBox())!.height;
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await previous.click();
      await expect(hero.getByRole("link", { name: ar ? "عرض التكوينات" : "Voir les formations" })).toBeVisible();
      expect((await hero.boundingBox())!.height).toBeCloseTo(height, 1);
      await next.click();
    }
    expect((await hero.boundingBox())!.height).toBeCloseTo(settledHeight, 1);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await next.click();
    await expect(hero.getByRole("link", { name: ar ? "ابحث عن مرافق" : "Trouver un AVS" })).toBeVisible();
    await expect.poll(() => hero.evaluate(el => el.getAnimations({ subtree: true }).filter(anim => anim.id === "anei-hero-slide").length)).toBe(0);
    await hero.screenshot({ path: testInfo.outputPath(`home-hero-${locale}-desktop.png`) });
    await page.setViewportSize({ width: 375, height: 812 });
    await hero.screenshot({ path: testInfo.outputPath(`home-hero-${locale}-mobile.png`) });

    await page.emulateMedia({ reducedMotion: "no-preference" });
    await previous.focus();
    await page.keyboard.press("Enter");
    await expect(hero.getByRole("link", { name: ar ? "ابدأ الآن" : "Commencer maintenant" })).toBeVisible();
    await expect.poll(() => hero.evaluate(el => el.getAnimations({ subtree: true }).filter(anim => anim.id === "anei-hero-slide").length)).toBe(0);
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
