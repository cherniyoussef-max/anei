import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test, type TestInfo } from "@playwright/test";

async function headerScreenshotPath(testInfo: TestInfo, name: string) {
  const overrideDir = process.env.ANEI_HEADER_SCREENSHOT_DIR?.trim();
  if (overrideDir) {
    await mkdir(overrideDir, { recursive: true });
    return path.join(overrideDir, `${name}-${testInfo.project.name}.png`);
  }
  return testInfo.outputPath(`${name}-${testInfo.project.name}.png`);
}

test.describe("Public Header Redesign — French & Arabic RTL", () => {
  for (const locale of ["fr", "ar"] as const) {
    const ar = locale === "ar";

    test(`${locale}: Two-row desktop header, Ctrl+K search, Formations menu, locale switch & overflow checks`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`/${locale}`, { waitUntil: "load" });
      await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");

      const header = page.locator("header.navbar-root");
      await expect(header).toBeVisible();

      // Brand lockup: official wing mark + full institution name
      const brand = header.locator(".site-brand-link");
      await expect(brand).toBeVisible();
      await expect(brand.locator("img")).toHaveAttribute("alt", "ANEI");
      await expect(brand).toContainText(ar ? "الأكاديمية الوطنية" : "Académie Nationale");
      await expect(brand).toContainText(ar ? "للتربية الدامجة" : "de l’Éducation Inclusive");

      // Top utility actions: Connexion + S'inscrire gratuitement & segmented عربي | FR
      const loginLink = header.getByRole("link", { name: ar ? "تسجيل الدخول" : "Connexion", exact: true });
      const registerLink = header.getByRole("link", {
        name: ar ? "إنشاء حساب مجاني" : "S’inscrire gratuitement",
        exact: true,
      });
      await expect(loginLink).toBeVisible();
      await expect(registerLink).toBeVisible();
      await expect(loginLink).toHaveAttribute("href", `/${locale}/connexion`);
      await expect(registerLink).toHaveAttribute("href", `/${locale}/inscription`);

      const langSwitch = header.locator("a.locale-switcher").first();
      await expect(langSwitch).toBeVisible();
      await expect(langSwitch).toContainText(ar ? "Français" : "عربي");
      await expect(langSwitch).toHaveAttribute("hreflang", ar ? "fr" : "ar");

      // Row 2 nav items + opposite establishment/phone utility links
      const nav = header.getByRole("navigation", { name: ar ? "التنقل الرئيسي" : "Navigation principale" });
      await expect(nav).toBeVisible();
      for (const label of ar
        ? ["التكوين", "المكتبة", "البحث عن مرافق", "الأخصائيون", "الندوات", "الأخبار"]
        : ["Formations", "Bibliothèque", "Trouver un AVS", "Spécialistes", "Webinaires", "Actualités"]) {
        await expect(nav.getByRole("link", { name: label, exact: true })).toBeVisible();
      }
      await expect(header.getByRole("link", { name: ar ? "المؤسسات" : "Établissements" })).toHaveAttribute(
        "href",
        `/${locale}/contact?type=school`,
      );
      await expect(header.locator('a[href="tel:+21671840100"]')).toBeVisible();

      // Capture clean desktop screenshot (1440px)
      await header.screenshot({ path: await headerScreenshotPath(testInfo, `public-header-${locale}-1440`) });
      await page.screenshot({ path: await headerScreenshotPath(testInfo, `public-page-above-fold-${locale}-1440`) });

      // Formations dropdown opens cleanly and closes on Escape restoring focus
      const formationsSubBtn = nav.getByRole("button", {
        name: ar ? "قائمة مجالات التكوين" : "Sous-menu Formations",
      });
      await expect(formationsSubBtn).toHaveAttribute("aria-expanded", "false");
      await formationsSubBtn.click();
      await expect(formationsSubBtn).toHaveAttribute("aria-expanded", "true");
      await expect(header.locator("#desktop-formations-menu")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(header.locator("#desktop-formations-menu")).toBeHidden();
      await expect(formationsSubBtn).toBeFocused();

      // Working Ctrl+K shortcut focuses center search input + submits to /recherche?q=
      const desktopSearch = header.locator("#header-site-search");
      await expect(desktopSearch).toBeVisible();
      await expect(header.locator("kbd")).toHaveCount(0);
      await page.locator("main").click({ position: { x: 40, y: 40 } });
      await page.keyboard.press("Control+k");
      await expect(desktopSearch).toBeFocused();
      await desktopSearch.fill("autisme");
      await desktopSearch.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/${locale}/recherche\\?q=autisme$`));

      // Active state verification on /formations
      await page.goto(`/${locale}/formations`, { waitUntil: "load" });
      await expect(
        header
          .getByRole("navigation", { name: ar ? "التنقل الرئيسي" : "Navigation principale" })
          .getByRole("link", { name: ar ? "التكوين" : "Formations", exact: true }),
      ).toHaveAttribute("aria-current", "page");

      // Check 1280px and 1024px desktop widths for zero horizontal overflow & nav integrity
      for (const width of [1440, 1280, 1024]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await expect(nav).toBeVisible();
        await expect(desktopSearch).toBeVisible();
      }
      await header.screenshot({ path: await headerScreenshotPath(testInfo, `public-header-${locale}-1024`) });

      // Check 768px tablet width + search modal overlay
      await page.setViewportSize({ width: 768, height: 900 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await expect(nav).toBeHidden();
      await expect(loginLink).toBeVisible();
      await expect(registerLink).toBeVisible();
      const tabletSearchToggle = header.locator(".navbar-search-btn");
      await expect(tabletSearchToggle).toBeVisible();
      const tabletMenuBtn = header.locator('button[aria-controls="public-mobile-menu"]');
      await expect(tabletMenuBtn).toBeVisible();
      const tabletMenuBox = await tabletMenuBtn.boundingBox();
      expect(tabletMenuBox).not.toBeNull();
      expect(tabletMenuBox!.x).toBeGreaterThanOrEqual(0);
      expect(tabletMenuBox!.x + tabletMenuBox!.width).toBeLessThanOrEqual(768);
      await header.screenshot({ path: await headerScreenshotPath(testInfo, `public-header-${locale}-768`) });

      await tabletSearchToggle.click();
      const searchDialog = header.locator("#header-mobile-search");
      await expect(searchDialog).toBeVisible();
      await expect(searchDialog).toHaveAttribute("role", "dialog");
      const tabletInput = header.locator("#header-mobile-search-input");
      await expect(tabletInput).toBeFocused();
      await searchDialog.getByRole("button", { name: ar ? "إغلاق البحث" : "Fermer la recherche" }).click();
      await expect(searchDialog).toBeHidden();

      // Check 375px mobile width: full 2-line logo, no overlap, single compact row
      await page.setViewportSize({ width: 375, height: 812 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await expect(brand).toBeVisible();
      await expect(brand).toContainText(ar ? "الأكاديمية الوطنية" : "Académie Nationale");
      await expect(brand).toContainText(ar ? "للتربية الدامجة" : "de l’Éducation Inclusive");
      await expect(tabletSearchToggle).toBeHidden();
      await expect(loginLink).toBeHidden();
      await expect(registerLink).toBeHidden();
      await expect(langSwitch).toBeVisible();
      const phoneHeaderBox = await header.boundingBox();
      expect(phoneHeaderBox).not.toBeNull();
      expect(phoneHeaderBox!.height).toBeLessThanOrEqual(72);

      // Ensure brand lockup never overlaps language switch or menu button on 375px FR & AR
      const noOverlap = await page.evaluate((isRtl) => {
        const b = document.querySelector(".site-brand-link")?.getBoundingClientRect();
        const l = document.querySelector("header .navbar-lang-switch")?.getBoundingClientRect();
        const m = document.querySelector('.mobile-menu-wrap button[aria-controls="public-mobile-menu"]')?.getBoundingClientRect();
        if (!b || !l || !m) return false;
        return isRtl
          ? b.left >= l.right - 1 && l.left >= m.right - 1
          : b.right <= l.left + 1 && l.right <= m.left + 1;
      }, ar);
      expect(noOverlap).toBe(true);

      await header.screenshot({ path: await headerScreenshotPath(testInfo, `public-header-${locale}-375`) });
      await page.screenshot({ path: await headerScreenshotPath(testInfo, `public-page-above-fold-${locale}-375`) });

      // Mobile drawer opens, shows search + links + عربي/Français + auth (Connexion & S'inscrire), closes cleanly on Escape
      const menuBtn = header.locator('.mobile-menu-wrap button[aria-controls="public-mobile-menu"]');
      await menuBtn.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      const drawerSearchInput = dialog.locator("#mobile-drawer-search");
      await expect(drawerSearchInput).toBeVisible();
      await expect(dialog.getByRole("link", { name: ar ? "عن الأكاديمية" : "À propos", exact: true })).toHaveCount(0);
      await expect(dialog.locator('a[href="tel:+21671840100"]')).toBeVisible();
      await expect(dialog.getByRole("link", { name: ar ? "تسجيل الدخول" : "Connexion", exact: true })).toHaveAttribute(
        "href",
        `/${locale}/connexion`,
      );
      await expect(dialog.getByRole("link", { name: ar ? "إنشاء حساب مجاني" : "S’inscrire gratuitement", exact: true })).toHaveAttribute(
        "href",
        `/${locale}/inscription`,
      );
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(menuBtn).toBeFocused();

      // Re-open mobile drawer and submit search from phone
      await menuBtn.click();
      await expect(drawerSearchInput).toBeVisible();
      await drawerSearchInput.fill("TSA");
      await drawerSearchInput.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/${locale}/recherche\\?q=TSA$`));
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      // Language switch navigates cleanly between French and Arabic preserving path
      await page.goto(`/${locale}/bibliotheque`, { waitUntil: "load" });
      await page.setViewportSize({ width: 1280, height: 900 });
      const targetLangLink = page
        .locator("header.navbar-root a.locale-switcher")
        .filter({ hasText: ar ? "Français" : "عربي" })
        .first();
      await targetLangLink.click();
      await expect(page).toHaveURL(new RegExp(`/${ar ? "fr" : "ar"}/bibliotheque$`));
      await expect(page.locator("html")).toHaveAttribute("dir", ar ? "ltr" : "rtl");
    });
  }

  test("Reduced motion preserves immediate header visibility and visual separation of learner & admin shells", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/fr/formations", { waitUntil: "load" });
    await expect(page.locator("header.navbar-root")).toBeVisible();
    // Admin login / app isolation: /fr/login uses AuthShell without public SiteHeader/navbar-root
    await page.goto("/fr/login", { waitUntil: "load" });
    await expect(page.locator("header.navbar-root")).toHaveCount(0);
  });
});
