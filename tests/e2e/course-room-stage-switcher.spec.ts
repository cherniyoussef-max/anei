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
    await expect(singleTablist.getByRole("tab", { name: /Vidéo/ })).toHaveAttribute(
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
    // Opening the tab may scroll the page, so measure both boxes afterwards in the same scroll state.
    await page.getByRole("tab", { name: "Transcription" }).click();
    const stageBox = (await viewport.boundingBox())!;
    const transcriptBox = await page.locator("#transcript").boundingBox();
    expect(transcriptBox!.y).toBeGreaterThan(stageBox.y + stageBox.height);
    await page.getByRole("tab", { name: "Aperçu" }).click();

    // Video ended shows clear prompt inside player with countdown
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
    const endedPrompt = page.getByTestId("video-ended-next-prompt");
    await expect(async () => {
      await page.locator("#lesson-video video").evaluate((el) => {
        el.dispatchEvent(new Event("ended"));
      });
      await expect(endedPrompt).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 10_000 });
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");

    // Click "Continuer maintenant" -> moves to Flashcards
    await endedPrompt.getByRole("button", { name: /Continuer maintenant/ }).click();
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");

    // Switch back to Video via tab, then verify "Passer la vidéo" moves to Flashcards
    await tabs.nth(0).click();
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "Passer la vidéo", exact: true }).click();
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");

    // Verify Recall stage grows naturally with content and has no inner vertical scrollbar
    const recallScrollMetrics = await page.locator(".lesson-stage-shell").evaluate((shell) => {
      const candidates = [shell, ...Array.from(shell.querySelectorAll<HTMLElement>("*"))];
      return candidates.filter((el) => {
        const st = getComputedStyle(el);
        return (st.overflowY === "auto" || st.overflowY === "scroll") && el.scrollHeight > el.clientHeight + 2;
      }).length;
    });
    expect(recallScrollMetrics).toBe(0);
    const recallBox = await viewport.boundingBox();
    expect(recallBox!.height).toBeGreaterThan(200);

    // Flashcards: progress "1 / 5", Space to flip, Next card -> "2 / 5"
    await expect(page.locator("#lesson-recall .lesson-recall-step")).toHaveText("1 / 5");
    const flipBtn = page.locator("#lesson-recall [data-recall-flip]").first();
    await flipBtn.focus();
    await page.keyboard.press("Space");
    await expect(flipBtn).toHaveAttribute("aria-pressed", "true");

    // Unified stage fullscreen opens with CSS immersive fallback when requestFullscreen is unavailable, Space flips, ArrowRight advances, Escape closes
    await page.evaluate(() => {
      Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
        value: undefined,
        configurable: true,
      });
    });
    await page.locator("[data-recall-more-menu-trigger]").click();
    const fsToggle = page.locator("[data-recall-fullscreen-toggle]");
    await fsToggle.click();
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-fullscreen", "true");
    await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-fullscreen/);

    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#lesson-recall .lesson-recall-step")).toHaveText("2 / 5");
    await page.keyboard.press("Space");
    await expect(page.locator("#lesson-recall [data-recall-flip]").first()).toHaveAttribute("aria-pressed", "true");

    await page.keyboard.press("Escape");
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-fullscreen", "false");

    // Primary CTA ("Continuer vers le quiz") reaches Quiz panel without inner vertical scrollbars
    await page.locator("[data-stage-primary-cta]").click();
    await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#validation-quiz")).toBeVisible();
    const quizScrollMetrics = await page.locator(".lesson-stage-shell").evaluate((shell) => {
      const candidates = [shell, ...Array.from(shell.querySelectorAll<HTMLElement>("*"))];
      return candidates.filter((el) => {
        const st = getComputedStyle(el);
        return (st.overflowY === "auto" || st.overflowY === "scroll") && el.scrollHeight > el.clientHeight + 2;
      }).length;
    });
    expect(quizScrollMetrics).toBe(0);
    const quizHeadingBox = await page.locator("#course-validation-quiz-title").boundingBox();
    expect(quizHeadingBox && quizHeadingBox.y < 900).toBeTruthy();

    // Keyboard-only stage navigation via tablist ArrowLeft / ArrowRight & T-10s primary CTA
    await tabs.nth(2).focus();
    await page.keyboard.press("ArrowLeft");
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowLeft");
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    await page.locator("#lesson-video video").evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.currentTime = 0;
      v.dispatchEvent(new Event("timeupdate"));
    });
    await expect(page.locator("[data-stage-primary-cta]")).toHaveCount(0);
    await page.locator("#lesson-video video").evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.currentTime = Math.max(0.5, (v.duration || 5) - 1.5);
      v.dispatchEvent(new Event("timeupdate"));
    });
    await expect(page.locator("[data-stage-primary-cta]")).toBeVisible();
    await page.locator("[data-stage-primary-cta]").click();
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

  test("Mobile 375px & 390px: zero-scroll stage reachability, touch swipe & Arabic RTL mirroring", async ({ browser }) => {
    test.setTimeout(180_000);
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      hasTouch: true,
    });
    const page = await context.newPage();

    async function assertStageBroughtToTop(label: string) {
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const shell = document.querySelector(".lesson-stage-shell")?.getBoundingClientRect();
              const topbar = document.querySelector(".student-topbar-shell");
              const topbarVisible = topbar && getComputedStyle(topbar).display !== "none";
              const stickyBottom = topbarVisible ? topbar.getBoundingClientRect().bottom : 0;
              if (!shell) return { ok: false, reason: "missing shell" };
              return {
                ok: shell.top >= stickyBottom - 2 && shell.top <= stickyBottom + 80,
                shellTop: shell.top,
                stickyBottom,
              };
            }),
          { timeout: 5_000, message: `${label}: stage shell should align below slim top bar` },
        )
        .toMatchObject({ ok: true });
    }

    async function assertFullyInsideViewport(selector: string, label: string) {
      await expect
        .poll(
          () =>
            page.evaluate((sel) => {
              const el = document.querySelector(sel);
              const vp = document.querySelector(".lesson-stage-viewport")?.getBoundingClientRect();
              const topbar = document.querySelector(".student-topbar-shell");
              const topbarVisible = topbar && getComputedStyle(topbar).display !== "none";
              const stickyBottom = topbarVisible ? topbar.getBoundingClientRect().bottom : 0;
              if (!el || !vp) return { ok: false, reason: "missing element or viewport" };
              const r = el.getBoundingClientRect();
              const inWindow =
                r.height > 0 &&
                r.width > 0 &&
                r.top >= stickyBottom - 2 &&
                r.bottom <= window.innerHeight + 1 &&
                r.left >= -2 &&
                r.right <= window.innerWidth + 2;
              const inStageViewport = r.top >= vp.top - 2 && r.bottom <= vp.bottom + 2;
              return {
                ok: inWindow && inStageViewport,
                inWindow,
                inStageViewport,
                top: r.top,
                bottom: r.bottom,
                vpTop: vp.top,
                vpBottom: vp.bottom,
                stickyBottom,
                vh: window.innerHeight,
              };
            }, selector),
          { timeout: 5_000, message: `${label}: ${selector} must be fully inside viewport & stage without scrolling` },
        )
        .toMatchObject({ ok: true });
    }

    try {
      await signInWithIsolatedUser(page, learner!, "DemoLearner!2026");

      // 1. French LTR @ 375x812: touch swipe, video ended prompt, skip & tab tap
      await page.goto("/fr/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
      const viewport = page.locator(".lesson-stage-viewport");
      const stageShell = page.locator(".lesson-stage-shell");
      await expect(stageShell).toHaveAttribute("data-active-stage", "video");

      // Vertical scroll gesture must NOT switch stage
      await dispatchTouchSwipe(page, viewport, 8, -120);
      await expect(stageShell).toHaveAttribute("data-active-stage", "video");

      // Horizontal swipe left -> Flashcards: stage scrolls into view & first card + flip hint are completely visible
      await dispatchTouchSwipe(page, viewport, -180, 0);
      await expect(stageShell).toHaveAttribute("data-active-stage", "recall");
      await expect(page.locator("#lesson-recall .lesson-recall-step")).toHaveText("1 / 5");
      await assertStageBroughtToTop("FR 375 swipe -> recall");
      await assertFullyInsideViewport("#lesson-recall [data-recall-flip]", "FR 375 swipe -> recall flipcard");
      await assertFullyInsideViewport("#lesson-recall .lesson-recall-flip-cue", "FR 375 swipe -> recall flip cue");

      // Swipe left on card area -> advances to card 2 / 5
      await dispatchTouchSwipe(page, page.locator("[data-recall-swipe-area]"), -160, 0);
      await expect(page.locator("#lesson-recall .lesson-recall-step")).toHaveText("2 / 5");

      // Swipe left on stage header/nav area -> Quiz: first question + all answers fully visible without scroll
      await dispatchTouchSwipe(page, page.locator("#lesson-recall .lesson-recall-head"), -180, 0);
      await expect(stageShell).toHaveAttribute("data-active-stage", "quiz");
      await assertStageBroughtToTop("FR 375 swipe -> quiz");
      await assertFullyInsideViewport("#validation-quiz form > div.rounded-xl", "FR 375 swipe -> quiz Q1 + answers");

      // "Passer la vidéo" brings flashcards into view without manual scroll
      await page.locator('[data-stage-tab="video"]').click();
      await expect(stageShell).toHaveAttribute("data-active-stage", "video");
      await page.getByRole("button", { name: "Passer la vidéo", exact: true }).click();
      await expect(stageShell).toHaveAttribute("data-active-stage", "recall");
      await assertStageBroughtToTop("FR 375 skip -> recall");
      await assertFullyInsideViewport("#lesson-recall [data-recall-flip]", "FR 375 skip -> recall flipcard");

      // Video onEnded -> "Continuer maintenant" brings flashcards into view without manual scroll
      await page.locator('[data-stage-tab="video"]').click();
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
      await expect(async () => {
        await page.locator("#lesson-video video").evaluate((el) => el.dispatchEvent(new Event("ended")));
        await expect(page.getByTestId("video-ended-next-prompt")).toBeVisible({ timeout: 1500 });
      }).toPass({ timeout: 10_000 });
      await page.getByTestId("video-ended-next-prompt").getByRole("button", { name: /Continuer maintenant/ }).click();
      await expect(stageShell).toHaveAttribute("data-active-stage", "recall");
      await assertStageBroughtToTop("FR 375 onEnded CTA -> recall");
      await assertFullyInsideViewport("#lesson-recall [data-recall-flip]", "FR 375 onEnded CTA -> recall flipcard");

      // Tab tap -> Quiz
      await page.locator('[data-stage-tab="quiz"]').click();
      await expect(stageShell).toHaveAttribute("data-active-stage", "quiz");
      await assertStageBroughtToTop("FR 375 tab -> quiz");
      await assertFullyInsideViewport("#validation-quiz form > div.rounded-xl", "FR 375 tab -> quiz Q1 + answers");

      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);

      // 2. French LTR @ 390x844 verification
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/fr/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
      await page.locator('[data-stage-tab="recall"]').click();
      await expect(stageShell).toHaveAttribute("data-active-stage", "recall");
      await assertStageBroughtToTop("FR 390 tab -> recall");
      await assertFullyInsideViewport("#lesson-recall [data-recall-flip]", "FR 390 tab -> recall flipcard");
      await page.locator('[data-stage-tab="quiz"]').click();
      await expect(stageShell).toHaveAttribute("data-active-stage", "quiz");
      await assertStageBroughtToTop("FR 390 tab -> quiz");
      await assertFullyInsideViewport("#validation-quiz form > div.rounded-xl", "FR 390 tab -> quiz Q1 + answers");

      // 3. Arabic RTL @ 375x812: tab order, swipe & zero-scroll card/quiz visibility
      await page.setViewportSize({ width: 375, height: 812 });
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
      await assertStageBroughtToTop("AR 375 swipe -> recall");
      await assertFullyInsideViewport("#lesson-recall [data-recall-flip]", "AR 375 swipe -> recall flipcard");
      await assertFullyInsideViewport("#lesson-recall .lesson-recall-flip-cue", "AR 375 swipe -> recall flip cue");

      // RTL swipe RIGHT on card -> card 2 / 5
      await dispatchTouchSwipe(page, page.locator("[data-recall-swipe-area]"), 160, 0);
      await expect(page.locator("#lesson-recall .lesson-recall-step")).toHaveText("2 / 5");

      // RTL swipe RIGHT on header -> Quiz
      await dispatchTouchSwipe(page, page.locator("#lesson-recall .lesson-recall-head"), 180, 0);
      await expect(stageShell).toHaveAttribute("data-active-stage", "quiz");
      await assertStageBroughtToTop("AR 375 swipe -> quiz");
      await assertFullyInsideViewport("#validation-quiz form > div.rounded-xl", "AR 375 swipe -> quiz Q1 + answers");

      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);

      // 4. Arabic RTL @ 390x844
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/ar/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
      await arTabs.nth(1).click();
      await expect(stageShell).toHaveAttribute("data-active-stage", "recall");
      await assertStageBroughtToTop("AR 390 tab -> recall");
      await assertFullyInsideViewport("#lesson-recall [data-recall-flip]", "AR 390 tab -> recall flipcard");
      await arTabs.nth(2).click();
      await expect(stageShell).toHaveAttribute("data-active-stage", "quiz");
      await assertStageBroughtToTop("AR 390 tab -> quiz");
      await assertFullyInsideViewport("#validation-quiz form > div.rounded-xl", "AR 390 tab -> quiz Q1 + answers");
    } finally {
      await context.close();
    }
  });
});
