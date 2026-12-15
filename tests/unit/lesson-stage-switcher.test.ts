import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("course room stage switcher wires video, recall, and quiz panels side-by-side with RTL and a11y contracts", async () => {
  const [workspaceSrc, recallSrc, pageSrc, cssSrc] = await Promise.all([
    readFile("src/components/learning/LessonStageWorkspace.tsx", "utf8"),
    readFile("src/components/learning/LessonRecall.tsx", "utf8"),
    readFile("src/app/[locale]/(learner)/apprendre/[slug]/page.tsx", "utf8"),
    readFile("src/app/[locale]/(learner)/apprendre/[slug]/course-room.css", "utf8"),
  ]);

  assert.equal(workspaceSrc.includes('role="tablist"'), true);
  assert.equal(workspaceSrc.includes('role="tab"'), true);
  assert.equal(workspaceSrc.includes('role="tabpanel"'), true);
  assert.equal(workspaceSrc.includes("inert={resolvedStage !=="), true);
  assert.equal(workspaceSrc.includes("baseTranslatePercent"), true);
  assert.equal(workspaceSrc.includes("#lesson-video"), true);
  assert.equal(workspaceSrc.includes("#lesson-recall"), true);
  assert.equal(workspaceSrc.includes("#validation-quiz"), true);
  assert.equal(workspaceSrc.includes("anei:seek-video"), true);

  assert.equal(recallSrc.includes("requestFullscreen"), true);
  assert.equal(recallSrc.includes("isCssFullscreen"), true);
  assert.equal(recallSrc.includes('event.key === "Escape"'), true);
  assert.equal(recallSrc.includes("{activeIndex + 1} / {cards.length}"), true);

  assert.equal(pageSrc.includes("<LessonStageWorkspace"), true);
  assert.equal(pageSrc.includes('id="transcript"'), true);

  assert.equal(cssSrc.includes(".lesson-stage-track"), true);
  assert.equal(cssSrc.includes(".lesson-recall.is-fullscreen"), true);
  assert.equal(cssSrc.includes("prefers-reduced-motion: reduce"), true);
});
