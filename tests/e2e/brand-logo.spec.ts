import { test, expect } from "@playwright/test";

test.describe("ANEI Brand Logo & Animated Intro", () => {
  for (const locale of ["fr", "ar"] as const) {
    const isAr = locale === "ar";
    const expectedAlt = isAr
      ? "الأكاديمية الوطنية للتربية الدامجة"
      : "Académie Nationale de l’Éducation Inclusive";

    test(`${locale}: Header and footer display official ANEI brand logo`, async ({ page }) => {
      await page.goto(`/${locale}`);

      // Header Brand Link
      const headerBrand = page.locator(".site-brand-link");
      await expect(headerBrand).toBeVisible();

      const logoImg = headerBrand.locator("img:visible").first();
      await expect(logoImg).toHaveAttribute("alt", "ANEI");

      const footerBrand = page.getByRole("contentinfo").getByRole("link", {
        name: isAr ? "الصفحة الرئيسية للأكاديمية" : "Accueil de l’ANEI",
      });
      await footerBrand.scrollIntoViewIfNeeded();
      await expect(footerBrand).toBeVisible();
      await expect(footerBrand).toHaveAttribute("href", `/${locale}`);
      await expect(footerBrand.locator("img")).toHaveAttribute("src", /anei-mark-white-wing/);
      await expect(footerBrand.locator("img")).toHaveAttribute("alt", "");
      await expect(footerBrand.locator('bdi[lang="fr"]')).toContainText("Éducation Inclusive");
      await expect(footerBrand.locator('bdi[lang="ar"]')).toContainText("الأكاديمية الوطنية للتربية الدامجة");
    });

    test(`${locale}: Homepage renders institutional hero and accessible brand marks`, async ({ page }) => {
      await page.goto(`/${locale}`);
      await expect(page.locator("html")).toHaveAttribute("dir", isAr ? "rtl" : "ltr");
      await expect(page.locator("h1").first()).toBeVisible();

      const headerBrand = page.locator(".site-brand-link img:visible").first();
      await expect(headerBrand).toBeVisible();
      await expect(headerBrand).toHaveAttribute("alt", "ANEI");
    });
  }

  test("Reduced motion renders brand logo and hero immediately without hiding", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/fr");

    const headerBrand = page.locator(".site-brand-link img:visible").first();
    await expect(headerBrand).toBeVisible();
    const opacity = await headerBrand.evaluate((el) => window.getComputedStyle(el).opacity);
    expect(Number(opacity)).toBe(1);
    await expect(page.locator("h1").first()).toBeVisible();
  });

  test("Subsequent navigation preserves rendered brand identity", async ({ page }) => {
    await page.goto("/fr");
    await expect(page.locator(".site-brand-link img:visible").first()).toBeVisible();
    await page.goto("/ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator(".site-brand-link img:visible").first()).toBeVisible();
  });
});
