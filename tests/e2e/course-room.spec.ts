import "dotenv/config";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { createIsolatedUser, getTestDbUrl, signInWithIsolatedUser } from "./fixtures/isolated-auth";

async function removeTestPost(id: string) {
  const connectionString = getTestDbUrl();
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query("delete from course_discussion_posts where id = $1", [id]);
  } finally {
    await client.end();
  }
}

test("enrolled learner course circuit shows first name and publishes a real question", async ({ page }) => {
  test.setTimeout(90_000);
  const learner = await createIsolatedUser({
    templateEmail: "learner@anei.local",
    prefix: "course-room-qa",
    name: "Amal BenTest",
    enrollSlugs: ["fondamentaux-education-inclusive"],
  });

  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signInWithIsolatedUser(page, learner, "DemoLearner!2026");

    await page.goto("/fr/formations/fondamentaux-education-inclusive");
    const publicAccount = page.locator(".account-chip");
    await expect(publicAccount).toContainText("Amal");
    await expect(publicAccount).not.toContainText("BenTest");

    await page.goto("/fr/apprendre/fondamentaux-education-inclusive");
    await expect(page.locator(".student-app")).toBeVisible();
    await expect(page.locator(".site-header, .v5-site-footer")).toHaveCount(0);
    const learnerProfile = page.locator('header a[href="/fr/dashboard/profil"]');
    await expect(learnerProfile).toHaveAccessibleName(/Amal/);
    await expect(learnerProfile).not.toHaveAccessibleName(/BenTest/);
    await expect(page.getByRole("navigation", { name: "Sections de la formation" })).toBeVisible();
    await page.getByRole("tab", { name: "Discussion" }).click();
    await expect(page.getByRole("heading", { name: "Questions et réponses" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    const body = `Question de vérification ${Date.now()}`;
    const responsePromise = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/api/learning/courses/") && response.url().endsWith("/discussion"));
    await page.getByLabel("Votre question").fill(body);
    await page.getByRole("button", { name: "Publier la question" }).click();
    const response = await responsePromise;
    expect(response.status()).toBe(201);
    const payload = await response.json() as { id: string };
    try {
      await expect(page.getByText(body, { exact: true })).toBeVisible();
      if (process.env.ANEI_VISUAL_QA === "1") await page.screenshot({ path: "/tmp/anei-course-room-fr-desktop.png", fullPage: true });

      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/ar/apprendre/fondamentaux-education-inclusive#questions");
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.getByRole("heading", { name: "الأسئلة والإجابات" })).toBeVisible();
      await expect(page.locator(".course-top-back-btn")).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (process.env.ANEI_VISUAL_QA === "1") await page.screenshot({ path: "/tmp/anei-course-room-ar-mobile.png", fullPage: true });
    } finally {
      await removeTestPost(payload.id);
    }
  } finally {
    await learner.cleanup();
  }
});

test("enrolled learner can navigate AVS course room in French and Arabic", async ({ page }) => {
  test.setTimeout(90_000);
  const learner = await createIsolatedUser({
    templateEmail: "learner@anei.local",
    prefix: "course-room-avs",
    enrollSlugs: ["avs-accompagnement-professionnel"],
  });

  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signInWithIsolatedUser(page, learner, "DemoLearner!2026");

    // Navigate to AVS course in French
    await page.goto("/fr/apprendre/avs-accompagnement-professionnel");
    await expect(page.locator(".student-app")).toBeVisible();
    await expect(page.locator(".status-card")).toHaveCount(0);
    await expect(page.locator(".course-player-card")).toBeVisible();
    await expect(page.locator(".course-syllabus-drawer")).toBeVisible();
    await expect(page.locator(".course-syllabus-item")).toHaveCount(4);

    const outline = page.locator("#programme");
    const strip = page.locator("#overview-bar");
    const originalOutline = await outline.elementHandle();
    const originalStrip = await strip.elementHandle();
    const target = outline.locator('a.course-syllabus-item:not([aria-current]):not(.is-assessment)').first();
    const title = await target.getAttribute("title");
    await target.click();
    await expect(outline.locator('[aria-current="step"]')).toHaveAttribute("title", title!);
    await expect(page.locator(".course-lesson-heading")).toHaveText(title!);
    expect(await originalOutline!.evaluate(node => node.isConnected)).toBe(true);
    expect(await originalStrip!.evaluate(node => node.isConnected)).toBe(true);

    // Navigate to AVS course in Arabic RTL
    await page.goto("/ar/apprendre/avs-accompagnement-professionnel");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator(".student-app")).toBeVisible();
    await expect(page.locator(".status-card")).toHaveCount(0);
    await expect(page.locator(".course-player-card")).toBeVisible();
    await expect(page.locator(".course-syllabus-drawer")).toBeVisible();
  } finally {
    await learner.cleanup();
  }
});

