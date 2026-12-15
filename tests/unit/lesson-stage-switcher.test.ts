import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

test("course room stage switcher wires video, recall, and quiz panels side-by-side with unified fullscreen, RTL and a11y contracts", async () => {
  const [workspaceSrc, fullscreenSrc, recallSrc, pageSrc, cssSrc] = await Promise.all([
    readFile("src/components/learning/LessonStageWorkspace.tsx", "utf8"),
    readFile("src/components/learning/useStageFullscreen.ts", "utf8"),
    readFile("src/components/learning/LessonRecall.tsx", "utf8"),
    readFile("src/app/[locale]/(learner)/apprendre/[slug]/page.tsx", "utf8"),
    readFile("src/app/[locale]/(learner)/apprendre/[slug]/course-room.css", "utf8"),
  ]);

  assert.equal(existsSync("src/components/learning/LessonPlaybackToolbar.tsx"), false);
  assert.equal(existsSync("src/app/[locale]/(learner)/apprendre/[slug]/layout.tsx"), true);
  assert.equal(existsSync("src/components/learning/CourseFullscreenHost.tsx"), true);
  assert.equal(cssSrc.includes(".lesson-playback-toolbar"), false);

  const [layoutSrc, hostSrc, videoPlayerSrc] = await Promise.all([
    readFile("src/app/[locale]/(learner)/apprendre/[slug]/layout.tsx", "utf8"),
    readFile("src/components/learning/CourseFullscreenHost.tsx", "utf8"),
    readFile("src/components/learning/VideoLessonPlayer.tsx", "utf8"),
  ]);

  assert.equal(layoutSrc.includes("<CourseFullscreenHost"), true);
  assert.equal(hostSrc.includes("COURSE_FULLSCREEN_STORAGE_KEY"), true);
  assert.equal(videoPlayerSrc.includes("hasPendingNextLessonAutoplay"), true);
  assert.equal(videoPlayerSrc.includes("video-tap-for-sound"), true);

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

  assert.equal(fullscreenSrc.includes("requestFullscreen"), true);
  assert.equal(fullscreenSrc.includes("isImmersive"), true);
  assert.equal(fullscreenSrc.includes("pushState"), true);
  assert.equal(fullscreenSrc.includes('event.key === "Escape"'), true);
  assert.equal(fullscreenSrc.includes("clearCourseFullscreenPersisted"), true);

  assert.equal(recallSrc.includes("requestFullscreen"), false);
  assert.equal(recallSrc.includes("{activeIndex + 1} / {cards.length}"), true);
  assert.equal(recallSrc.includes("/api/learning/reviews"), true);

  assert.equal(pageSrc.includes("<LessonStageWorkspace"), true);
  assert.equal(pageSrc.includes('id="transcript"'), true);

  assert.equal(cssSrc.includes(".lesson-stage-track"), true);
  assert.equal(cssSrc.includes(".lesson-stage-shell.is-fullscreen"), true);
  assert.equal(cssSrc.includes(".course-fullscreen-host:fullscreen"), true);
  assert.equal(cssSrc.includes("prefers-reduced-motion: reduce"), true);
});
