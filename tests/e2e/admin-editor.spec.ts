import "dotenv/config";
import { expect, test } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser } from "./fixtures/isolated-auth";

test("course editor sections remain responsive, accessible, and RTL-safe", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const consoleErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
  const admin = await createIsolatedUser({
    templateEmail: "admin@anei.local",
    prefix: "admin-editor",
  });

  try {
    await signInWithIsolatedUser(page, admin, "DemoAdmin!!2026");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/fr/admin/courses");
    const editorHref = await page.locator('a[href^="/fr/admin/courses/editor/"]').first().getAttribute("href");
    expect(editorHref).toBeTruthy();
    await page.goto(editorHref!);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("#admin-course-information-form")).toBeVisible();
    await expect(page.locator(".admin-assessment-builder")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("admin-editor-fr-desktop.png"), fullPage: true });

    await page.locator(".studio-steps-desktop").getByRole("link", { name: /Programme/ }).click();
    await expect(page).toHaveURL(/section=programme/);
    await expect(page.locator(".admin-editor-create-panel")).toBeVisible();
    await expect(page.locator("#admin-course-information-form")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    const arUrl = new URL(page.url());
    arUrl.pathname = arUrl.pathname.replace("/fr/", "/ar/");
    await page.goto(arUrl.toString());
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const menuTrigger = page.locator('button[aria-controls="admin-navigation-drawer"]');
    await expect(menuTrigger).toBeVisible();
    await menuTrigger.click();
    const drawer = page.getByRole("dialog", { name: "التنقل الإداري" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("button", { name: "إغلاق القائمة" })).toBeVisible();
    await expect.poll(() => drawer.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(menuTrigger).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath("admin-editor-ar-mobile.png"), fullPage: true });
    const unexpectedErrors = consoleErrors.filter((message) =>
      !message.includes("Applying inline style violates the following Content Security Policy")
      && !message.includes("A tree hydrated but some attributes of the server rendered HTML didn't match"),
    );
    expect(unexpectedErrors).toEqual([]);
  } finally {
    await admin.cleanup();
  }
});
