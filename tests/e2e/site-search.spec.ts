import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";

const SCREENSHOT_DIR = process.env.ANEI_SEARCH_SCREENSHOT_DIR?.trim();

async function saveShot(page: import("@playwright/test").Page, name: string) {
  if (!SCREENSHOT_DIR) return;
  await mkdir(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`), fullPage: false });
}

test.describe("Site Search Dropdown & Results Page — FR & AR RTL", () => {
  test("fr: Ctrl+K combobox dropdown, keyboard navigation, recent searches, and /recherche tabs (desktop & mobile)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr", { waitUntil: "load" });

    const header = page.locator("header.navbar-root");
    const desktopInput = header.locator("#header-site-search");
    await expect(desktopInput).toHaveAttribute("role", "combobox");
    await expect(desktopInput).toHaveAttribute("aria-autocomplete", "list");

    // Ctrl+K focuses search input and opens dropdown
    await page.locator("main").click({ position: { x: 40, y: 40 } });
    await page.keyboard.press("Control+k");
    await expect(desktopInput).toBeFocused();
    await expect(desktopInput).toHaveAttribute("aria-expanded", "true");

    // Type query and verify debounced grouped dropdown with highlighted matches
    await desktopInput.fill("autisme");
    const listbox = header.locator('[role="listbox"]');
    await expect(listbox).toBeVisible();
    await expect(listbox.locator("mark").first()).toBeVisible();
    await expect(listbox.getByRole("option").first()).toBeVisible();
    await saveShot(page, "search-dropdown-fr-1440");

    // ArrowDown highlights first option and updates aria-activedescendant
    await desktopInput.press("ArrowDown");
    const activeDesc = await desktopInput.getAttribute("aria-activedescendant");
    expect(activeDesc).toBeTruthy();

    // Escape closes dropdown while keeping input focus
    await desktopInput.press("Escape");
    await expect(listbox).toBeHidden();
    await expect(desktopInput).toBeFocused();

    // Re-open, click "Voir tous les résultats" -> navigates to /fr/recherche?q=autisme
    await desktopInput.click();
    await expect(listbox).toBeVisible();
    const viewAll = listbox.locator('a[href*="/fr/recherche?q=autisme"]');
    await expect(viewAll).toBeVisible();
    await viewAll.click();
    await expect(page).toHaveURL(/\/fr\/recherche\?q=autisme$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("autisme");
    await saveShot(page, "search-results-fr-1440");

    // Verify 1280, 1024, 768 horizontal overflow on /fr/recherche
    for (const width of [1280, 1024, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Tabs per type work and update selected state
    const tablist = page.getByRole("tablist");
    await expect(tablist).toBeVisible();
    const formationsTab = tablist.getByRole("tab", { name: /Formations/ });
    await formationsTab.click();
    await expect(formationsTab).toHaveAttribute("aria-selected", "true");

    // Recent search persisted in localStorage across navigation
    await page.goto("/fr", { waitUntil: "load" });
    await page.locator("main").click({ position: { x: 40, y: 40 } });
    await page.keyboard.press("Control+k");
    const recentListbox = header.locator('[role="listbox"]');
    await expect(recentListbox).toContainText("Recherches récentes");
    await expect(recentListbox).toContainText("autisme");

    // Empty-state suggestions on /fr/recherche without query
    await page.goto("/fr/recherche", { waitUntil: "load" });
    await expect(page.getByText("Recherches suggérées")).toBeVisible();

    // Mobile 375px check: search lives in the menu drawer below 640px + dropdown + zero horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/fr", { waitUntil: "load" });
    await expect(header.locator(".navbar-search-btn")).toBeHidden();
    await header.locator('.mobile-menu-wrap button[aria-controls="public-mobile-menu"]').click();
    const drawer = page.getByRole("dialog");
    const mobileInput = drawer.locator("#mobile-drawer-search");
    await mobileInput.fill("autisme");
    const mobileListbox = drawer.locator('[role="listbox"]');
    await expect(mobileListbox).toBeVisible();
    await expect(mobileListbox.locator("mark").first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await saveShot(page, "search-dropdown-fr-375");

    await page.goto("/fr/recherche?q=autisme", { waitUntil: "load" });
    await expect(page.getByRole("heading", { level: 1 })).toContainText("autisme");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await saveShot(page, "search-results-fr-375");
  });

  test("ar: Arabic RTL dropdown, normalization (التوحد), keyboard nav, and /ar/recherche (desktop & mobile)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/ar", { waitUntil: "load" });
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

    const header = page.locator("header.navbar-root");
    const desktopInput = header.locator("#header-site-search");
    await page.locator("main").click({ position: { x: 40, y: 40 } });
    await page.keyboard.press("Control+k");
    await expect(desktopInput).toBeFocused();

    await desktopInput.fill("توحد");
    const listbox = header.locator('[role="listbox"]');
    await expect(listbox).toBeVisible();
    await expect(listbox.locator("mark").first()).toBeVisible();
    await saveShot(page, "search-dropdown-ar-1440");

    const viewAll = listbox.locator('a[href*="/ar/recherche?q="]');
    await expect(viewAll).toBeVisible();
    await viewAll.click();
    await expect(page).toHaveURL(/\/ar\/recherche\?q=/);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("توحد");
    await saveShot(page, "search-results-ar-1440");

    // Empty search query on /ar/recherche renders Arabic empty state + suggestions
    await page.goto("/ar/recherche?q=zzzzznomatch123", { waitUntil: "load" });
    await expect(page.getByText("لا توجد نتائج مطابقة لهذا البحث")).toBeVisible();

    // Mobile 375px Arabic RTL check
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/ar/recherche?q=%D8%AA%D9%88%D8%AD%D8%AF", { waitUntil: "load" });
    await expect(page.getByRole("heading", { level: 1 })).toContainText("توحد");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await saveShot(page, "search-results-ar-375");

    // Mobile drawer search check in AR
    await page.goto("/ar", { waitUntil: "load" });
    await header.locator('.mobile-menu-wrap button[aria-controls="public-mobile-menu"]').click();
    const drawer = page.getByRole("dialog");
    const drawerInput = drawer.locator("#mobile-drawer-search");
    await drawerInput.fill("مرافق");
    const drawerListbox = drawer.locator('[role="listbox"]');
    await expect(drawerListbox).toBeVisible();
    await expect(drawerListbox.getByRole("option").first()).toBeVisible();
    await saveShot(page, "search-dropdown-ar-375");
  });
});
