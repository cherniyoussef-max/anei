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
  target: Locator,
  deltaX: number,
  deltaY = 0,
  steps = 8,
  startYFraction = 0.5,
) {
  await target.waitFor({ state: "visible" });
  const box = await target.boundingBox();
  if (!box) throw new Error("Missing boundingBox for swipe target");
  const startX =
    deltaX !== 0
      ? box.x + box.width * (deltaX < 0 ? 0.78 : 0.22)
      : box.x + box.width * 0.5;
  const startY = box.y + box.height * startYFraction;

  await target.evaluate(
    (el, params) => {
      const { sx, sy, dx, dy, numSteps } = params;
      const fire = (type: string, x: number, y: number) => {
        el.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: 55,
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

async function countStageInnerVerticalScrollbars(page: Page): Promise<number> {
  return page.locator(".lesson-stage-shell").evaluate((shell) => {
    const elements = [shell, ...Array.from(shell.querySelectorAll<HTMLElement>("*"))];
    return elements.filter((el) => {
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") return false;
      const isScrollable = st.overflowY === "auto" || st.overflowY === "scroll";
      return isScrollable && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2;
    }).length;
  });
}

async function assertTabsSingleLineAndNoExtraBadge(page: Page) {
  const counts = await page.locator(".course-lesson-tab-count").count();
  expect(counts).toBe(0);

  await expect(page.locator("[data-stage-tab]").first()).toBeVisible();
  await expect
    .poll(async () => {
      const tabMetrics = await page.locator("[data-stage-tab]").evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height };
        }),
      );
      if (tabMetrics.length < 2) return { ok: false, reason: "fewer than 2 tabs" };
      const firstY = tabMetrics[0].y;
      const singleLine = tabMetrics.every(
        (m) => Math.abs(m.y - firstY) <= 3 && m.h > 20 && m.h <= 56 && m.w > 40,
      );
      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      return { ok: singleLine && !hasOverflow, tabMetrics, hasOverflow };
    })
    .toMatchObject({ ok: true });
}

test.describe.serial("Lesson Player Round 3 Ergonomics & Arabic RTL", () => {
  let desktopLearner: IsolatedUser | null = null;
  let mobileLearner: IsolatedUser | null = null;

  test.beforeAll(async () => {
    const dbUrl = getTestDbUrl();
    const client = new Client({ connectionString: dbUrl });
    await client.connect();
    try {
      await client.query(`SELECT pg_advisory_lock(884433)`);
      const res = await client.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
         FROM lesson_flashcards lf
         JOIN lessons l ON l.id = lf.lesson_id
         JOIN courses c ON c.id = l.course_id
         WHERE c.slug = 'trouble-spectre-autisme-accompagnement-scolaire'`,
      );
      if (Number(res.rows[0]?.cnt ?? "0") === 0) {
        await seedAutismData(dbUrl);
        execFileSync("npx", ["tsx", "--conditions=react-server", "scripts/seed-learning-upgrade.ts"], {
          stdio: "inherit",
          env: { ...process.env, DATABASE_URL: dbUrl },
        });
      }
    } finally {
      await client.query(`SELECT pg_advisory_unlock(884433)`).catch(() => undefined);
      await client.end();
    }

    desktopLearner = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "player-r3-desk",
      enrollSlugs: [
        "trouble-spectre-autisme-accompagnement-scolaire",
        "fondamentaux-education-inclusive",
      ],
    });
    mobileLearner = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "player-r3-mob",
      enrollSlugs: [
        "trouble-spectre-autisme-accompagnement-scolaire",
        "fondamentaux-education-inclusive",
      ],
    });
  });

  test.afterAll(async () => {
    await desktopLearner?.cleanup();
    await mobileLearner?.cleanup();
  });

  test("Desktop 1024-1920 FR: unclipped video & stages, zero inner scrollbars, true fullscreen with 3s overlay auto-hide, interactive chapter popover & next-lesson preview", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Desktop/laptop viewport suite runs on Chromium project");
    test.setTimeout(60_000);

    await signInWithIsolatedUser(page, desktopLearner!, "DemoLearner!2026");

    // Disable native requestFullscreen so we deterministically verify CSS immersive fullscreen
    await page.addInitScript(() => {
      Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
        value: undefined,
        configurable: true,
      });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.install();
    await page.clock.resume();
    await page.goto("/fr/apprendre/trouble-spectre-autisme-accompagnement-scolaire");

    const shell = page.locator(".lesson-stage-shell");
    const videoEl = page.locator("#lesson-video video");
    await expect(videoEl).toBeVisible();

    // Wait for metadata and React hydration so player timeline chapters & controls initialize
    await expect
      .poll(() =>
        videoEl.evaluate(
          (el) =>
            (el as HTMLVideoElement).readyState > 0 &&
            Object.keys(el).some((k) => k.startsWith("__reactProps")),
        ),
      )
      .toBe(true);

    // 1. Laptop viewports (1024, 1280, 1440, 1920): video fully visible inside viewport & 0 inner scrollbars
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1280, height: 760 },
      { width: 1024, height: 768 },
      { width: 1920, height: 1080 },
    ]) {
      await page.setViewportSize(vp);
      const vBox = await videoEl.boundingBox();
      expect(vBox).not.toBeNull();
      expect(vBox!.y).toBeGreaterThanOrEqual(0);
      expect(vBox!.y + vBox!.height).toBeLessThanOrEqual(vp.height);
      expect(await countStageInnerVerticalScrollbars(page)).toBe(0);
      const horizOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(horizOverflow).toBe(false);
    }

    await page.setViewportSize({ width: 1440, height: 900 });

    // No tab count badge and mini-progress bar starts at 1/3
    await assertTabsSingleLineAndNoExtraBadge(page);
    const miniBar = page.getByTestId("lesson-stage-mini-progress");
    await expect(miniBar).toBeVisible();
    const initialFillWidth = await miniBar
      .locator(".lesson-stage-mini-progress-fill")
      .evaluate((el) => parseFloat(getComputedStyle(el).width));

    // Pause video cleanly to verify paused UI & interactive chapter popover
    await videoEl.evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.pause();
      v.currentTime = 0;
    });

    // 2. Interactive timeline chapter mark shows title + timestamp popover on hover/focus
    const firstChapterMark = page.locator(".lesson-timeline-chapter").first();
    await expect(firstChapterMark).toBeVisible();
    await firstChapterMark.focus();
    const tooltip = page.getByTestId("video-timeline-tooltip");
    await expect(tooltip).toBeVisible();
    await expect(tooltip.locator(".lesson-timeline-tooltip-time")).toContainText("0:00");

    // Visible -10 / +10 HUD buttons exist and are usable
    await expect(page.locator("[data-player-seek-back]")).toBeVisible();
    await expect(page.locator("[data-player-seek-forward]")).toBeVisible();

    // 3. Enter fullscreen -> <video> bounding box >= 95% of viewport
    await page.locator("[data-player-fullscreen-toggle]").click();
    await expect(shell).toHaveAttribute("data-fullscreen", "true");
    await expect(shell).toHaveClass(/is-fullscreen/);

    const fsVideoBox = await videoEl.boundingBox();
    expect(fsVideoBox).not.toBeNull();
    expect(fsVideoBox!.width).toBeGreaterThanOrEqual(1440 * 0.95);
    expect(fsVideoBox!.height).toBeGreaterThanOrEqual(900 * 0.95);

    // Move focus off overlay so keyboard focus lock doesn't hold overlay open
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.mouse.move(720, 450);

    // Loop playback briefly so 5s demo video plays past 3.2s without prematurely ending
    await videoEl.evaluate(async (el) => {
      const v = el as HTMLVideoElement;
      v.loop = true;
      v.muted = true;
      await v.play();
    });

    // Entry shows lesson title + chapter intro for 3s, then hides everything (video-only)
    await expect(page.getByTestId("fs-intro-banner")).toBeVisible();
    await expect(shell).toHaveClass(/is-overlay-hidden/);
    await expect
      .poll(
        async () => ({
          introCount: await page.getByTestId("fs-intro-banner").count(),
          hiddenClass: await shell.evaluate((el) => el.classList.contains("is-overlay-hidden")),
        }),
        { timeout: 6000 },
      )
      .toEqual({ introCount: 0, hiddenClass: true });

    // Mouse move / tap wakes controls overlay (top bar + center trio + bottom HUD), then auto-hides after 3s
    const fsTop = page.getByTestId("fs-controls-top");
    await page.mouse.move(700, 400);
    await expect(shell).not.toHaveClass(/is-overlay-hidden/);
    await expect(fsTop).toHaveCSS("opacity", "1");
    await expect(page.getByTestId("fs-center-controls")).toBeVisible();

    await expect
      .poll(
        async () => ({
          hiddenClass: await shell.evaluate((el) => el.classList.contains("is-overlay-hidden")),
          fsTopOpacity: await fsTop.evaluate((el) => getComputedStyle(el).opacity),
        }),
        { timeout: 6000 },
      )
      .toEqual({ hiddenClass: true, fsTopOpacity: "0" });

    // Wake controls again cleanly
    await page.mouse.move(680, 420);
    await expect(shell).not.toHaveClass(/is-overlay-hidden/);
    await expect(fsTop).toHaveCSS("opacity", "1");

    // Open settings menu while playing -> overlay locks visible past 3.5s & panel stays inside safe area bounds
    await page.getByRole("button", { name: "Paramètres du lecteur" }).click();
    const settingsSheet = page.locator(".lesson-player-settings-sheet");
    await expect(settingsSheet).toBeVisible();
    await expect(settingsSheet).toHaveAttribute("data-sheet-mode", "side-panel");
    const fsSheetBox = await settingsSheet.boundingBox();
    expect(fsSheetBox).not.toBeNull();
    expect(fsSheetBox!.y).toBeGreaterThanOrEqual(0);
    expect(fsSheetBox!.y + fsSheetBox!.height).toBeLessThanOrEqual(900);
    await page.clock.fastForward(3300);
    await expect(shell).not.toHaveClass(/is-overlay-hidden/);
    await expect(fsTop).toHaveCSS("opacity", "1");
    await settingsSheet.locator(".lesson-player-settings-close").click();

    // Pause -> overlay stays visible
    await videoEl.evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.loop = false;
      v.pause();
    });
    await page.clock.fastForward(3200);
    await expect(shell).not.toHaveClass(/is-overlay-hidden/);

    // Keyboard focus inside overlay -> stays visible while playing
    await videoEl.evaluate(async (el) => {
      const v = el as HTMLVideoElement;
      v.loop = true;
      await v.play();
    });
    await page.keyboard.press("Tab");
    await page.locator("[data-stage-compact-menu-trigger]").focus();
    await page.clock.fastForward(3200);
    await expect(shell).not.toHaveClass(/is-overlay-hidden/);

    // Video ended overlay stays visible and displays next step preview without spinner
    await videoEl.evaluate(async (el) => {
      const v = el as HTMLVideoElement;
      v.loop = false;
      v.currentTime = Math.max(0, (v.duration || 5) - 0.12);
      if (v.paused) {
        v.muted = true;
        await v.play();
      }
    });
    await expect(page.getByTestId("video-ended-next-prompt")).toBeVisible({ timeout: 8000 });
    await expect(shell).not.toHaveClass(/is-overlay-hidden/);

    // Exit fullscreen cleanly with Escape
    await page.keyboard.press("Escape");
    await expect(shell).toHaveAttribute("data-fullscreen", "false");

    // 4. Advance stage tabs -> mini progress grows + zero inner scrollbars on Flashcards & Quiz
    await page.locator('[data-stage-tab="recall"]').click();
    await expect(shell).toHaveAttribute("data-active-stage", "recall");
    expect(await countStageInnerVerticalScrollbars(page)).toBe(0);
    await expect
      .poll(() =>
        miniBar
          .locator(".lesson-stage-mini-progress-fill")
          .evaluate((el) => parseFloat(getComputedStyle(el).width)),
      )
      .toBeGreaterThan(initialFillWidth);
    const midFillWidth = await miniBar
      .locator(".lesson-stage-mini-progress-fill")
      .evaluate((el) => parseFloat(getComputedStyle(el).width));

    await page.locator('[data-stage-tab="quiz"]').click();
    await expect(shell).toHaveAttribute("data-active-stage", "quiz");
    expect(await countStageInnerVerticalScrollbars(page)).toBe(0);
    await expect
      .poll(() =>
        miniBar
          .locator(".lesson-stage-mini-progress-fill")
          .evaluate((el) => parseFloat(getComputedStyle(el).width)),
      )
      .toBeGreaterThan(midFillWidth);

    // 5. Pass quiz -> auto-advance bar shows next lesson duration preview
    const quizSection = page.locator("#validation-quiz");
    await quizSection.getByLabel(/La fusion de la communication/).click();
    await quizSection.getByLabel(/Axe B/).click();
    await quizSection.getByLabel(/Une surcharge auditive intense/).click();
    await quizSection.getByLabel(/Par le niveau d'aide/).click();
    await quizSection.getByRole("button", { name: /Valider mes réponses/ }).click();
    const autoBar = page.locator("[data-quiz-autoadvance-bar]");
    await expect(autoBar).toBeVisible();
    await expect(autoBar.getByTestId("quiz-next-lesson-duration")).toContainText("min");
  });

  test("Mobile 375px AR & 360px FR/AR & Landscape: Arabic units, --font-arabic, 1-line tabs, gestures, double-tap hint, swipe-down dismiss & 375x667 cards fit without scroll", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Mobile touch & RTL gesture suite runs on mobile-chromium");
    test.setTimeout(60_000);

    await signInWithIsolatedUser(page, mobileLearner!, "DemoLearner!2026");

    // Disable native requestFullscreen so touch fullscreen fallback is exercised
    await page.addInitScript(() => {
      Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
        value: undefined,
        configurable: true,
      });
    });

    // 1. 360x740 FR tabs single-line & zero count badge, and 375x667 FR settings bottom sheet
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/fr/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
    await assertTabsSingleLineAndNoExtraBadge(page);

    async function verifyMobileSettingsSheet(localeLabel: string) {
      const trigger = page.locator("[data-player-settings-toggle]").first();
      await trigger.click();
      const sheet = page.locator("[data-player-settings-sheet]");
      await expect(sheet).toBeVisible();
      await expect(sheet).toHaveAttribute("data-sheet-mode", "bottom-sheet");
      const backdrop = page.locator("[data-player-settings-backdrop]");
      await expect(backdrop).toBeVisible();

      const chips = sheet.locator(".lesson-player-speed-chip");
      // The brief asks for 0.5x to 2x: 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2.
      await expect(chips).toHaveCount(7);
      const chipCount = await chips.count();
      for (let i = 0; i < chipCount; i++) {
        const chip = chips.nth(i);
        await expect(chip).toBeVisible();
        const box = await chip.boundingBox();
        expect(box, `${localeLabel} chip ${i} box`).not.toBeNull();
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.y + box!.height).toBeLessThanOrEqual(667);
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(375);
        const notCovered = await chip.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return Boolean(hit && (el === hit || el.contains(hit)));
        });
        expect(notCovered, `${localeLabel} speed chip ${i} must not be covered`).toBe(true);
      }

      const switches = sheet.locator('[role="switch"]');
      const switchCount = await switches.count();
      expect(switchCount).toBe(2);
      for (let i = 0; i < switchCount; i++) {
        const sw = switches.nth(i);
        await expect(sw).toBeVisible();
        const box = await sw.boundingBox();
        expect(box, `${localeLabel} switch ${i} box`).not.toBeNull();
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.y + box!.height).toBeLessThanOrEqual(667);
        const notCovered = await sw.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return Boolean(hit && (el === hit || el.contains(hit)));
        });
        expect(notCovered, `${localeLabel} switch ${i} must not be covered`).toBe(true);
      }

      await sheet.getByRole("button", { name: "1.25×" }).click();
      await expect
        .poll(() => page.locator("#lesson-video video").evaluate((el) => (el as HTMLVideoElement).playbackRate))
        .toBe(1.25);

      // Focus stays trapped inside sheet on Tab / Shift+Tab, and Escape restores focus to gear
      await page.keyboard.press("Tab");
      const focusedInsideSheet = await page.evaluate(() =>
        Boolean(document.activeElement?.closest("[data-player-settings-sheet]")),
      );
      expect(focusedInsideSheet).toBe(true);
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      await expect(trigger).toBeFocused();

      // Backdrop click also closes cleanly
      await trigger.click();
      await expect(sheet).toBeVisible();
      await backdrop.click({ position: { x: 20, y: 20 } });
      await expect(sheet).toHaveCount(0);
      await expect(trigger).toBeFocused();
    }

    await page.setViewportSize({ width: 375, height: 667 });
    await expect
      .poll(() =>
        page.locator("#lesson-video video").evaluate(
          (el) =>
            (el as HTMLVideoElement).readyState > 0 &&
            Object.keys(el).some((k) => k.startsWith("__reactProps")),
        ),
      )
      .toBe(true);
    await verifyMobileSettingsSheet("FR");

    // 2. 360x740 AR tabs single-line, syllabus uses "د" and "س" (no "min" / "h" in syllabus/meta), --font-arabic applied
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/ar/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
    await assertTabsSingleLineAndNoExtraBadge(page);

    const rtlFontCheck = await page.evaluate(() => {
      const room = document.querySelector<HTMLElement>(".course-room");
      const h1 = document.querySelector<HTMLElement>(".course-room h1");
      const hasFrauncesInDom = Array.from(document.querySelectorAll<HTMLElement>(".course-room *")).some((el) =>
        el.getAttribute("style")?.includes("--font-fraunces") || el.className.toString().includes("font-fraunces"),
      );
      return {
        roomDir: room?.closest("[dir]")?.getAttribute("dir") ?? document.documentElement.dir,
        roomFont: room ? getComputedStyle(room).fontFamily : "",
        h1Font: h1 ? getComputedStyle(h1).fontFamily : "",
        hasFrauncesInDom,
        rotate180Count: document.querySelectorAll(".course-room .rtl\\:rotate-180").length,
      };
    });
    expect(rtlFontCheck.roomDir).toBe("rtl");
    expect(rtlFontCheck.roomFont).not.toContain("Cairo");
    expect(rtlFontCheck.h1Font).not.toContain("Cairo");
    expect(rtlFontCheck.hasFrauncesInDom).toBe(false);
    expect(rtlFontCheck.rotate180Count).toBe(0);

    // Verify Arabic syllabus & overview units use "د" and "س" and zero "min"
    const syllabusText = await page.locator("#programme").innerText();
    expect(syllabusText).toMatch(/\d+\s*د/);
    expect(syllabusText).not.toMatch(/\bmin\b/i);
    const metaBarText = await page.locator(".course-overview-grid").innerText();
    expect(metaBarText).toMatch(/س/);

    // 3. 375x667 AR settings bottom sheet & touch gestures
    await page.setViewportSize({ width: 375, height: 667 });
    const shell = page.locator(".lesson-stage-shell");
    const viewport = page.locator(".lesson-stage-viewport");
    const videoEl = page.locator("#lesson-video video");

    await expect
      .poll(() =>
        videoEl.evaluate(
          (el) =>
            (el as HTMLVideoElement).readyState > 0 &&
            Object.keys(el).some((k) => k.startsWith("__reactProps")),
        ),
      )
      .toBe(true);

    await verifyMobileSettingsSheet("AR");
    await page.locator("[data-player-settings-toggle]").first().evaluate((el) => (el as HTMLElement).blur());

    await expect
      .poll(() =>
        videoEl.evaluate(
          (el) =>
            (el as HTMLVideoElement).readyState > 0 &&
            Object.keys(el).some((k) => k.startsWith("__reactProps")),
        ),
      )
      .toBe(true);

    // One-time double-tap touch hint appears on first play and persists dismissal in localStorage
    await videoEl.evaluate(async (el) => {
      const v = el as HTMLVideoElement;
      v.muted = true;
      v.currentTime = 0;
      await v.play();
    });
    const hint = page.getByTestId("video-doubletap-hint");
    await expect(hint).toBeVisible();
    await page.getByTestId("video-doubletap-hint-dismiss").click();
    await expect(hint).toHaveCount(0);
    const storedSeen = await page.evaluate(() =>
      window.localStorage.getItem("anei:double-tap-hint-seen"),
    );
    expect(storedSeen).toBe("1");

    // Physical left double-tap = -10s, physical right double-tap = +10s (unmirrored in AR)
    await videoEl.evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.pause();
      v.currentTime = 2.5;
    });
    const stageBox = await page.locator("#lesson-video .lesson-video-stage").boundingBox();
    expect(stageBox).not.toBeNull();
    // Tap twice on physical left third -> -10s (currentTime -> 0)
    await page.touchscreen.tap(stageBox!.x + stageBox!.width * 0.16, stageBox!.y + stageBox!.height * 0.45);
    await page.touchscreen.tap(stageBox!.x + stageBox!.width * 0.16, stageBox!.y + stageBox!.height * 0.45);
    await expect(page.locator(".lesson-doubletap-ripple.is-left")).toBeVisible();
    const afterTapBack = await videoEl.evaluate((el) => (el as HTMLVideoElement).currentTime);
    expect(afterTapBack).toBeLessThan(1.0);

    // Tap twice on physical right third -> +10s (forward from 0)
    await page.touchscreen.tap(stageBox!.x + stageBox!.width * 0.84, stageBox!.y + stageBox!.height * 0.45);
    await page.touchscreen.tap(stageBox!.x + stageBox!.width * 0.84, stageBox!.y + stageBox!.height * 0.45);
    await expect(page.locator(".lesson-doubletap-ripple.is-right")).toBeVisible();

    // Visible -10 and +10 HUD buttons also work cleanly
    await videoEl.evaluate((el) => {
      (el as HTMLVideoElement).currentTime = 2.5;
    });
    await page.locator("[data-player-seek-back]").click();
    const afterBack = await videoEl.evaluate((el) => (el as HTMLVideoElement).currentTime);
    expect(afterBack).toBeLessThan(1.0);
    await page.locator("[data-player-seek-forward]").click();
    const afterForward = await videoEl.evaluate((el) => (el as HTMLVideoElement).currentTime);
    expect(afterForward).toBeGreaterThan(afterBack);

    // AR swipe right on stage (>= 60px) advances Video -> Cards; swipe left returns Cards -> Video
    await expect(shell).toHaveAttribute("data-active-stage", "video");
    await dispatchTouchSwipe(viewport, 100, 0, 8, 0.45);
    await expect(shell).toHaveAttribute("data-active-stage", "recall");

    // Swipe right again goes Cards -> Quiz, or swipe left on recall header returns Cards -> Video
    await dispatchTouchSwipe(page.locator("#lesson-recall .lesson-recall-head"), -100, 0, 8, 0.5);
    await expect(shell).toHaveAttribute("data-active-stage", "video");

    // Verify single-line stage tabs & no extra count badge on 375px portrait
    await assertTabsSingleLineAndNoExtraBadge(page);

    // 4. Fullscreen at 375x667 AR: video fills screen (>=95%), swipe-down <80px snaps back, >=80px exits
    await page.locator("[data-player-fullscreen-toggle]").click();
    await expect(shell).toHaveAttribute("data-fullscreen", "true");
    await expect(page.getByTestId("fs-intro-banner")).toBeVisible();

    const fsBox = await videoEl.boundingBox();
    expect(fsBox).not.toBeNull();
    expect(fsBox!.width).toBeGreaterThanOrEqual(375 * 0.95);
    expect(fsBox!.height).toBeGreaterThanOrEqual(667 * 0.95);

    await dispatchTouchSwipe(videoEl, 0, 40, 6, 0.35);
    await expect(shell).toHaveAttribute("data-fullscreen", "true");

    await dispatchTouchSwipe(videoEl, 0, 140, 8, 0.35);
    await expect(shell).toHaveAttribute("data-fullscreen", "false");

    // Landscape phone check (667x375): video fills >=95% of landscape viewport + overlay visible
    await page.setViewportSize({ width: 667, height: 375 });
    await page.locator("[data-player-fullscreen-toggle]").click();
    await expect(shell).toHaveAttribute("data-fullscreen", "true");
    const fsLandscapeBox = await videoEl.boundingBox();
    expect(fsLandscapeBox).not.toBeNull();
    expect(fsLandscapeBox!.width).toBeGreaterThanOrEqual(667 * 0.95);
    expect(fsLandscapeBox!.height).toBeGreaterThanOrEqual(375 * 0.95);
    await page.keyboard.press("Escape");
    await expect(shell).toHaveAttribute("data-fullscreen", "false");
    await page.setViewportSize({ width: 375, height: 667 });

    // 5. Fullscreen Flashcards on 375x667: centered, primary CTA at bottom, no scroll required for normal card
    await page.locator('[data-stage-tab="recall"]').click();
    await page.locator("[data-recall-more-menu-trigger]").click();
    await page.locator("[data-recall-fullscreen-toggle]").click();
    await expect(shell).toHaveAttribute("data-fullscreen", "true");
    await expect(shell).toHaveAttribute("data-active-stage", "recall");

    const cardFitsWithoutScroll = await viewport.evaluate(
      (el) => el.scrollHeight <= el.clientHeight + 2,
    );
    expect(cardFitsWithoutScroll).toBe(true);

    const primaryCtaBox = await page.locator("[data-stage-primary-cta]").boundingBox();
    expect(primaryCtaBox).not.toBeNull();
    expect(primaryCtaBox!.y + primaryCtaBox!.height).toBeLessThanOrEqual(667);

    // Reload with hint already dismissed in localStorage -> stays hidden on play
    await page.keyboard.press("Escape");
    await page.reload();
    await expect
      .poll(() =>
        page.locator("#lesson-video video").evaluate(
          (el) =>
            (el as HTMLVideoElement).readyState > 0 &&
            Object.keys(el).some((k) => k.startsWith("__reactProps")),
        ),
      )
      .toBe(true);
    await page.locator("#lesson-video video").evaluate(async (el) => {
      const v = el as HTMLVideoElement;
      v.muted = true;
      v.currentTime = 0;
      await v.play();
    });
    await expect(page.getByTestId("video-doubletap-hint")).toHaveCount(0);
  });
});
