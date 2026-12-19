import test from "node:test";
import assert from "node:assert/strict";
import {
  clamp, createClock, episodeModules, episodeState, formatTime, gestureAction, isSafeLessonHref, qualityChoices,
  resumePosition, shortcut, speedFor, speeds, stepSpeed, storageKeys, tapSide,
} from "../../src/components/learning/player/playback";

test("holding overrides the selected speed without changing the stored preference", () => {
  for (const rate of [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]) {
    assert.equal(speedFor(rate, true), 2);
    assert.equal(speedFor(rate, false), rate);
  }
  assert.equal(speedFor(NaN), 1);
  assert.equal(speedFor(4), 1);
  assert.equal(stepSpeed(2, 1), 2);
  assert.equal(stepSpeed(0.5, -1), 0.5);
  assert.equal(stepSpeed(1.25, -1), 1);
  assert.notEqual(storageKeys("a", "x").speed, storageKeys("b", "x").speed);
  assert.equal(storageKeys("a", "x").speed, storageKeys("a", "y").speed);
  assert.notEqual(storageKeys("a", "x").position, storageKeys("a", "y").position);
});

test("physical gestures distinguish taps, stage swipes, dimming and volume in either locale", () => {
  assert.deepEqual([0.1, 0.5, 0.9].map(tapSide), ["left", "center", "right"]);
  assert.equal(gestureAction(0, 4, 6), "pending");
  assert.equal(gestureAction(0.4, 42, 4), "ignore");
  assert.equal(gestureAction(0.29, 2, -24), "brightness");
  assert.equal(gestureAction(0.71, 1, 50), "volume");
  // The middle stays free for the course room's swipe-down to close full screen.
  assert.equal(gestureAction(0.5, 0, 140), "ignore");
  assert.equal(gestureAction(0.35, 0, -60), "ignore");
  // Inline (not full screen) vertical swipes keep scrolling the page.
  assert.equal(gestureAction(0.2, 2, -40, false), "ignore");
  assert.equal(gestureAction(0.8, 2, 40, false), "ignore");
  assert.equal(gestureAction(0.2, 2, -40, true), "brightness");
  assert.equal(clamp(-0.01), 0);
  assert.equal(clamp(1.01), 1);
});

test("shortcuts distinguish five and ten second jumps, rates and percentages", () => {
  for (const [key, seconds] of [["J", -10], ["l", 10], ["ArrowLeft", -5], ["ArrowRight", 5]] as const) {
    assert.deepEqual(shortcut(key), { action: "seek", seconds });
  }
  for (let i = 0; i <= 9; i++) assert.deepEqual(shortcut(String(i)), { action: "jump", fraction: i / 10 });
  assert.deepEqual([" ", "k", "F", "M", "c", "?", "<", ">", "ArrowUp", "ArrowDown"].map(k => shortcut(k)?.action),
    ["play", "play", "fullscreen", "mute", "captions", "help", "speed", "speed", "volume", "volume"]);
  assert.equal(shortcut("Tab"), null);
});

test("resume prioritizes server progress and rejects terminal or invalid positions", () => {
  assert.equal(resumePosition(42, 70, 80), 42);
  assert.equal(resumePosition(0, 12.5, 80), 12.5);
  assert.equal(resumePosition(79.9, 34, 80), 0);
  assert.equal(resumePosition(0, Infinity, 80), 0);
  assert.equal(resumePosition(-1, -3, 80), 0);
  assert.equal(resumePosition(3, 0, NaN), 0);
});

test("time labels use tabular m:ss and h:mm:ss without invalid negatives", () => {
  assert.deepEqual([NaN, -1, 9.9, 60, 3599, 3601, 3723].map(formatTime),
    ["0:00", "0:00", "0:09", "1:00", "59:59", "1:00:01", "1:02:03"]);
});

test("speed menu offers 0.5x to 2x and steps stay inside the list", () => {
  assert.deepEqual(speeds, [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);
  let rate = 1;
  for (let i = 0; i < 10; i++) rate = stepSpeed(rate, 1);
  assert.equal(rate, 2);
  for (let i = 0; i < 10; i++) rate = stepSpeed(rate, -1);
  assert.equal(rate, 0.5);
  // An unknown stored rate (tampered storage) falls back to 1x before stepping.
  assert.equal(stepSpeed(3, 1), 1.25);
});

test("storage keys are scoped per learner and never leak raw ids into the key structure", () => {
  const keys = storageKeys("user:1/../x", "lesson 1");
  assert.ok(keys.speed.startsWith("anei:player:user:"));
  assert.equal(keys.speed.includes("/"), false);
  assert.equal(keys.position.includes(" "), false);
  assert.ok(storageKeys(undefined, "l").speed.startsWith("anei:player:device"));
});

test("only same-origin path links can be followed from the player", () => {
  assert.equal(isSafeLessonHref("/fr/apprendre/cours?lesson=2"), true);
  for (const href of [undefined, "", "//evil.test", "https://evil.test", "javascript:alert(1)", "/\\evil", "fr/x"]) {
    assert.equal(isSafeLessonHref(href), false, String(href));
  }
});

test("quality choices dedupe renditions, drop audio-only levels and sort highest first", () => {
  assert.deepEqual(qualityChoices([{ height: 360 }, { height: 1080 }, { height: 720 }, { height: 720 }, { height: 0 }, {}]), [
    { label: "1080p", index: 1 }, { label: "720p", index: 2 }, { label: "360p", index: 0 },
  ]);
  assert.deepEqual(qualityChoices([]), []);
});

test("episodes use the course outline when given and fall back to this lesson plus the next one", () => {
  const outline = [
    { title: "Module 1", lessons: [{ id: "a", title: "A", href: "/fr/apprendre/c?lesson=a", completed: true }, { id: "b", title: "B" }] },
    { title: "Vide", lessons: [] },
  ];
  assert.deepEqual(episodeModules({ modules: outline, lessonId: "b", title: "B", fallbackTitle: "Leçons" }), [outline[0]]);
  const fallback = episodeModules({
    lessonId: "b", title: "B", completed: false, courseTitle: "Cours", fallbackTitle: "Leçons",
    nextLessonHref: "/fr/apprendre/c?lesson=c", nextLessonTitle: "C",
  });
  assert.equal(fallback?.[0].title, "Cours");
  assert.deepEqual(fallback?.[0].lessons.map(lesson => lesson.id), ["b", "/fr/apprendre/c?lesson=c"]);
  assert.equal(episodeModules({ lessonId: "b", title: "B", fallbackTitle: "Leçons" }), undefined);
  assert.equal(episodeModules({ lessonId: "b", title: "B", fallbackTitle: "L", nextLessonHref: "//x", nextLessonTitle: "X" }), undefined);

  assert.deepEqual(episodeState({ id: "b", title: "B" }, "b"), { current: true, locked: false, playable: false });
  assert.deepEqual(episodeState({ id: "a", title: "A", href: "/fr/x" }, "b"), { current: false, locked: false, playable: true });
  assert.deepEqual(episodeState({ id: "a", title: "A", href: "/fr/x", locked: true }, "b"), { current: false, locked: true, playable: false });
  assert.deepEqual(episodeState({ id: "a", title: "A" }, "b"), { current: false, locked: true, playable: false });
});

test("the playback clock reads synchronously but notifies at most once per frame", () => {
  const frames: Array<() => void> = [];
  const globals = globalThis as unknown as Record<string, unknown>;
  const previous = [globals.requestAnimationFrame, globals.cancelAnimationFrame];
  globals.requestAnimationFrame = (callback: () => void) => frames.push(callback);
  globals.cancelAnimationFrame = () => {};
  try {
    const clock = createClock();
    let calls = 0;
    const unsubscribe = clock.subscribe(() => { calls++; });
    for (let i = 1; i <= 30; i++) clock.update(i / 4);
    assert.equal(clock.read(), 7.5);
    assert.equal(frames.length, 1);
    frames.shift()?.();
    assert.equal(calls, 1);
    clock.update(NaN);
    clock.update(7.5);
    assert.equal(frames.length, 0);
    unsubscribe();
  } finally {
    [globals.requestAnimationFrame, globals.cancelAnimationFrame] = previous;
  }
});
