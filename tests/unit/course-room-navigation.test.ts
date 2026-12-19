import test from "node:test";
import assert from "node:assert/strict";
import { createLessonClock } from "../../src/components/learning/LessonStageContext";
import {
  formatLessonTime, groupOutline, lessonCountLabel, lessonMediaKind, lessonProgressSummary, nextLessonAfter,
  remainingMinutes,
} from "../../src/app/[locale]/(learner)/apprendre/[slug]/course-navigation";

const lessons = [
  { id: "a", moduleId: "first" },
  { id: "b", moduleId: "first" },
  { id: "c", moduleId: "second" },
];

test("outline keeps module order, omits empty modules and puts unassigned lessons last", () => {
  const groups = groupOutline([{ id: "second" }, { id: "empty" }, { id: "first" }], [
    { id: "x", moduleId: null }, ...lessons, { id: "y", moduleId: "deleted" },
  ]);
  assert.deepEqual(groups.map(g => [g.module?.id, g.lessons.map(l => l.id)]),
    [["second", ["c"]], ["first", ["a", "b"]], [undefined, ["x", "y"]]]);
  assert.deepEqual(groupOutline([], []), []);
});

test("module progress counts only lessons in the group and handles empty courses", () => {
  const done = new Set(["a", "b", "elsewhere"]);
  assert.deepEqual(lessonProgressSummary(lessons, done), { total: 3, done: 2, percent: 67 });
  assert.deepEqual(lessonProgressSummary([], done), { total: 0, done: 0, percent: 0 });
  assert.equal(lessonProgressSummary(lessons.slice(0, 2), done).percent, 100);
});

test("next lesson skips completed lessons, returns to gaps and stops at the end of review", () => {
  const done = new Set(["b", "c"]);
  assert.equal(nextLessonAfter(lessons, 0, new Set(["b"]))?.id, "c");
  assert.equal(nextLessonAfter(lessons, 2, done)?.id, "a");
  done.add("a");
  assert.equal(nextLessonAfter(lessons, 0, done)?.id, "b");
  assert.equal(nextLessonAfter(lessons, 2, done), undefined);
  assert.equal(nextLessonAfter(lessons, -1, done), undefined);
  assert.equal(nextLessonAfter([], 0, done), undefined);
});

test("note timestamps truncate fractions and include hours only when needed", () => {
  assert.deepEqual([-1, NaN, 0, 61.9, 3599, 3600, 3667].map(formatLessonTime),
    ["0:00", "0:00", "0:00", "1:01", "59:59", "1:00:00", "1:01:07"]);
});

test("lesson time left rounds up without inventing time for unknown or finished media", () => {
  assert.equal(remainingMinutes(181, 120), 2);
  assert.equal(remainingMinutes(0, 0), 0);
  assert.equal(remainingMinutes(60, 72), 0);
  assert.equal(remainingMinutes(60, -1), 1);
});

test("the stage clock isolates lessons, ignores invalid ticks and unsubscribes cleanly", () => {
  const first = createLessonClock(32);
  const second = createLessonClock();
  const samples: number[] = [];
  const unsubscribe = first.subscribe(() => samples.push(first.read()));
  for (const seconds of [32, 32.4, NaN, -1, Infinity, 7]) first.report(seconds);
  unsubscribe();
  first.report(9);
  assert.deepEqual(samples, [32.4, 7]);
  assert.equal(first.read(), 9);
  assert.equal(second.read(), 0);
});

test("media kind needs a provider reference for embeds and falls back to the uploaded file", () => {
  const lesson = { mediaProvider: "internal", mediaRef: null, videoUrl: null };
  assert.equal(lessonMediaKind(lesson), "none");
  assert.equal(lessonMediaKind({ ...lesson, videoUrl: "/v.mp4" }), "native");
  assert.equal(lessonMediaKind({ ...lesson, mediaProvider: "youtube", mediaRef: "abc" }), "youtube");
  assert.equal(lessonMediaKind({ ...lesson, mediaProvider: "youtube", videoUrl: "/v.mp4" }), "native");
  assert.equal(lessonMediaKind({ ...lesson, mediaProvider: "cloudflare_stream", mediaRef: "uid" }), "stream");
  assert.equal(lessonMediaKind({ ...lesson, mediaProvider: "cloudflare_stream" }), "none");
});

test("lesson count reads naturally in each language", () => {
  assert.equal(lessonCountLabel("fr", 2, 5), "2 sur 5 leçons");
  assert.equal(lessonCountLabel("fr", 0, 1), "0 sur 1 leçon");
  assert.equal(lessonCountLabel("en", 1, 1), "1 of 1 lesson");
  assert.equal(lessonCountLabel("ar", 3, 7), "3 من 7 دروس");
});
