import "dotenv/config";
import { execFileSync } from "node:child_process";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { Client } from "pg";
import { seedAutismData } from "../../scripts/seed-autism-course";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  type IsolatedUser,
} from "./fixtures/isolated-auth";

async function dispatchTouchSwipe(
  page: Page,
  target: Locator,
  deltaX: number,
  deltaY = 0,
  steps = 8,
) {
  await target.waitFor({ state: "visible" });
  const box = await target.boundingBox();
  if (!box) throw new Error("Missing boundingBox for swipe target");
  const startX = box.x + box.width * (deltaX < 0 ? 0.78 : 0.22);
  const startY = box.y + Math.min(box.height * 0.5, 160);

  await target.evaluate(
    (el, params) => {
      const { sx, sy, dx, dy, numSteps } = params;
      const fire = (type: string, x: number, y: number) => {
        el.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: 42,
            pointerType: "touch",
            isPrimary: true,
            clientX: x,
            clientY: y,
            buttons: type === "pointerup" ? 0 : 1,
          }),
        );
      };
      fire("pointerdown", sx, sy);
      for (let i = 1; i <= numSteps; i++) {
        const t = i / numSteps;
        fire("pointermove", sx + dx * t, sy + dy * t);
      }
      fire("pointerup", sx + dx, sy + dy);
    },
    { sx: startX, sy: startY, dx: deltaX, dy: deltaY, numSteps: steps },
  );
}

test.describe.serial("Lesson Stage Switcher (Video -> Flashcards -> Quiz)", () => {
  let learner: IsolatedUser | null = null;

  test.beforeAll(async () => {
    const dbUrl = getTestDbUrl();
    const client = new Client({ connectionString: dbUrl });
    await client.connect();
    try {
      await client.query(`SELECT pg_advisory_lock(884422)`);
      const res = await client.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
         FROM lesson_flashcards lf
         JOIN lessons l ON l.id = lf.lesson_id
         JOIN courses c ON c.id = l.course_id
         WHERE c.slug = 'trouble-spectre-autisme-accompagnement-scolaire'`,
      );
      const needsUpgradeSeed = Number(res.rows[0]?.cnt ?? "0") === 0;
      if (needsUpgradeSeed) {
        await seedAutismData(dbUrl);
        execFileSync("npx", ["tsx", "--conditions=react-server", "scripts/seed-learning-upgrade.ts"], {
          stdio: "inherit",
          env: { ...process.env, DATABASE_URL: dbUrl },
        });
      }
    } finally {
      await client.query(`SELECT pg_advisory_unlock(884422)`).catch(() => undefined);
      await client.end();
    }

    learner = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "stage-switcher",
      enrollSlugs: [
        "trouble-spectre-autisme-accompagnement-scolaire",
        "fondamentaux-education-inclusive",
      ],
    });
  });

  test.afterAll(async () => {
    await learner?.cleanup();
  });

  test("Desktop 1440px & Tablet 768px: 3-step tablist, video ended prompt, skip to flashcards, fullscreen, quiz without scrolling, deep links, keyboard & reduced motion", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInWithIsolatedUser(page, learner!, "DemoLearner!2026");

    // 1. Lesson without flashcards or quiz hides those tabs & panels
    await page.goto("/fr/apprendre/fondamentaux-education-inclusive");
    const singleTablist = page.getByRole("tablist", { name: "Étapes de la leçon" });
    await expect(singleTablist.getByRole("tab")).toHaveCount(1);
    await expect(singleTablist.getByRole("tab", { name: /Regarder la vidéo/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.locator("#lesson-recall")).toHaveCount(0);
    await expect(page.locator("#validation-quiz")).toHaveCount(0);

    // 2. Lesson with Video + Flashcards + Quiz
    await page.goto("/fr/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
    const tablist = page.getByRole("tablist", { name: "Étapes de la leçon" });
    const tabs = tablist.getByRole("tab");
    await expect(tabs).toHaveCount(3);
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");

    // Record stage viewport height to verify zero layout shift across stages
    const viewport = page.locator(".lesson-stage-viewport");
    const initialBox = await viewport.boundingBox();
    expect(initialBox).not.toBeNull();

    // Transcript, notes, and takeaways remain below the stage
    const stageBottom = initialBox!.y + initialBox!.height;
    const transcriptBox = await page.locator("#transcript").boundingBox();
    expect(transcriptBox!.y).toBeGreaterThan(stageBottom);

    // Video ended shows clear prompt without auto-jumping
    await expect
      .poll(() =>
        page
          .locator("#lesson-video video")
          .evaluate(
            (el) =>
              (el as HTMLVideoElement).readyState > 0 &&
              Object.keys(el).some((k) => k.startsWith("__reactProps")),
          ),
      )
      .toBe(true);
    await page.locator("#lesson-video video").evaluate((el) => {
      el.dispatchEvent(new Event("ended"));
    });
    const endedPrompt = page.getByTestId("video-ended-next-prompt");
    await expect(endedPrompt).toBeVisible();
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");

    // Click "Continuer vers les cartes" -> moves to Flashcards
    await endedPrompt.getByRole("button", { name: /Continuer vers les cartes/ }).click();
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");

    // Switch back to Video via tab, then verify "Passer la vidéo" moves to Flashcards
    await tabs.nth(0).click();
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "Passer la vidéo", exact: true }).click();
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");

    // Verify zero layout shift height on Recall stage
    const recallBox = await viewport.boundingBox();
    expect(Math.abs(recallBox!.height - initialBox!.height)).toBeLessThanOrEqual(2);

    // Flashcards: progress "1 / 5", Space to flip, Next card -> "2 / 5"
    await expect(page.locator("#lesson-recall .lesson-recall-step")).toHaveText("1 / 5");
    const flipBtn = page.locator("#lesson-recall [data-recall-flip]").first();
    await flipBtn.focus();
    await page.keyboard.press("Space");
    await expect(flipBtn).toHaveAttribute("aria-pressed", "true");

    // Fullscreen opens with CSS fallback when requestFullscreen is unavailable, Space flips, ArrowRight advances, Escape closes
    await page.evaluate(() => {
      Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
        value: undefined,
        configurable: true,
      });
    });
    const fsToggle = page.locator("[data-recall-fullscreen-toggle]");
    await fsToggle.click();
    await expect(page.locator("#lesson-recall")).toHaveAttribute("data-fullscreen", "true");
    await expect(page.locator("#lesson-recall")).toHaveClass(/is-fullscreen/);

    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#lesson-recall .lesson-recall-step")).toHaveText("2 / 5");
    await page.keyboard.press("Space");
    await expect(page.locator("#lesson-recall [data-recall-flip]").first()).toHaveAttribute("aria-pressed", "true");

    await page.keyboard.press("Escape");
    await expect(page.locator("#lesson-recall")).toHaveAttribute("data-fullscreen", "false");
    await expect(fsToggle).toBeFocused();

    // "Passer au quiz" reaches Quiz panel without needing to scroll down the page
    await page.locator("#lesson-recall .lesson-recall-quiz-link").click();
    await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#validation-quiz")).toBeVisible();
    const quizBox = await viewport.boundingBox();
    expect(Math.abs(quizBox!.height - initialBox!.height)).toBeLessThanOrEqual(2);
    const quizHeadingBox = await page.locator("#course-validation-quiz-title").boundingBox();
    expect(quizHeadingBox && quizHeadingBox.y < 900).toBeTruthy();

    // Keyboard-only stage navigation via tablist ArrowLeft / ArrowRight & stage prev/next buttons
    await tabs.nth(2).focus();
    await page.keyboard.press("ArrowLeft");
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowLeft");
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    await page.locator('[data-stage-nav="next"]').click();
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");

    // Deep link #validation-quiz opens Quiz panel directly
    await page.goto("/fr/apprendre/trouble-spectre-autisme-accompagnement-scolaire#validation-quiz");
    await expect(
      page.getByRole("tablist", { name: "Étapes de la leçon" }).getByRole("tab").nth(2),
    ).toHaveAttribute("aria-selected", "true");

    // Tablet 768px & Reduced motion check
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 768, height: 900 });
    const trackTransition = await page
      .locator(".lesson-stage-track")
      .evaluate((el) => Number.parseFloat(getComputedStyle(el).transitionDuration));
    expect(trackTransition).toBeLessThanOrEqual(0.001);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
  });

  test("Mobile 375px touch swipe & Arabic RTL mirroring", async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      hasTouch: true,
    });
    const page = await context.newPage();

    try {
      await signInWithIsolatedUser(page, learner!, "DemoLearner!2026");

      // 1. French LTR mobile swipe
      await page.goto("/fr/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
      const viewport = page.locator(".lesson-stage-viewport");
      const stageShell = page.locator(".lesson-stage-shell");
      await expect(stageShell).toHaveAttribute("data-active-stage", "video");

      // Vertical scroll gesture must NOT switch stage
      await dispatchTouchSwipe(page, viewport, 8, -120);
      await expect(stageShell).toHaveAttribute("data-active-stage", "video");

      // Horizontal swipe left -> Flashcards
      await dispatchTouchSwipe(page, viewport, -180, 0);
      await expect(stageShell).toHaveAttribute("data-active-stage", "recall");
      await expect(page.locator("#lesson-recall .lesson-recall-step")).toHaveText("1 / 5");

      // Swipe left on card area -> advances to card 2 / 5
      await dispatchTouchSwipe(page, page.locator("[data-recall-swipe-area]"), -160, 0);
      await expect(page.locator("#lesson-recall .lesson-recall-step")).toHaveText("2 / 5");

      // Swipe left on stage header/nav area -> Quiz
      await dispatchTouchSwipe(page, page.locator("#lesson-recall .lesson-recall-head"), -180, 0);
      await expect(stageShell).toHaveAttribute("data-active-stage", "quiz");
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);

      // 2. Arabic RTL mobile swipe & order mirroring
      await page.goto("/ar/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

      const arTablist = page.getByRole("tablist", { name: "خطوات الدرس" });
      const arTabs = arTablist.getByRole("tab");
      await expect(arTabs).toHaveCount(3);
      const tabBoxes = await Promise.all([
        arTabs.nth(0).boundingBox(),
        arTabs.nth(1).boundingBox(),
        arTabs.nth(2).boundingBox(),
      ]);
      // RTL tab order: step 1 is furthest right, step 3 is furthest left
      expect(tabBoxes[0]!.x).toBeGreaterThan(tabBoxes[1]!.x);
      expect(tabBoxes[1]!.x).toBeGreaterThan(tabBoxes[2]!.x);

      // RTL swipe RIGHT -> Flashcards
      await dispatchTouchSwipe(page, viewport, 180, 0);
      await expect(stageShell).toHaveAttribute("data-active-stage", "recall");
      await expect(page.locator("#lesson-recall .lesson-recall-step")).toHaveText("1 / 5");

      // RTL swipe RIGHT on card -> card 2 / 5
      await dispatchTouchSwipe(page, page.locator("[data-recall-swipe-area]"), 160, 0);
      await expect(page.locator("#lesson-recall .lesson-recall-step")).toHaveText("2 / 5");

      // RTL swipe RIGHT on header -> Quiz
      await dispatchTouchSwipe(page, page.locator("#lesson-recall .lesson-recall-head"), 180, 0);
      await expect(stageShell).toHaveAttribute("data-active-stage", "quiz");

      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);
    } finally {
      await context.close();
    }
  });
});
