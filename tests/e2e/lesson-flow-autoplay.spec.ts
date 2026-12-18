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

async function maybeSaveReportScreenshot(page: Page, filename: string) {
  const dir = process.env.ANEI_REPORT_SCREENSHOT_DIR?.trim();
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  const buf = await page.screenshot({ fullPage: false });
  await writeFile(path.join(dir, filename), buf);
}

async function waitForVideoHydrated(page: Page) {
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

async function passLesson1Quiz(page: Page, isAr: boolean) {
  const answers = isAr
    ? [
        /دمج التواصل والتفاعل الاجتماعي في محور واحد/,
        /المجال \(ب\): السلوكيات والاهتمامات النمطية/,
        /فرط استثارة حسية وانزعاج حاد من صوت الجرس المرتفع/,
        /وفق مستوى المساعدة والدعم الذي يحتاجه الشخص/,
      ]
    : [
        /La fusion de la communication et des interactions sociales en un axe unique/,
        /Axe B \(Comportements et intérêts restreints\/répétitifs\)/,
        /Une surcharge auditive intense provoquée par la sonnerie stridente/,
        /Par le niveau d'aide et de soutien requis par la personne/,
      ];

  const quiz = page.locator("#validation-quiz");
  for (const ans of answers) {
    await quiz.getByText(ans).click();
  }
  await quiz.locator('button[type="submit"]').click();
  await expect(quiz.locator('[data-quiz-autoadvance-cancel]')).toBeVisible({ timeout: 10_000 });
}

test.describe.serial("Lesson Flow, Autoplay, Unified Fullscreen & Mobile-First UX", () => {
  let learner: IsolatedUser | null = null;
  let lesson1Id = "";
  let lesson2Id = "";
  let lesson3Id = "";
  let lesson2OrigVideoUrl: string | null = null;
  let updatedLesson2Video = false;

  test.beforeAll(async () => {
    const dbUrl = getTestDbUrl();
    const client = new Client({ connectionString: dbUrl });
    await client.connect();
    try {
      await client.query(`SELECT pg_advisory_lock(884423)`);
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

      const lessonRows = await client.query<{ id: string; position: number; video_url: string | null }>(
        `SELECT l.id, l.position, l.video_url
         FROM lessons l
         JOIN courses c ON c.id = l.course_id
         WHERE c.slug = 'trouble-spectre-autisme-accompagnement-scolaire'
         ORDER BY l.position ASC`,
      );
      lesson1Id = lessonRows.rows.find((r) => r.position === 1)?.id ?? "";
      const l2 = lessonRows.rows.find((r) => r.position === 2);
      lesson2Id = l2?.id ?? "";
      lesson3Id = lessonRows.rows.find((r) => r.position === 3 && !r.video_url)?.id ?? "";
      if (l2 && !l2.video_url) {
        lesson2OrigVideoUrl = l2.video_url;
        await client.query(`UPDATE lessons SET video_url = '/demo/inclusion-intro.mp4' WHERE id = $1`, [l2.id]);
        updatedLesson2Video = true;
      }
    } finally {
      await client.query(`SELECT pg_advisory_unlock(884423)`).catch(() => undefined);
      await client.end();
    }

    learner = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "lesson-flow-autoplay",
      enrollSlugs: ["trouble-spectre-autisme-accompagnement-scolaire"],
    });
  });

  test.afterAll(async () => {
    if (updatedLesson2Video && lesson2Id) {
      const dbUrl = getTestDbUrl();
      const client = new Client({ connectionString: dbUrl });
      await client.connect();
      try {
        await client.query(`UPDATE lessons SET video_url = $1 WHERE id = $2`, [lesson2OrigVideoUrl, lesson2Id]);
      } finally {
        await client.end();
      }
    }
    await learner?.cleanup();
  });

  test("1440px FR: no playback toolbar, autoplay countdown & cancel/off, unified stage fullscreen, double-tap, flashcard stability & quiz auto-advance", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInWithIsolatedUser(page, learner!, "DemoLearner!2026");

    await page.clock.install();
    await page.clock.resume();
    await page.goto("/fr/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
    await waitForVideoHydrated(page);

    // 1. No element with class lesson-playback-toolbar exists
    await expect(page.locator(".lesson-playback-toolbar")).toHaveCount(0);

    // 2. Settings sheet inside player controls speed, captions, and Autoplay next
    await page.locator("[data-player-settings-toggle]").click();
    const settingsSheet = page.locator("[data-player-settings-sheet]");
    await expect(settingsSheet).toBeVisible();
    await settingsSheet.getByRole("button", { name: "1.5×" }).click();
    await expect(page.locator("#lesson-video video")).toHaveJSProperty("playbackRate", 1.5);

    // Toggle autoplay OFF, verify T-10s Up-Next & video end do NOT auto-advance
    const autoplayToggle = settingsSheet.locator("[data-settings-autoplay-toggle]");
    await expect(autoplayToggle).toHaveAttribute("aria-checked", "true");
    await autoplayToggle.click();
    await expect(autoplayToggle).toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("Escape");

    await page.locator("#lesson-video video").evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.currentTime = Math.max(0.5, (v.duration || 5) - 1.5);
      v.dispatchEvent(new Event("timeupdate"));
    });
    const upNextCard = page.getByTestId("video-upnext-card");
    await expect(upNextCard).toBeVisible();
    await expect(upNextCard.locator(".lesson-countdown-num")).toHaveCount(0);

    await page.locator("#lesson-video video").evaluate((el) => el.dispatchEvent(new Event("ended")));
    const endOverlay = page.getByTestId("video-ended-next-prompt");
    await expect(endOverlay).toBeVisible();
    await expect(endOverlay.locator(".lesson-countdown-num")).toHaveCount(0);
    await page.clock.fastForward(1500);
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "video");
    await endOverlay.getByRole("button", { name: /Annuler/ }).click();
    await expect(endOverlay).toHaveCount(0);

    // Seek back cleanly before toggling autoplay back ON
    await page.locator("#lesson-video video").evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.currentTime = 0;
      v.dispatchEvent(new Event("timeupdate"));
    });

    // Toggle autoplay back ON
    await page.locator("[data-player-settings-toggle]").click();
    await page.locator("[data-settings-autoplay-toggle]").click();
    await expect(page.locator("[data-settings-autoplay-toggle]")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");

    // 3. Double tap right third moves currentTime forward ~10s (clamped to video duration) and left third moves back ~10s
    const videoEl = page.locator("#lesson-video video");
    const vBox = await videoEl.boundingBox();
    expect(vBox).not.toBeNull();
    const { beforeTime, duration } = await videoEl.evaluate((el) => {
      const v = el as HTMLVideoElement;
      return { beforeTime: v.currentTime, duration: v.duration };
    });
    await videoEl.dblclick({ position: { x: vBox!.width * 0.85, y: vBox!.height * 0.5 } });
    await expect(page.getByTestId("video-ripple-forward")).toBeVisible();
    const afterTime = await videoEl.evaluate((el) => (el as HTMLVideoElement).currentTime);
    expect(afterTime).toBeGreaterThanOrEqual(Math.min(duration, beforeTime + 10) - 0.5);

    await videoEl.dblclick({ position: { x: vBox!.width * 0.15, y: vBox!.height * 0.5 } });
    await expect(page.getByTestId("video-ripple-back")).toBeVisible();
    const afterBackTime = await videoEl.evaluate((el) => (el as HTMLVideoElement).currentTime);
    expect(afterBackTime).toBeLessThanOrEqual(Math.max(0, afterTime - 10) + 0.5);

    // 4. Last 10s -> Up-Next card with 5s countdown -> Cancel stops countdown & keeps learner on video; end screen stays cleanly on Replay/Continue
    await videoEl.evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.currentTime = Math.max(0.5, (v.duration || 5) - 1.5);
      v.dispatchEvent(new Event("timeupdate"));
    });
    await expect(upNextCard).toBeVisible();
    await expect(upNextCard.locator(".lesson-countdown-num")).toHaveText(/^[1-5]$/);
    await upNextCard.getByRole("button", { name: /Annuler/ }).click();
    await expect(upNextCard).toHaveCount(0);
    await page.clock.fastForward(5500);
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "video");

    // 5. Scrub back then enter last 10s without interacting -> 5s countdown completes -> auto-advances to flashcards
    await videoEl.evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.currentTime = 0;
      v.dispatchEvent(new Event("timeupdate"));
    });
    await videoEl.evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.currentTime = Math.max(0.5, (v.duration || 5) - 1.5);
      v.dispatchEvent(new Event("timeupdate"));
    });
    await expect(upNextCard).toBeVisible();
    await expect(upNextCard.locator(".lesson-countdown-num")).toHaveText(/^[1-5]$/);
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall", {
      timeout: 8000,
    });

    // 6. Desktop unified fullscreen: document.fullscreenElement is the stage wrapper or shell across Video -> Flashcards -> Quiz
    await page.locator('[data-stage-tab="video"]').click();
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "video");
    await page.locator("[data-player-fullscreen-toggle]").click();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.fullscreenElement;
          return Boolean(
            el &&
              (el.classList.contains("lesson-stage-shell") ||
                el.classList.contains("course-fullscreen-host")),
          );
        }),
      )
      .toBe(true);

    // Move to Flashcards via compact fullscreen stage menu -> still in native stage fullscreen!
    await page.locator("#lesson-video video").click({ position: { x: 40, y: 80 } });
    await page.locator("[data-stage-compact-menu-trigger]").click();
    await page.locator('[data-stage-compact-menu] [data-stage-tab="recall"]').click();
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.fullscreenElement;
          return Boolean(
            el &&
              (el.classList.contains("lesson-stage-shell") ||
                el.classList.contains("course-fullscreen-host")),
          );
        }),
      )
      .toBe(true);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const vp = document.querySelector(".lesson-stage-viewport")?.getBoundingClientRect();
          const panel = document.querySelector(".lesson-stage-panel-recall")?.getBoundingClientRect();
          return vp && panel ? Math.abs(panel.x - vp.x) <= 1.5 : false;
        }),
      )
      .toBe(true);

    // Flashcard flip does not move Previous button, and Know it / Review again replaces Next
    const prevBtn = page.locator(".lesson-recall-prev-btn");
    const prevBoxBefore = await prevBtn.boundingBox();
    const flipCard = page.locator("#lesson-recall [data-recall-flip]").first();
    await flipCard.click();
    await expect(flipCard).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".lesson-recall-next-btn")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Je savais", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "À revoir", exact: true })).toBeVisible();
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    const prevBoxAfter = await prevBtn.boundingBox();
    expect(Math.abs(prevBoxAfter!.y - prevBoxBefore!.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(prevBoxAfter!.x - prevBoxBefore!.x)).toBeLessThanOrEqual(2);

    // Move to Quiz -> still in native stage fullscreen!
    await page.locator("[data-stage-primary-cta]").click();
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "quiz");
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.fullscreenElement;
          return Boolean(
            el &&
              (el.classList.contains("lesson-stage-shell") ||
                el.classList.contains("course-fullscreen-host")),
          );
        }),
      )
      .toBe(true);

    await page.locator("[data-stage-exit-fullscreen]").click();
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement === null))
      .toBe(true);

    // 7. 1440px FR & AR: cross-lesson fullscreen continuation (Primary CTA & passed-quiz countdown), autoplay, muted fallback + exit/reload
    for (const locale of ["fr", "ar"] as const) {
      const isAr = locale === "ar";
      await page.goto(`/${locale}/apprendre/trouble-spectre-autisme-accompagnement-scolaire?lesson=${lesson1Id}`);
      await waitForVideoHydrated(page);
      await page.evaluate(() => {
        window.localStorage.setItem("anei:lesson-autoplay-next", "true");
      });

      // Path A: Enter fullscreen on Lesson 1 -> Quiz -> click Primary CTA -> Lesson 2 opens in fullscreen on Video & autoplays
      await page.locator("[data-player-fullscreen-toggle]").click();
      await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-fullscreen/);

      await page.locator("#lesson-video video").click({ position: { x: 40, y: 80 } });
      await page.locator("[data-stage-compact-menu-trigger]").click();
      await page.locator('[data-stage-compact-menu] [data-stage-tab="quiz"]').click();
      await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "quiz");
      await page.locator("[data-stage-primary-cta]").click();

      await expect(page).toHaveURL(new RegExp(`lesson=${lesson2Id}`), { timeout: 10_000 });
      await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "video");
      await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-fullscreen/);
      await expect
        .poll(() =>
          page.evaluate(() => {
            const el = document.fullscreenElement;
            const hasHostOrStage = Boolean(
              el &&
                (el.classList.contains("lesson-stage-shell") ||
                  el.classList.contains("course-fullscreen-host")),
            );
            const hasImmersive = Boolean(document.querySelector(".lesson-stage-shell.is-immersive"));
            return hasHostOrStage || hasImmersive;
          }),
        )
        .toBe(true);
      await waitForVideoHydrated(page);
      await expect
        .poll(() => page.locator("#lesson-video video").evaluate((el) => !(el as HTMLVideoElement).paused))
        .toBe(true);

      // Exit fullscreen on Lesson 2 -> reload -> NOT in fullscreen
      await page.locator("[data-stage-exit-fullscreen]").click();
      await expect(page.locator(".lesson-stage-shell")).not.toHaveClass(/is-fullscreen/);
      await page.reload();
      await waitForVideoHydrated(page);
      await expect(page.locator(".lesson-stage-shell")).not.toHaveClass(/is-fullscreen/);
      await expect
        .poll(() => page.evaluate(() => document.fullscreenElement === null))
        .toBe(true);

      // Path B: Enter fullscreen on Lesson 1 -> pass Quiz -> 5s countdown advances to Lesson 2 in fullscreen + muted autoplay fallback & Tap for sound
      await page.goto(`/${locale}/apprendre/trouble-spectre-autisme-accompagnement-scolaire?lesson=${lesson1Id}`);
      await waitForVideoHydrated(page);
      await page.locator("[data-player-fullscreen-toggle]").click();
      await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-fullscreen/);

      await page.locator("#lesson-video video").click({ position: { x: 40, y: 80 } });
      await page.locator("[data-stage-compact-menu-trigger]").click();
      await page.locator('[data-stage-compact-menu] [data-stage-tab="quiz"]').click();
      await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "quiz");

      // Simulate browser blocking unmuted autoplay once on next video so muted fallback + Tap for sound are verified deterministically
      await page.evaluate(() => {
        const origPlay = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function patchedPlay(this: HTMLMediaElement) {
          if (!this.muted) {
            HTMLMediaElement.prototype.play = origPlay;
            return Promise.reject(new DOMException("NotAllowedError", "NotAllowedError"));
          }
          return origPlay.call(this);
        };
      });

      await passLesson1Quiz(page, isAr);

      await expect(page).toHaveURL(new RegExp(`lesson=${lesson2Id}`), { timeout: 12_000 });
      await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "video");
      await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-fullscreen/);
      await expect
        .poll(() =>
          page.evaluate(() => {
            const el = document.fullscreenElement;
            const hasHostOrStage = Boolean(
              el &&
                (el.classList.contains("lesson-stage-shell") ||
                  el.classList.contains("course-fullscreen-host")),
            );
            const hasImmersive = Boolean(document.querySelector(".lesson-stage-shell.is-immersive"));
            return hasHostOrStage || hasImmersive;
          }),
        )
        .toBe(true);

      await waitForVideoHydrated(page);
      await expect
        .poll(() => page.locator("#lesson-video video").evaluate((el) => !(el as HTMLVideoElement).paused))
        .toBe(true);
      await expect(page.locator("#lesson-video video")).toHaveJSProperty("muted", true);
      const tapForSoundBtn = page.getByTestId("video-tap-for-sound");
      await expect(tapForSoundBtn).toBeVisible();
      await tapForSoundBtn.click();
      await expect(page.locator("#lesson-video video")).toHaveJSProperty("muted", false);
      await expect(tapForSoundBtn).toHaveCount(0);

      // Exit on Lesson 2 -> reload -> not in fullscreen
      await page.locator("[data-stage-exit-fullscreen]").click();
      await expect(page.locator(".lesson-stage-shell")).not.toHaveClass(/is-fullscreen/);
      await page.reload();
      await waitForVideoHydrated(page);
      await expect(page.locator(".lesson-stage-shell")).not.toHaveClass(/is-fullscreen/);
    }
  });

  test("375px FR & AR: video <= 120px from top, single-line tabs, end overlay, immersive fullscreen across stages, RTL arrow & LTR timeline", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      hasTouch: true,
    });
    const page = await context.newPage();

    try {
      await signInWithIsolatedUser(page, learner!, "DemoLearner!2026");

      for (const locale of ["fr", "ar"] as const) {
        const isAr = locale === "ar";
        await page.goto(`/${locale}/apprendre/trouble-spectre-autisme-accompagnement-scolaire`);
        await waitForVideoHydrated(page);
        await expect(page.locator("html")).toHaveAttribute("dir", isAr ? "rtl" : "ltr");

        // No lesson-playback-toolbar
        await expect(page.locator(".lesson-playback-toolbar")).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

        // Video top edge within first 120px of viewport
        const videoBox = await page.locator("#lesson-video video").boundingBox();
        expect(videoBox).not.toBeNull();
        expect(videoBox!.y, `${locale} 375px video top edge (${videoBox!.y}) must be <= 120px`).toBeLessThanOrEqual(120);

        // Stage tab labels fit on one line at 375px
        const tabsSingleLine = await page.evaluate(() => {
          const tabs = Array.from(document.querySelectorAll('.course-lesson-flow [role="tab"]'));
          return tabs.map((tab) => {
            const labelEl = tab.querySelector(".course-lesson-tab-label") as HTMLElement | null;
            const style = labelEl ? getComputedStyle(labelEl) : getComputedStyle(tab);
            const lineH = Number.parseFloat(style.lineHeight) || 20;
            const h = (labelEl ?? tab).getBoundingClientRect().height;
            return { text: tab.textContent?.trim(), height: h, lineH, singleLine: h <= lineH * 1.45 };
          });
        });
        for (const t of tabsSingleLine) {
          expect(t.singleLine, `${locale} tab "${t.text}" wrapped (${t.height}px vs lineHeight ${t.lineH}px)`).toBe(true);
        }

        if (isAr) {
          // Arabic: timeline fill grows left-to-right (anchored on left edge)
          const videoEl = page.locator("#lesson-video video");
          await videoEl.evaluate((el) => {
            const v = el as HTMLVideoElement;
            if (Number.isFinite(v.duration) && v.duration > 2) {
              v.currentTime = v.duration * 0.4;
            }
          });
          const timelineRects = await page.evaluate(() => {
            const slider = document.querySelector('[data-testid="video-seek-slider"]')?.getBoundingClientRect();
            const fill = document.querySelector('[data-testid="video-timeline-fill"]')?.getBoundingClientRect();
            return slider && fill ? { sliderLeft: slider.left, fillLeft: fill.left, fillWidth: fill.width } : null;
          });
          expect(timelineRects).not.toBeNull();
          expect(Math.abs(timelineRects!.fillLeft - timelineRects!.sliderLeft)).toBeLessThanOrEqual(2);
          await videoEl.evaluate((el) => {
            (el as HTMLVideoElement).currentTime = 0;
          });
        }

        await maybeSaveReportScreenshot(page, `375-${locale}-video.png`);

        // Double tap right third moves currentTime forward ~10s (clamped to video duration)
        const vBox = await page.locator("#lesson-video video").boundingBox();
        const { beforeT, duration: durT } = await page.locator("#lesson-video video").evaluate((el) => {
          const v = el as HTMLVideoElement;
          return { beforeT: v.currentTime, duration: v.duration };
        });
        await page.locator("#lesson-video video").dblclick({ position: { x: vBox!.width * 0.85, y: vBox!.height * 0.5 } });
        await expect(page.getByTestId("video-ripple-forward")).toBeVisible();
        const afterT = await page.locator("#lesson-video video").evaluate((el) => (el as HTMLVideoElement).currentTime);
        expect(afterT).toBeGreaterThanOrEqual(Math.min(durT, beforeT + 10) - 0.5);

        // Video end overlay screenshot & flow
        await page.locator("#lesson-video video").evaluate((el) => el.dispatchEvent(new Event("ended")));
        const endOverlay = page.getByTestId("video-ended-next-prompt");
        await expect(endOverlay).toBeVisible();
        await maybeSaveReportScreenshot(page, `375-${locale}-end-overlay.png`);
        await endOverlay.getByRole("button", { name: isAr ? /المتابعة الآن/ : /Continuer maintenant/ }).click();

        // Flashcards screenshot (wait until 220ms stage slide settles)
        await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");
        await expect
          .poll(async () => {
            const vp = await page.locator(".lesson-stage-viewport").boundingBox();
            const panel = await page.locator('[data-stage-panel="recall"]').boundingBox();
            return vp && panel ? Math.abs(panel.x - vp.x) : 999;
          })
          .toBeLessThanOrEqual(1);

        if (isAr) {
          // Arabic: primary bottom button arrow points left (RTL horizontal flip)
          const arrowDirectionOk = await page.evaluate(() => {
            const svg = document.querySelector("[data-stage-primary-cta] svg");
            if (!svg) return false;
            const style = getComputedStyle(svg);
            const rot = style.rotate;
            const transform = style.transform;
            return (
              style.scale.trim().startsWith("-1") ||
              rot === "180deg" ||
              rot.includes("180deg") ||
              (transform !== "none" && transform.includes("-1"))
            );
          });
          expect(arrowDirectionOk).toBe(true);
        }
        await maybeSaveReportScreenshot(page, `375-${locale}-flashcards.png`);

        // Quiz screenshot (wait until 220ms stage slide settles)
        await page.locator("[data-stage-primary-cta]").click();
        await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "quiz");
        await expect
          .poll(async () => {
            const vp = await page.locator(".lesson-stage-viewport").boundingBox();
            const panel = await page.locator('[data-stage-panel="quiz"]').boundingBox();
            return vp && panel ? Math.abs(panel.x - vp.x) : 999;
          })
          .toBeLessThanOrEqual(1);
        await maybeSaveReportScreenshot(page, `375-${locale}-quiz.png`);

        // Mobile immersive fullscreen fallback across Video -> Flashcards -> Quiz
        await page.locator('[data-stage-tab="video"]').click();
        await page.evaluate(() => {
          Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
            value: undefined,
            configurable: true,
          });
          Object.defineProperty(HTMLElement.prototype, "webkitRequestFullscreen", {
            value: undefined,
            configurable: true,
          });
        });
        await page.locator("[data-player-fullscreen-toggle]").click();
        await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-immersive/);
        await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-fullscreen/);

        // Tap video center to show YouTube-style overlay controls, then switch to Flashcards via compact stage menu
        const fsVideoBox = await page.locator("#lesson-video video").boundingBox();
        await page.touchscreen.tap(fsVideoBox!.x + fsVideoBox!.width * 0.5, fsVideoBox!.y + fsVideoBox!.height * 0.5);
        await expect(page.getByTestId("fs-controls-top")).toBeVisible();
        await maybeSaveReportScreenshot(page, `375-${locale}-fullscreen.png`);

        await page.locator("[data-stage-compact-menu-trigger]").click();
        await page.locator('[data-stage-compact-menu] [data-stage-tab="recall"]').click();
        await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");
        await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-immersive/);

        await page.locator("[data-stage-primary-cta]").click();
        await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "quiz");
        await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-immersive/);

        // Monitor every animation frame across transition to ensure zero flash of normal page layout at 375px
        await page.evaluate(() => {
          (window as unknown as { __flashDetected?: boolean; __flashStop?: boolean }).__flashDetected = false;
          (window as unknown as { __flashStop?: boolean }).__flashStop = false;
          const watch = () => {
            if ((window as unknown as { __flashStop?: boolean }).__flashStop) return;
            const rootFs = document.documentElement.dataset.lessonFullscreen === "true";
            const shell = document.querySelector(".lesson-stage-shell");
            if (shell && !shell.classList.contains("is-fullscreen") && !rootFs) {
              (window as unknown as { __flashDetected?: boolean }).__flashDetected = true;
            }
            requestAnimationFrame(watch);
          };
          requestAnimationFrame(watch);
        });

        // Advance from Lesson 1 Quiz -> Lesson 2 via Primary CTA while in immersive fullscreen
        await page.locator("[data-stage-primary-cta]").click();
        await expect(page).toHaveURL(new RegExp(`lesson=${lesson2Id}`), { timeout: 10_000 });
        await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "video");
        await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-immersive/);
        await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-fullscreen/);
        await waitForVideoHydrated(page);
        await expect
          .poll(() => page.locator("#lesson-video video").evaluate((el) => !(el as HTMLVideoElement).paused))
          .toBe(true);

        const flashed = await page.evaluate(() => {
          (window as unknown as { __flashStop?: boolean }).__flashStop = true;
          return (window as unknown as { __flashDetected?: boolean }).__flashDetected ?? false;
        });
        expect(flashed, `${locale} 375px cross-lesson transition must not flash non-fullscreen layout`).toBe(false);
        await maybeSaveReportScreenshot(page, `375-${locale}-lesson2-fullscreen.png`);

        // Exit fullscreen on Lesson 2 -> reload -> NOT in fullscreen
        await page.locator("[data-stage-exit-fullscreen]").click();
        await expect(page.locator(".lesson-stage-shell")).not.toHaveClass(/is-fullscreen/);
        await page.reload();
        await waitForVideoHydrated(page);
        await expect(page.locator(".lesson-stage-shell")).not.toHaveClass(/is-fullscreen/);
        await expect(page.locator(".lesson-stage-shell")).not.toHaveClass(/is-immersive/);

        // Passed-quiz 5s countdown at 375px -> Lesson 2 opens in immersive fullscreen on Video stage
        await page.goto(`/${locale}/apprendre/trouble-spectre-autisme-accompagnement-scolaire?lesson=${lesson1Id}`);
        await waitForVideoHydrated(page);
        await page.evaluate(() => {
          Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
            value: undefined,
            configurable: true,
          });
          Object.defineProperty(HTMLElement.prototype, "webkitRequestFullscreen", {
            value: undefined,
            configurable: true,
          });
        });
        await page.locator("[data-player-fullscreen-toggle]").click();
        await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-immersive/);
        await page.locator("#lesson-video video").click({ position: { x: 40, y: 80 } });
        await page.locator("[data-stage-compact-menu-trigger]").click();
        await page.locator('[data-stage-compact-menu] [data-stage-tab="quiz"]').click();
        await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "quiz");
        await passLesson1Quiz(page, isAr);

        await expect(page).toHaveURL(new RegExp(`lesson=${lesson2Id}`), { timeout: 12_000 });
        await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "video");
        await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-immersive/);
        await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-fullscreen/);
        await waitForVideoHydrated(page);
        await expect
          .poll(() => page.locator("#lesson-video video").evaluate((el) => !(el as HTMLVideoElement).paused))
          .toBe(true);

        await page.locator("[data-stage-exit-fullscreen]").click();
        await expect(page.locator(".lesson-stage-shell")).not.toHaveClass(/is-fullscreen/);
        await page.reload();
        await waitForVideoHydrated(page);
        await expect(page.locator(".lesson-stage-shell")).not.toHaveClass(/is-fullscreen/);
      }
    } finally {
      await context.close();
    }
  });

  test("375px hung requestFullscreen promise falls back to CSS .is-immersive within 1.5s and cleans up scroll lock on exit", async ({
    browser,
  }) => {
    expect(learner).toBeTruthy();
    expect(lesson1Id).toBeTruthy();

    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();

    try {
      await signInWithIsolatedUser(page, learner!, "DemoLearner!2026");
      await page.goto(
        `/fr/apprendre/trouble-spectre-autisme-accompagnement-scolaire?lesson=${lesson1Id}`,
      );
      await waitForVideoHydrated(page);

      await page.evaluate(() => {
        Object.defineProperty(document, "fullscreenEnabled", {
          value: true,
          configurable: true,
        });
        Object.defineProperty(Element.prototype, "requestFullscreen", {
          value: () => new Promise<void>(() => {}),
          configurable: true,
        });
        Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
          value: () => new Promise<void>(() => {}),
          configurable: true,
        });
        Object.defineProperty(HTMLElement.prototype, "webkitRequestFullscreen", {
          value: undefined,
          configurable: true,
        });
      });

      const t0 = Date.now();
      await page.locator("[data-player-fullscreen-toggle]").click();
      await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-immersive/, {
        timeout: 1500,
      });
      await expect(page.locator(".lesson-stage-shell")).toHaveClass(/is-fullscreen/, {
        timeout: 1500,
      });
      expect(Date.now() - t0).toBeLessThan(1500);

      // Exit fullscreen -> wake controls cleanly & scroll lock is restored cleanly
      await page.locator("#lesson-video video").click({ position: { x: 40, y: 80 } });
      await page.locator("[data-stage-exit-fullscreen]").click();
      await expect(page.locator(".lesson-stage-shell")).not.toHaveClass(/is-fullscreen/);
      await expect(page.locator(".lesson-stage-shell")).not.toHaveClass(/is-immersive/);
      const bodyPos = await page.evaluate(() => document.body.style.position);
      expect(bodyPos).toBe("");
    } finally {
      await context.close();
    }
  });

  test("1440px & 375px FR & AR no-video lesson shows actionable document stage, no empty dark box, fills fullscreen cleanly with bottom-pinned CTA", async ({
    browser,
  }) => {
    expect(learner).toBeTruthy();
    expect(lesson3Id).toBeTruthy();

    const viewports = [
      { width: 375, height: 812, isMobile: true, tag: "375" as const },
      { width: 1440, height: 900, isMobile: false, tag: "1440" as const },
    ];

    for (const vp of viewports) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        isMobile: vp.isMobile,
        hasTouch: vp.isMobile,
      });
      const page = await context.newPage();

      try {
        await signInWithIsolatedUser(page, learner!, "DemoLearner!2026");

        for (const locale of ["fr", "ar"] as const) {
          await page.goto(
            `/${locale}/apprendre/trouble-spectre-autisme-accompagnement-scolaire?lesson=${lesson3Id}`,
          );
          const shell = page.locator(".lesson-stage-shell");
          await expect(shell).toBeVisible();
          await expect(shell).toHaveAttribute("data-active-stage", "document");

          // No empty decorative placeholder box
          await expect(page.locator(".course-room-placeholder")).toHaveCount(0);

          const docStage = page.locator('[data-testid="lesson-document-stage"]');
          await expect(docStage).toBeVisible();

          const docAction = page.locator("[data-lesson-document-action]");
          await expect(docAction).toBeVisible();
          await expect(docAction).toHaveAttribute("target", "_blank");
          const relAttr = await docAction.getAttribute("rel");
          expect(relAttr ?? "").toContain("noreferrer");

          const primaryCta = page.locator("[data-stage-primary-cta]");
          await expect(primaryCta).toBeVisible();

          // Check no horizontal overflow and compact document stage fit in initial viewport
          const normalMetrics = await page.evaluate(() => {
            const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
            const actionRect = document
              .querySelector("[data-lesson-document-action]")
              ?.getBoundingClientRect();
            const docStageRect = document
              .querySelector('[data-testid="lesson-document-stage"]')
              ?.getBoundingClientRect();
            return {
              overflow,
              innerHeight: window.innerHeight,
              actionBottom: actionRect ? actionRect.bottom : -1,
              docStageHeight: docStageRect ? docStageRect.height : 0,
            };
          });
          expect(normalMetrics.overflow, `${vp.tag} ${locale} horizontal overflow`).toBeLessThanOrEqual(2);
          expect(normalMetrics.docStageHeight).toBeGreaterThan(60);
          expect(normalMetrics.actionBottom).toBeLessThanOrEqual(normalMetrics.innerHeight);

          if (vp.tag === "375") {
            await maybeSaveReportScreenshot(page, `375-${locale}-novideo.png`);
          }

          // Enter fullscreen (native or immersive) -> light background, fills height, CTA pinned to bottom
          await page.locator("[data-player-fullscreen-toggle]").click();
          await expect(shell).toHaveAttribute("data-fullscreen", "true");
          await expect(docAction).toBeVisible();

          const fsMetrics = await page.evaluate(() => {
            const shellEl = document.querySelector(".lesson-stage-shell") as HTMLElement | null;
            const viewportEl = document.querySelector(".lesson-stage-viewport") as HTMLElement | null;
            const ctaEl = document.querySelector("[data-stage-primary-cta]") as HTMLElement | null;
            return {
              shellBg: shellEl ? getComputedStyle(shellEl).backgroundColor : "",
              viewportHeight: viewportEl ? viewportEl.getBoundingClientRect().height : 0,
              innerHeight: window.innerHeight,
              ctaBottom: ctaEl ? ctaEl.getBoundingClientRect().bottom : -1,
              overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            };
          });

          expect(fsMetrics.shellBg).not.toBe("rgb(11, 23, 42)");
          expect(fsMetrics.viewportHeight).toBeGreaterThanOrEqual(fsMetrics.innerHeight * 0.5);
          expect(fsMetrics.ctaBottom).toBeLessThanOrEqual(fsMetrics.innerHeight);
          expect(fsMetrics.innerHeight - fsMetrics.ctaBottom).toBeLessThanOrEqual(24);
          expect(fsMetrics.overflow).toBeLessThanOrEqual(2);

          if (vp.tag === "375") {
            await maybeSaveReportScreenshot(page, `375-${locale}-novideo-fullscreen.png`);
          }

          await page.locator("[data-stage-exit-fullscreen]").click();
          await expect(shell).toHaveAttribute("data-fullscreen", "false");
        }
      } finally {
        await context.close();
      }
    }
  });
});

