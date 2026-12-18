import "dotenv/config";
import { expect, test } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser } from "./fixtures/isolated-auth";

test.describe("Student Mentor Banner & Clean AI Assistant QA", () => {
  test("mentor banner has anti-ai look, zero emojis, correct buttons and drawer trigger", async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    const learner = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "mentor-qa",
      copyEnrollments: true,
    });

    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await signInWithIsolatedUser(page, learner, "DemoLearner!2026");

      // Dashboard
      await page.goto("/fr/dashboard");
      await page.waitForLoadState("load");

      // 1. Verify Banner structure
      const banner = page.getByRole("region", { name: "Support pédagogique et aide" });
      await banner.scrollIntoViewIfNeeded();
      await expect(banner).toBeVisible();

      // Verify badge text
      await expect(banner.getByText("ANEI").first()).toBeVisible();
      await expect(banner.getByText("Accompagnement pédagogique & préparation à l'évaluation finale")).toBeVisible();

      // Verify NO system emojis in banner text
      const bannerText = (await banner.textContent()) ?? "";
      expect(bannerText).not.toMatch(/[\u{1F300}-\u{1F9FF}]/u);

      // Verify action buttons
      const supportBtn = banner.getByRole("link", { name: "Contacter le support" });
      await expect(supportBtn).toBeVisible();
      await expect(supportBtn).toHaveAttribute("href", "/fr/contact");

      const coursesBtn = banner.getByRole("link", { name: "Consulter mes cours" });
      await expect(coursesBtn).toBeVisible();

      // Check that floating assistant button is NOT rendered on learner dashboard
      const floatingBtn = page.getByRole("button", { name: "Assistant Pédagogique ANEI" });
      await expect(floatingBtn).toHaveCount(0);

      // Assert public assistant drawer is completely removed from the DOM
      const drawer = page.locator('[data-testid="public-assistant-drawer"]');
      await expect(drawer).toHaveCount(0);

      // 3. Mobile verification
      await page.setViewportSize({ width: 375, height: 812 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await banner.scrollIntoViewIfNeeded();
      await banner.screenshot({ path: testInfo.outputPath("student_mentor_banner_mobile.png") });
      await page.screenshot({ path: testInfo.outputPath("student_dashboard_full_mobile.png"), fullPage: true });
    } finally {
      await learner.cleanup();
    }
  });
});
