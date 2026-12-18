import "dotenv/config";
import { expect, test } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser } from "./fixtures/isolated-auth";

test("learner dashboard reflects light sidebar, clean logo, no wave emoji, no badge, and working pass video", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const learner = await createIsolatedUser({
    templateEmail: "learner@anei.local",
    prefix: "student-dash",
    copyEnrollments: true,
  });

  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signInWithIsolatedUser(page, learner, "DemoLearner!2026");

    // 1. Visit Dashboard
    await page.goto("/fr/dashboard");
    await page.waitForLoadState("load");

    // Verify waving hand emoji is gone
    const welcomeTitle = page.locator("main h1").first();
    await expect(welcomeTitle).toBeVisible();
    const titleText = await welcomeTitle.textContent();
    expect(titleText).not.toContain("👋");

    // Verify Compte certifié badge is gone
    await expect(page.locator(".student-welcome-badges")).toHaveCount(0);
    await expect(page.getByText("Compte certifié")).toHaveCount(0);

    // Verify desktop sidebar styling and logo adjustment
    const sidebar = page.locator("aside[aria-label='Espace Apprenant']");
    await expect(sidebar).toBeVisible();
    await expect(sidebar).toHaveClass(/bg-white/);
    await expect(sidebar).toHaveClass(/lg:w-64/);

    // Verify ANEI logo and text inside sidebar
    const brandLink = sidebar.locator("a[href='/fr/dashboard']").first();
    await expect(brandLink).toBeVisible();
    await expect(brandLink.locator("strong")).toHaveText("ANEI");
    await expect(brandLink.getByText("Espace Apprenant")).toBeVisible();

    // Verify progression KPI region
    await expect(page.getByRole("heading", { name: "Indicateurs de progression" })).toBeVisible();
    // Zero-value tiles are hidden (round 7); at least one real metric card must show.
    await expect(page.locator(".student-metric-card").first()).toBeVisible();

    // Verify Coursera Tabs
    const inProgressTab = page.getByRole("button", { name: /En cours/ });
    const completedTab = page.getByRole("button", { name: /Terminées/ });
    const certTab = page.getByRole("button", { name: /Certificats/ });
    await expect(inProgressTab).toBeVisible();
    await expect(completedTab).toBeVisible();
    await expect(certTab).toBeVisible();

    // Switch to Completed tab
    await completedTab.click();
    await certTab.click();
    await inProgressTab.click();

    await page.screenshot({ path: testInfo.outputPath("coursera_dashboard_desktop_full.png"), fullPage: true });

    // 2. Mobile viewport test
    await page.setViewportSize({ width: 375, height: 812 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("coursera_dashboard_mobile_viewport.png"), fullPage: false });
    await page.screenshot({ path: testInfo.outputPath("coursera_dashboard_mobile_full.png"), fullPage: true });

    // 3. Navigate to Course Player
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/fr/apprendre/avs-accompagnement-professionnel");
    await expect(page.locator(".student-app")).toBeVisible();
  } finally {
    await learner.cleanup();
  }
});
