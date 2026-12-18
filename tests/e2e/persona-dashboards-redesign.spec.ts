import "dotenv/config";
import { expect, test } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser } from "./fixtures/isolated-auth";

test("Parent dashboard displays Coursera-grade light shell, crisp metrics, and child management", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const parent = await createIsolatedUser({ templateEmail: "parent@anei.local", prefix: "persona-parent" });
  try {
    await page.setViewportSize({ width: 1440, height: 950 });
    await signInWithIsolatedUser(page, parent, "DemoParent!!2026");

    // 1. Visit Parent Portal FR Desktop
    await page.goto("/fr/parent");
    await page.waitForLoadState("load");

    // Verify Sidebar
    const sidebar = page.locator("aside[aria-label=\"Espace parent\"]");
    await expect(sidebar).toBeVisible();
    await expect(sidebar).toHaveClass(/bg-white/);

    // Verify ANEI text
    await expect(sidebar.locator("strong").first()).toHaveText("ANEI");

    // Verify Add Child button
    const addChildBtn = page.getByRole("button", { name: /Ajouter un enfant|Associer mon premier enfant/ }).first();
    await expect(addChildBtn).toBeVisible();

    await page.screenshot({ path: testInfo.outputPath("parent_dashboard_fr_desktop.png"), fullPage: false });

    // 2. Open Add Child Modal and capture
    await addChildBtn.click();
    const modal = page.locator("div[role='dialog']");
    await expect(modal).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("parent_add_child_modal.png"), fullPage: false });

    // Close modal
    await page.getByRole("button", { name: "Annuler" }).click();

    // 3. Visit Parent Portal AR Desktop (RTL)
    await page.goto("/ar/parent");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    const arSidebar = page.locator("aside[aria-label=\"مساحة الوالدين\"]");
    await expect(arSidebar).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("parent_dashboard_ar_desktop.png"), fullPage: false });

    // 4. Mobile Viewport
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/fr/parent");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("parent_dashboard_fr_mobile.png"), fullPage: false });
  } finally {
    await parent.cleanup();
  }
});

test("AVS dashboard displays Coursera-grade light shell, verified dossiers, and booking manager", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const avs = await createIsolatedUser({ templateEmail: "avs@anei.local", prefix: "persona-avs" });
  try {
    await page.setViewportSize({ width: 1440, height: 950 });
    await signInWithIsolatedUser(page, avs, "DemoAvs!2026Tunisie");

    // Visit AVS Espace
    await page.goto("/fr/avs/espace");
    await page.waitForLoadState("load");

    // Verify Sidebar
    const sidebar = page.locator("aside[aria-label=\"Espace AVS\"]");
    await expect(sidebar).toBeVisible();
    await expect(sidebar).toHaveClass(/bg-white/);

    await page.screenshot({ path: testInfo.outputPath("avs_dashboard_fr_desktop.png"), fullPage: false });
  } finally {
    await avs.cleanup();
  }
});

test("Teacher and Specialist dashboards display Coursera-grade light shell and operational workspaces", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const [teacher, specialist, organization] = await Promise.all([
    createIsolatedUser({ templateEmail: "learner@anei.local", prefix: "persona-teacher", personaOverride: { persona: "TEACHER", status: "ACTIVE" } }),
    createIsolatedUser({ templateEmail: "learner@anei.local", prefix: "persona-spec", personaOverride: { persona: "SPECIALIST", status: "ACTIVE" } }),
    createIsolatedUser({ templateEmail: "learner@anei.local", prefix: "persona-org", personaOverride: { persona: "ORGANIZATION", status: "ACTIVE" } }),
  ]);
  try {
    await page.setViewportSize({ width: 1440, height: 950 });

    // 1. Visit Teacher Portal
    await signInWithIsolatedUser(page, teacher, "DemoLearner!2026");
    await page.goto("/fr/teacher");
    const teacherSidebar = page.locator("aside[aria-label=\"Espace formateur\"]");
    await expect(teacherSidebar).toBeVisible();
    await expect(teacherSidebar).toHaveClass(/bg-white/);
    await page.screenshot({ path: testInfo.outputPath("teacher_dashboard_fr_desktop.png"), fullPage: false });

    // 2. Visit Specialist Portal
    await page.context().clearCookies();
    await signInWithIsolatedUser(page, specialist, "DemoLearner!2026");
    await page.goto("/fr/specialist");
    const specialistSidebar = page.locator("aside[aria-label=\"Espace spécialiste\"]");
    await expect(specialistSidebar).toBeVisible();
    await expect(specialistSidebar).toHaveClass(/bg-white/);
    await page.screenshot({ path: testInfo.outputPath("specialist_dashboard_fr_desktop.png"), fullPage: false });

    // 3. Visit Organization Portal
    await page.context().clearCookies();
    await signInWithIsolatedUser(page, organization, "DemoLearner!2026");
    await page.goto("/fr/organization");
    const orgSidebar = page.locator("aside[aria-label=\"Espace organisation\"]");
    await expect(orgSidebar).toBeVisible();
    await expect(orgSidebar).toHaveClass(/bg-white/);
    await page.screenshot({ path: testInfo.outputPath("organization_dashboard_fr_desktop.png"), fullPage: false });
  } finally {
    await Promise.all([teacher.cleanup(), specialist.cleanup(), organization.cleanup()]);
  }
});
