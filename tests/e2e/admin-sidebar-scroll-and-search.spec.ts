import "dotenv/config";
import { expect, test } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser } from "./fixtures/isolated-auth";

test("admin sidebar navigation groups and fixed sidebar scrolling", async ({ page }, testInfo) => {
  test.setTimeout(60000);
  const admin = await createIsolatedUser({
    templateEmail: "admin@anei.local",
    prefix: "admin-sidebar",
  });

  try {
    await signInWithIsolatedUser(page, admin, "DemoAdmin!!2026");

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/admin/orders");
    await page.waitForLoadState("load");

    // --- PART 1: AdminShell grouped navigation & active indicator ---
    const sidebar = page.locator("aside").first();
    await expect(sidebar).toBeVisible();
    const sidebarNav = sidebar.getByRole("navigation", { name: "Navigation d’administration" });
    await expect(sidebarNav).toBeVisible();
    await expect(sidebarNav.locator('a[href="/fr/admin/orders"]')).toHaveAttribute("aria-current", "page");
    await expect(sidebarNav.locator('a[href="/fr/admin/courses"]')).toBeVisible();

    const toggle = page.getByRole("button", { name: "Afficher ou masquer le menu" });
    await toggle.click();
    await expect(sidebar).toBeHidden();
    await page.keyboard.press("Control+k");
    const search = sidebar.getByRole("searchbox");
    await expect(search).toBeFocused();
    await search.fill("commandes");
    await expect(sidebarNav.getByRole("link")).toHaveCount(1);
    await search.press("Escape");
    await sidebarNav.getByRole("button", { name: "Formation", exact: true }).click();
    await expect(sidebarNav.locator('a[href="/fr/admin/courses"]')).toBeHidden();
    await sidebarNav.getByRole("button", { name: "Formation", exact: true }).click();

    // Verify internal nav can scroll independently and links remain accessible
    await expect(sidebar.getByText("ANEI Console", { exact: true })).toBeVisible();

    // --- PART 2: Fixed Sidebar & Scrolling on Long Page ---
    const initialSidebarBox = await sidebar.boundingBox();
    expect(initialSidebarBox).not.toBeNull();
    expect(initialSidebarBox!.y).toBe(0);

    const sidebarPosition = await sidebar.evaluate((el) => window.getComputedStyle(el).position);
    expect(sidebarPosition).toBe("fixed");

    await page.screenshot({ path: testInfo.outputPath("admin_fixed_sidebar_top.png"), fullPage: false });

    // Scroll down the page by 800px
    await page.evaluate(() => window.scrollTo(0, 800));
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollHeight <= window.innerHeight || window.scrollY > 0,
        ),
      )
      .toBe(true);
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );

    // Verify sidebar is STILL at viewport top 0
    const scrolledSidebarBox = await sidebar.boundingBox();
    expect(scrolledSidebarBox).not.toBeNull();
    expect(scrolledSidebarBox!.y).toBe(0);
    await expect(sidebar.getByText("ANEI Console", { exact: true })).toBeVisible();

    // Verify sticky header is also visible at top of the page
    const header = page.locator("header").first();
    await expect(header).toBeVisible();
    const headerBox = await header.boundingBox();
    expect(headerBox).not.toBeNull();
    expect(headerBox!.y).toBe(0);

    await page.screenshot({ path: testInfo.outputPath("admin_fixed_sidebar_scrolled.png"), fullPage: false });
  } finally {
    await admin.cleanup();
  }
});
