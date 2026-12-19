import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

// The course room page renders its lesson stage from a sibling server component.
const readCourseRoomPage = async () => (await Promise.all([
  readFile("src/app/[locale]/(learner)/apprendre/[slug]/page.tsx", "utf8"),
  readFile("src/app/[locale]/(learner)/apprendre/[slug]/lesson-stage.tsx", "utf8"),
])).join("\n");

test("course room stage switcher wires video, recall, and quiz panels side-by-side with unified fullscreen, RTL and a11y contracts", async () => {
  const [workspaceSrc, fullscreenSrc, recallSrc, pageSrc, cssSrc] = await Promise.all([
    readFile("src/components/learning/LessonStageWorkspace.tsx", "utf8"),
    readFile("src/components/learning/useStageFullscreen.ts", "utf8"),
    readFile("src/components/learning/LessonRecall.tsx", "utf8"),
    readCourseRoomPage(),
    readFile("src/app/[locale]/(learner)/apprendre/[slug]/course-room.css", "utf8"),
  ]);

  assert.equal(existsSync("src/components/learning/LessonPlaybackToolbar.tsx"), false);
  assert.equal(existsSync("src/app/[locale]/(learner)/apprendre/[slug]/layout.tsx"), true);
  assert.equal(existsSync("src/components/learning/CourseFullscreenHost.tsx"), true);
  assert.equal(cssSrc.includes(".lesson-playback-toolbar"), false);

  const [
    layoutSrc,
    hostSrc,
    videoPlayerSrc,
    fullscreenHelperSrc,
    docStageSrc,
  ] = await Promise.all([
    readFile("src/app/[locale]/(learner)/apprendre/[slug]/layout.tsx", "utf8"),
    readFile("src/components/learning/CourseFullscreenHost.tsx", "utf8"),
    readFile("src/components/learning/VideoLessonPlayer.tsx", "utf8"),
    readFile("src/components/learning/stage-fullscreen-request.ts", "utf8"),
    readFile("src/components/learning/LessonDocumentStage.tsx", "utf8"),
  ]);

  assert.equal(layoutSrc.includes("<CourseFullscreenHost"), true);
  assert.equal(hostSrc.includes("COURSE_FULLSCREEN_STORAGE_KEY"), true);
  assert.equal(videoPlayerSrc.includes("hasPendingNextLessonAutoplay"), true);
  // The shared control layer (player/PlayerFrame) renders the tap-for-sound pill for every player.
  const playerFrameSrc = await readFile("src/components/learning/player/PlayerFrame.tsx", "utf8");
  assert.equal(playerFrameSrc.includes("video-tap-for-sound"), true);
  assert.equal(videoPlayerSrc.includes("setAutoMuted(true)"), true);

  assert.equal(workspaceSrc.includes('role="tablist"'), true);
  assert.equal(workspaceSrc.includes('role="tab"'), true);
  assert.equal(workspaceSrc.includes('role="tabpanel"'), true);
  assert.equal(workspaceSrc.includes("inert={resolvedStage !=="), true);
  assert.equal(workspaceSrc.includes("baseTranslatePercent"), true);
  assert.equal(workspaceSrc.includes("#lesson-video"), true);
  assert.equal(workspaceSrc.includes("#lesson-recall"), true);
  assert.equal(workspaceSrc.includes("#validation-quiz"), true);
  assert.equal(workspaceSrc.includes("anei:seek-video"), true);
  assert.equal(workspaceSrc.includes("useStageFullscreen"), true);
  assert.equal(workspaceSrc.includes("data-stage-primary-cta"), true);
  assert.equal(workspaceSrc.includes('id="lesson-document"'), true);

  assert.equal(fullscreenHelperSrc.includes("requestFullscreen"), true);
  assert.equal(fullscreenHelperSrc.includes("NATIVE_FULLSCREEN_TIMEOUT_MS = 750"), true);
  assert.equal(fullscreenSrc.includes("requestNativeFullscreenWithTimeout"), true);
  assert.equal(fullscreenSrc.includes("isImmersive"), true);
  assert.equal(fullscreenSrc.includes("pushState"), true);
  assert.equal(fullscreenSrc.includes('event.key === "Escape"'), true);
  assert.equal(fullscreenSrc.includes("clearCourseFullscreenPersisted"), true);

  assert.equal(docStageSrc.includes("data-lesson-document-action"), true);
  assert.equal(docStageSrc.includes('target="_blank"'), true);

  assert.equal(recallSrc.includes("requestFullscreen"), false);
  assert.equal(recallSrc.includes("{activeIndex + 1} / {cards.length}"), true);
  assert.equal(recallSrc.includes("/api/learning/reviews"), true);

  assert.equal(pageSrc.includes("<LessonStageWorkspace"), true);
  assert.equal(pageSrc.includes("<LessonDocumentStage"), true);
  assert.equal(pageSrc.includes('id="transcript"'), true);

  assert.equal(cssSrc.includes(".lesson-stage-track"), true);
  assert.equal(cssSrc.includes(".lesson-stage-shell.is-fullscreen"), true);
  assert.equal(cssSrc.includes(".course-fullscreen-host:fullscreen"), true);
  assert.equal(cssSrc.includes(".lesson-doc-stage"), true);
  assert.equal(cssSrc.includes("prefers-reduced-motion: reduce"), true);
});

test("requestNativeFullscreenWithTimeout handles resolved, rejected, hung timeout, and late settlement cleanly", async () => {
  const { requestNativeFullscreenWithTimeout } = await import(
    "../../src/components/learning/stage-fullscreen-request"
  );

  // 1. Resolves immediately and sets fullscreenElement -> "native"
  {
    const doc: { fullscreenEnabled: boolean; fullscreenElement: unknown } = {
      fullscreenEnabled: true,
      fullscreenElement: null,
    };
    const targetEl = {
      requestFullscreen: async () => {
        doc.fullscreenElement = targetEl;
      },
    };
    const outcome = await requestNativeFullscreenWithTimeout({
      targetEl,
      doc,
      timeoutMs: 80,
    });
    assert.equal(outcome, "native");
  }

  // 2. Rejects -> falls back to "immersive"
  {
    const doc = { fullscreenEnabled: true, fullscreenElement: null };
    const targetEl = {
      requestFullscreen: () => Promise.reject(new Error("User gesture required")),
    };
    const outcome = await requestNativeFullscreenWithTimeout({
      targetEl,
      doc,
      timeoutMs: 80,
    });
    assert.equal(outcome, "immersive");
  }

  // 3. Never settles -> falls back to "immersive" at timeoutMs; late resolve while still active calls onLateNativeResolve
  {
    let resolveLate!: () => void;
    let lateResolvedCalled = 0;
    const doc: { fullscreenEnabled: boolean; fullscreenElement: unknown } = {
      fullscreenEnabled: true,
      fullscreenElement: null,
    };
    const targetEl = {
      requestFullscreen: () =>
        new Promise<void>((res) => {
          resolveLate = res;
        }),
    };
    const t0 = Date.now();
    const outcome = await requestNativeFullscreenWithTimeout({
      targetEl,
      doc,
      timeoutMs: 60,
      isAttemptCancelled: () => false,
      onLateNativeResolve: () => {
        lateResolvedCalled += 1;
      },
    });
    const elapsed = Date.now() - t0;
    assert.equal(outcome, "immersive");
    assert.ok(elapsed < 400, `Expected timeout well under 400ms, got ${elapsed}ms`);

    // Simulate browser settling late after entering native fullscreen
    doc.fullscreenElement = targetEl;
    resolveLate();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(lateResolvedCalled, 1);
  }

  // 4. Never settles -> user cancels before late resolution -> calls exitFullscreen cleanly without calling onLateNativeResolve
  {
    let resolveLate!: () => void;
    let lateResolvedCalled = 0;
    let exited = 0;
    const doc: {
      fullscreenEnabled: boolean;
      fullscreenElement: unknown;
      exitFullscreen: () => Promise<void>;
    } = {
      fullscreenEnabled: true,
      fullscreenElement: null,
      exitFullscreen: async () => {
        exited += 1;
        doc.fullscreenElement = null;
      },
    };
    const targetEl = {
      requestFullscreen: () =>
        new Promise<void>((res) => {
          resolveLate = res;
        }),
    };
    let cancelled = false;
    const outcome = await requestNativeFullscreenWithTimeout({
      targetEl,
      doc,
      timeoutMs: 50,
      isAttemptCancelled: () => cancelled,
      onLateNativeResolve: () => {
        lateResolvedCalled += 1;
      },
    });
    assert.equal(outcome, "immersive");
    cancelled = true;
    doc.fullscreenElement = targetEl;
    resolveLate();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(lateResolvedCalled, 0);
    assert.equal(exited, 1);
  }
});

test("Round 3 player ergonomics: removes fixed heights/tab-counts, uses --font-arabic and rtl:-scale-x-100, and adds mini-progress & cues", async () => {
  const [
    workspaceSrc,
    videoSrc,
    streamSrc,
    ytSrc,
    quizSrc,
    endOverlaySrc,
    pageSrc,
    cssSrc,
  ] = await Promise.all([
    readFile("src/components/learning/LessonStageWorkspace.tsx", "utf8"),
    readFile("src/components/learning/VideoLessonPlayer.tsx", "utf8"),
    readFile("src/components/learning/StreamLessonPlayer.tsx", "utf8"),
    readFile("src/components/learning/YoutubeLessonPlayer.tsx", "utf8"),
    readFile("src/components/learning/LessonValidationQuiz.tsx", "utf8"),
    readFile("src/components/learning/VideoEndOverlay.tsx", "utf8"),
    readCourseRoomPage(),
    readFile("src/app/[locale]/(learner)/apprendre/[slug]/course-room.css", "utf8"),
  ]);

  // No second count badge inside stage tabs and no fixed 500px/550px stage height
  assert.equal(workspaceSrc.includes("course-lesson-tab-count"), false);
  assert.equal(cssSrc.includes("course-lesson-tab-count"), false);
  assert.equal(cssSrc.includes("--lesson-stage-h"), false);

  // Fonts and RTL chevron mirroring
  assert.equal(cssSrc.includes("--font-cairo"), false);
  assert.ok(cssSrc.includes("--font-arabic"));
  assert.equal(videoSrc.includes("--font-fraunces"), false);
  // Native, Stream and YouTube players all render the shared control layer.
  const frameSrc = await readFile("src/components/learning/player/PlayerFrame.tsx", "utf8");
  const timelineSrc = await readFile("src/components/learning/player/Timeline.tsx", "utf8");
  for (const src of [videoSrc, streamSrc, ytSrc, frameSrc]) {
    assert.equal(src.includes("rtl:rotate-180"), false);
  }
  assert.ok(videoSrc.includes("<PlayerFrame") && ytSrc.includes("<PlayerFrame") && streamSrc.includes("<VideoLessonPlayer"));
  assert.ok(frameSrc.includes("data-player-seek-back"));
  assert.ok(frameSrc.includes("data-player-seek-forward"));

  // True fullscreen video fill + overlay auto-hide
  assert.ok(cssSrc.includes(".is-fullscreen[data-active-stage=\"video\"] .lesson-video-media"));
  assert.ok(cssSrc.includes("object-fit: contain"));
  assert.ok(cssSrc.includes(".is-overlay-hidden .lesson-stage-topbar"));

  // Smoother learning + bilingual units
  assert.ok(workspaceSrc.includes("lesson-stage-mini-progress"));
  assert.ok(timelineSrc.includes("video-timeline-tooltip"));
  assert.ok(quizSrc.includes("nextLessonDurationMinutes"));
  assert.ok(endOverlaySrc.includes("thumbnailUrl"));
  assert.ok(pageSrc.includes('ar ? "د" : "min"'));
  assert.ok(pageSrc.includes('ar ? "س" : "h"'));

  // Helper safety in non-DOM / SSR contexts
  const controlsMod = await import("../../src/components/learning/useLessonVideoControls");
  assert.equal(controlsMod.hasSeenDoubleTapHint(), true);
  assert.equal(controlsMod.isTouchCapableDevice(), false);
  assert.doesNotThrow(() => controlsMod.markDoubleTapHintSeen());
  assert.doesNotThrow(() => controlsMod.triggerHapticTick());
});


