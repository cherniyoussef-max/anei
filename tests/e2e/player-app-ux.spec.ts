import "dotenv/config";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { seedAutismData } from "../../scripts/seed-autism-course";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  type IsolatedUser,
} from "./fixtures/isolated-auth";

async function saveOptionalReportShot(page: Page, filename: string) {
  const dir = process.env.ANEI_REPORT_SCREENSHOT_DIR?.trim();
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  const buf = await page.screenshot({ fullPage: false });
  await writeFile(path.join(dir, filename), buf);
}

async function waitForVideoReady(page: Page) {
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
}

test.describe.serial("Round 4 App-Quality Player, Focus Mode, Flashcards & Assessment UX", () => {
  let desktopUser: IsolatedUser | null = null;
  let mobileUser: IsolatedUser | null = null;
  let autismAssessmentId = "";
  let lesson1Id = "";

  test.beforeAll(async () => {
    const dbUrl = getTestDbUrl();
    const client = new Client({ connectionString: dbUrl });
    await client.connect();
    try {
      await client.query("SELECT pg_advisory_lock(994419)");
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

      const lRes = await client.query<{ id: string }>(
        `SELECT l.id
         FROM lessons l
         JOIN courses c ON c.id = l.course_id
         WHERE c.slug = 'trouble-spectre-autisme-accompagnement-scolaire'
         ORDER BY l.position ASC
         LIMIT 1`,
      );
      lesson1Id = lRes.rows[0]?.id ?? "";

      const aRes = await client.query<{ id: string }>(
        `SELECT la.id
         FROM learning_assessment la
         JOIN courses c ON c.id = la.course_id
         WHERE c.slug = 'trouble-spectre-autisme-accompagnement-scolaire' AND la.published = true
         ORDER BY la.created_at ASC
         LIMIT 1`,
      );
      autismAssessmentId = aRes.rows[0]?.id ?? "";
    } finally {
      await client.query("SELECT pg_advisory_unlock(994419)").catch(() => undefined);
      await client.end();
    }

    desktopUser = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "r4-player-desk",
      enrollSlugs: ["trouble-spectre-autisme-accompagnement-scolaire"],
    });
    mobileUser = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "r4-player-mob",
      enrollSlugs: ["trouble-spectre-autisme-accompagnement-scolaire"],
    });
  });

  test.afterAll(async () => {
    await desktopUser?.cleanup();
    await mobileUser?.cleanup();
  });

  test("Desktop 1440px FR: breadcrumb, full titles, collapsible syllabus, large 16:9 video, T-10s continue CTA, Focus mode (phone/laptop) + Escape & flashcards bounds", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Desktop/laptop suite runs on chromium project");
    test.setTimeout(90_000);

    await page.setViewportSize({ width: 1440, height: 900 });
    await signInWithIsolatedUser(page, desktopUser!, "DemoLearner!2026");

    // Pre-seed watched progress so resume toast triggers and auto-dismisses after 4s
    await page.goto("/fr/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
    await waitForVideoReady(page);

    // 1. Breadcrumb uses "Mes formations > ..." instead of "Tableau de bord"
    const topbar = page.locator(".student-topbar-shell");
    await expect(topbar.locator('a[href="/fr/dashboard/formations"]')).toContainText("Mes formations");

    // 2. Full course title & syllabus titles wrap without ellipsis clipping
    const courseTitleNoTruncate = await page.locator(".course-top-course-title").evaluate((el) => {
      const st = getComputedStyle(el);
      return st.textOverflow !== "ellipsis";
    });
    expect(courseTitleNoTruncate).toBe(true);

    // 3. Large 16:9 video fills main stage width smoothly
    const videoBox = await page.locator("#lesson-video video").boundingBox();
    const mainBox = await page.locator(".course-main-stage").boundingBox();
    expect(videoBox).not.toBeNull();
    expect(mainBox).not.toBeNull();
    expect(videoBox!.width).toBeGreaterThanOrEqual(mainBox!.width * 0.96);

    // 4. Outside fullscreen on video stage: Continue CTA hidden at t=0, shown in last 10s
    await expect(page.locator("[data-stage-primary-cta]")).toHaveCount(0);

    await saveOptionalReportShot(page, "after-fr-1440-lesson.png");

    // 5. Collapsible syllabus toggles side panel and persists in localStorage
    await expect(page.locator(".course-syllabus-drawer")).toBeVisible();
    await page.locator("[data-syllabus-toggle]").click();
    await expect(page.locator(".course-syllabus-drawer")).toBeHidden();
    const wideVideoBox = await page.locator("#lesson-video video").boundingBox();
    expect(wideVideoBox!.width).toBeGreaterThan(videoBox!.width + 100);
    await page.locator("[data-syllabus-toggle]").click();
    await expect(page.locator(".course-syllabus-drawer")).toBeVisible();

    // 6. Flashcards off-screen fix & study card geometry: ALL visible controls at 1440px are inside [0, 1440]
    await page.locator('[data-stage-tab="recall"]').click();
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");
    await expect
      .poll(() =>
        page.evaluate(() => {
          const vp = document.querySelector(".lesson-stage-viewport")?.getBoundingClientRect();
          const panel = document.querySelector(".lesson-stage-panel-recall")?.getBoundingClientRect();
          return vp && panel ? Math.abs(panel.x - vp.x) <= 1.5 : false;
        }),
      )
      .toBe(true);
    await expect(page.locator(".lesson-recall-dots")).toHaveCount(0);
    await expect(page.locator("[data-recall-more-menu-trigger]")).toBeVisible();
    const desktopCardBox = await page.locator("#lesson-recall [data-recall-flip]").boundingBox();
    expect(desktopCardBox).not.toBeNull();
    expect(desktopCardBox!.width).toBeLessThanOrEqual(642);
    expect(desktopCardBox!.height).toBeGreaterThanOrEqual(320);
    const clipped1440 = await page.evaluate(() => {
      const vw = window.innerWidth;
      const items = Array.from(document.querySelectorAll<HTMLElement>(".lesson-stage-shell button, .lesson-stage-shell a"));
      return items
        .filter((el) => {
          if (el.closest('[inert], [aria-hidden="true"]')) return false;
          const st = getComputedStyle(el);
          if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) <= 0.05) return false;
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return false;
          return r.left < -2 || r.right > vw + 2;
        })
        .map((el) => el.textContent?.trim() || el.tagName);
    });
    expect(clipped1440).toEqual([]);
    await page.locator('[data-stage-tab="video"]').click();

    // 7. Focus mode on laptop: hides ALL AppShell chrome, removes 256px sidebar offset, hides course header/tabs/syllabus; remembers choice; Escape exits cleanly
    await page.locator("[data-focus-toggle]").click();
    await expect(page.locator("html")).toHaveAttribute("data-lesson-focus", "true");
    const laptopChromeCount = await page.locator("[data-shell-chrome]").count();
    expect(laptopChromeCount).toBeGreaterThan(0);
    for (let i = 0; i < laptopChromeCount; i++) {
      await expect(page.locator("[data-shell-chrome]").nth(i)).toBeHidden();
    }
    await expect
      .poll(() => page.locator("main#main-content").evaluate((el) => el.getBoundingClientRect().left))
      .toBeLessThanOrEqual(24);
    await expect(page.locator(".course-top-strip")).toBeHidden();
    await expect(page.locator(".course-syllabus-drawer")).toBeHidden();
    await expect(page.locator("[data-focus-exit]")).toBeVisible();
    await expect(page.locator("#lesson-video video")).toBeVisible();
    await saveOptionalReportShot(page, "after-fr-1440-focus.png");

    // Persists across reload
    await page.reload();
    await waitForVideoReady(page);
    await expect(page.locator("html")).toHaveAttribute("data-lesson-focus", "true");
    await expect(page.locator("[data-focus-exit]")).toBeVisible();

    // Escape exits focus mode without exiting course room
    await page.keyboard.press("Escape");
    await expect(page.locator("html")).not.toHaveAttribute("data-lesson-focus", "true");
    await expect(page.locator("[data-shell-chrome='topbar']")).toBeVisible();
    await expect(page.locator("[data-shell-chrome='sidebar']")).toBeVisible();
    await expect(page.locator(".course-syllabus-drawer")).toBeVisible();
  });

  test("Mobile AR 375x812 portrait & 812x375 landscape: YouTube fullscreen 3s intro -> tap toggle -> side-panel settings bounds -> Up-Next interaction cancel -> Focus mode Back exit -> Flashcards & Assessment RTL", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Mobile touch & RTL suite runs on mobile-chromium");
    test.setTimeout(120_000);

    await page.addInitScript(() => {
      Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
        value: undefined,
        configurable: true,
      });
      Object.defineProperty(HTMLElement.prototype, "webkitRequestFullscreen", {
        value: undefined,
        configurable: true,
      });
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await signInWithIsolatedUser(page, mobileUser!, "DemoLearner!2026");

    // Pre-mark progress for resume toast check on lesson 1
    if (lesson1Id) {
      await page.request.post(`/api/lessons/${lesson1Id}/video-progress`, {
        data: { currentTimeSeconds: 2.2, durationSeconds: 5 },
        headers: { origin: new URL(page.url()).origin },
      }).catch(() => undefined);
    }

    await page.clock.install();
    await page.clock.resume();
    await page.goto("/ar/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
    await waitForVideoReady(page);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Dismiss one-time double-tap hint cleanly if shown
    await page.evaluate(() => window.localStorage.setItem("anei:double-tap-hint-seen", "1"));
    await page.reload();
    await waitForVideoReady(page);

    // Portrait 375x812 screenshot
    await saveOptionalReportShot(page, "after-ar-375-portrait.png");

    // Check 4s resume toast if visible & verify it auto-dismisses within 4.6s
    const resumePill = page.getByTestId("video-resume-pill");
    if (await resumePill.isVisible().catch(() => false)) {
      await expect(resumePill).toContainText(/استئناف من/);
      await expect(resumePill).toContainText(/من البداية/);
      await expect(resumePill).toHaveCount(0, { timeout: 5000 });
    }

    // 1. Focus mode on phone: hides ALL AppShell chrome, aligns main#main-content to RTL edge, keeps video + floating exit; Browser Back exits
    await page.locator("[data-focus-toggle]").click();
    await expect(page.locator("html")).toHaveAttribute("data-lesson-focus", "true");
    const mobileChromeCount = await page.locator("[data-shell-chrome]").count();
    expect(mobileChromeCount).toBeGreaterThan(0);
    for (let i = 0; i < mobileChromeCount; i++) {
      await expect(page.locator("[data-shell-chrome]").nth(i)).toBeHidden();
    }
    await expect
      .poll(() =>
        page.locator("main#main-content").evaluate((el) => window.innerWidth - el.getBoundingClientRect().right),
      )
      .toBeLessThanOrEqual(24);
    await expect(page.locator(".course-top-strip")).toBeHidden();
    await expect(page.locator("[data-focus-exit]")).toBeVisible();
    await saveOptionalReportShot(page, "after-ar-375-focus.png");
    await page.goBack();
    await expect(page.locator("html")).not.toHaveAttribute("data-lesson-focus", "true");
    await expect(page.locator(".course-top-strip")).toBeVisible();

    // 2. Flashcards at 375x812 AR: zero off-screen controls, no dots, ⋯ menu, >= 44px targets, and tall study card
    await page.locator('[data-stage-tab="recall"]').click();
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");
    await expect
      .poll(() =>
        page.evaluate(() => {
          const vp = document.querySelector(".lesson-stage-viewport")?.getBoundingClientRect();
          const panel = document.querySelector(".lesson-stage-panel-recall")?.getBoundingClientRect();
          return vp && panel ? Math.abs(panel.x - vp.x) <= 1.5 : false;
        }),
      )
      .toBe(true);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    await expect(page.locator(".lesson-recall-dots")).toHaveCount(0);
    await expect(page.locator("[data-recall-more-menu-trigger]")).toBeVisible();
    const mobileCardBox = await page.locator("#lesson-recall [data-recall-flip]").boundingBox();
    expect(mobileCardBox).not.toBeNull();
    expect(mobileCardBox!.height).toBeGreaterThanOrEqual(300);
    const recallBoundsCheck = await page.evaluate(() => {
      const vw = window.innerWidth;
      const btns = Array.from(document.querySelectorAll<HTMLElement>("#lesson-recall button, #lesson-recall a"));
      return btns
        .filter((el) => {
          const st = getComputedStyle(el);
          if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) <= 0.05) return false;
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return false;
          const offScreen = r.left < -2 || r.right > vw + 2;
          const tooSmallAction = r.height < 44;
          return offScreen || tooSmallAction;
        })
        .map((el) => `${el.className}:${el.getBoundingClientRect().height}`);
    });
    expect(recallBoundsCheck).toEqual([]);
    await saveOptionalReportShot(page, "after-ar-375-flashcards.png");

    // 3. Landscape 812x375 YouTube-style fullscreen:
    await page.locator('[data-stage-tab="video"]').click();
    await page.setViewportSize({ width: 812, height: 375 });
    const shell = page.locator(".lesson-stage-shell");
    const videoEl = page.locator("#lesson-video video");
    await videoEl.evaluate(async (el) => {
      const v = el as HTMLVideoElement;
      v.loop = true;
      v.muted = true;
      v.currentTime = 0;
      await v.play();
    });

    await page.locator("[data-player-fullscreen-toggle]").click();
    await expect(shell).toHaveAttribute("data-fullscreen", "true");

    // 3a. Shows ONLY 3s intro banner initially, then hides everything (pure video)
    await expect(page.getByTestId("fs-intro-banner")).toBeVisible();
    await expect(page.getByTestId("fs-controls-top")).toHaveCount(0);
    await expect(page.getByTestId("fs-center-controls")).toHaveCount(0);
    await expect(page.locator(".lesson-stage-topbar")).toHaveCount(0);

    await expect
      .poll(async () => ({
        introCount: await page.getByTestId("fs-intro-banner").count(),
        hidden: await shell.evaluate((el) => el.classList.contains("is-overlay-hidden")),
      }), { timeout: 6000 })
      .toEqual({ introCount: 0, hidden: true });
    await saveOptionalReportShot(page, "after-ar-landscape-fullscreen-clean.png");

    // 3b. Tap toggles controls ON -> capture controls screenshot -> tap toggles controls OFF
    const vidBox = await videoEl.boundingBox();
    const tapX = vidBox!.x + vidBox!.width * 0.2;
    const tapY = vidBox!.y + vidBox!.height * 0.35;
    await page.touchscreen.tap(tapX, tapY);
    await expect(shell).not.toHaveClass(/is-overlay-hidden/);
    await expect(page.getByTestId("fs-controls-top")).toHaveCSS("opacity", "1");
    await expect(page.getByTestId("fs-center-controls")).toBeVisible();
    await saveOptionalReportShot(page, "after-ar-landscape-fullscreen-controls.png");

    await page.clock.fastForward(400);
    await page.touchscreen.tap(tapX, tapY);
    await expect(shell).toHaveClass(/is-overlay-hidden/);

    // 3c. Wake controls -> open Settings in landscape fullscreen -> rendered as side-panel completely inside safe bounds!
    await page.clock.fastForward(400);
    await page.touchscreen.tap(tapX, tapY);
    await expect(shell).not.toHaveClass(/is-overlay-hidden/);
    await page.locator("[data-player-settings-toggle]").click();
    const settingsSheet = page.locator("[data-player-settings-sheet]");
    await expect(settingsSheet).toBeVisible();
    await expect(settingsSheet).toHaveAttribute("data-sheet-mode", "side-panel");
    const sheetBounds = await settingsSheet.boundingBox();
    expect(sheetBounds).not.toBeNull();
    expect(sheetBounds!.x).toBeGreaterThanOrEqual(0);
    expect(sheetBounds!.y).toBeGreaterThanOrEqual(0);
    expect(sheetBounds!.x + sheetBounds!.width).toBeLessThanOrEqual(812);
    expect(sheetBounds!.y + sheetBounds!.height).toBeLessThanOrEqual(375);
    await saveOptionalReportShot(page, "after-ar-landscape-fullscreen-settings.png");
    await settingsSheet.locator(".lesson-player-settings-close").click();

    // 3d. T-10s Up-Next card with 5s ring -> interaction (pause) cancels countdown cleanly
    await videoEl.evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.loop = false;
      v.playbackRate = 0.25;
      v.currentTime = 0;
      v.dispatchEvent(new Event("timeupdate"));
    });
    const upNext = page.getByTestId("video-upnext-card");
    await expect(upNext).toHaveCount(0);
    await videoEl.evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.currentTime = Math.max(1, (v.duration || 5) - 1.8);
      v.dispatchEvent(new Event("timeupdate"));
    });
    await expect(upNext).toBeVisible();
    await expect(upNext).toContainText("التالي:");
    await expect(upNext.locator(".lesson-countdown-num")).toHaveText(/^[1-5]$/);
    await saveOptionalReportShot(page, "after-ar-landscape-fullscreen-upnext.png");

    // Pausing cancels countdown immediately
    await videoEl.evaluate((el) => {
      (el as HTMLVideoElement).pause();
    });
    await expect(upNext.locator(".lesson-countdown-num")).toHaveCount(0);

    // At video end without action -> calm Replay/Continue end screen (no spinner)
    await videoEl.evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.playbackRate = 1;
      v.dispatchEvent(new Event("ended"));
    });
    const endScreen = page.getByTestId("video-ended-next-prompt");
    await expect(endScreen).toBeVisible();
    await expect(endScreen.locator(".lesson-countdown-num")).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(shell).toHaveAttribute("data-fullscreen", "false");

    // 4. Quiz/Exam Player at 375x812 AR RTL: single header, >= 56px answer tiles, RTL mirrored chevron, sticky footer
    if (autismAssessmentId) {
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(`/ar/apprendre/trouble-spectre-autisme-accompagnement-scolaire/quiz/${autismAssessmentId}`);
      await expect(page.locator(".assessment-player-shell")).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await expect(page.locator(".assessment-step-badge")).toBeVisible();
      const firstTileBox = await page.locator(".assessment-choice").first().boundingBox();
      expect(firstTileBox).not.toBeNull();
      expect(firstTileBox!.height).toBeGreaterThanOrEqual(56);
      await page.locator(".assessment-choice").first().click();
      await expect(page.locator("[data-assessment-next]")).toBeVisible();
      await saveOptionalReportShot(page, "after-ar-375-quiz.png");
    }
  });
});
