import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  computeGroupLessonOrder,
  lessonFormat,
  moveOutlineLesson,
  reorderShortcut,
  studioChecklist,
  studioLabels,
  studioSections,
} from "../../src/components/admin/AdminCourseStudioUtils";

const complete = {
  objectives: { fr: ["Repérer les signes"], ar: ["التعرّف على العلامات"] },
  lessonCount: 3,
  missingMedia: 0,
  finalQuizReady: true,
  priceMillimes: 45_000,
  published: false,
};

test("studio steps follow the brief order with FR and AR labels", () => {
  assert.deepEqual([...studioSections], ["information", "programme", "lessons", "evaluation", "pricing", "publication"]);
  assert.deepEqual(Object.values(studioLabels("fr")),
    ["Informations", "Programme", "Médias", "Évaluations", "Tarif & accès", "Publication"]);
  for (const label of Object.values(studioLabels("ar"))) assert.match(label, /[؀-ۿ]/);
});

test("studioChecklist is ready only when every required step is done", () => {
  const ready = studioChecklist(complete);
  assert.equal(ready.ready, true);
  assert.deepEqual(ready.required, []);
  assert.equal(ready.done.publication, false, "publication is done only once published");
  assert.equal(studioChecklist({ ...complete, published: true }).done.publication, true);
});

test("studioChecklist blocks on missing objectives in either language", () => {
  for (const objectives of [null, { fr: ["Objectif"], ar: [] }, { fr: [], ar: ["هدف"] }, { fr: ["  "], ar: ["هدف"] }]) {
    const result = studioChecklist({ ...complete, objectives });
    assert.equal(result.done.information, false);
    assert.equal(result.ready, false);
    assert.ok(result.required.includes("information"));
  }
});

test("studioChecklist blocks on an empty programme and a missing final evaluation", () => {
  const empty = studioChecklist({ ...complete, lessonCount: 0 });
  assert.deepEqual(empty.required, ["programme"]);
  assert.equal(empty.done.lessons, false, "media cannot be complete without lessons");
  const noQuiz = studioChecklist({ ...complete, finalQuizReady: false });
  assert.deepEqual(noQuiz.required, ["evaluation"]);
});

test("studioChecklist treats media as recommended, not required", () => {
  const result = studioChecklist({ ...complete, missingMedia: 2 });
  assert.equal(result.done.lessons, false);
  assert.equal(result.ready, true);
});

test("studioChecklist accepts free courses and rejects invalid prices", () => {
  assert.equal(studioChecklist({ ...complete, priceMillimes: 0 }).done.pricing, true);
  for (const priceMillimes of [-1, 1.5, 100_000_001, Number.NaN]) {
    const result = studioChecklist({ ...complete, priceMillimes });
    assert.equal(result.done.pricing, false);
    assert.ok(result.required.includes("pricing"));
  }
});

test("lessonFormat detects video, document and quiz lessons", () => {
  assert.equal(lessonFormat({ videoUrl: "videos/a.mp4", mediaProvider: "internal" }, 0), "video");
  assert.equal(lessonFormat({ mediaProvider: "youtube", mediaRef: "abc" }, 0), "video");
  assert.equal(lessonFormat({ mediaProvider: "internal", mediaRef: "orphan" }, 0), null,
    "an internal reference without a file is not a video");
  assert.equal(lessonFormat({ mediaProvider: "internal", documentUrl: "docs/a.pdf" }, 2), "document");
  assert.equal(lessonFormat({ mediaProvider: "internal" }, 2), "quiz");
  assert.equal(lessonFormat({ mediaProvider: "internal" }, 0), null);
});

type L = { id: string; moduleId: string | null };
const groups = () => [
  { id: "m1", moduleId: "m1", lessons: [{ id: "a", moduleId: "m1" }, { id: "b", moduleId: "m1" }, { id: "c", moduleId: "m1" }] as L[] },
  { id: "m2", moduleId: "m2", lessons: [{ id: "d", moduleId: "m2" }] as L[] },
  { id: "none", moduleId: null, lessons: [{ id: "e", moduleId: null }] as L[] },
];
const ids = (value: ReturnType<typeof groups>) => value.map(group => group.lessons.map(lesson => lesson.id));

test("moveOutlineLesson reorders inside a module", () => {
  assert.deepEqual(ids(moveOutlineLesson(groups(), "c", "m1", "a")), [["c", "a", "b"], ["d"], ["e"]]);
  assert.deepEqual(ids(moveOutlineLesson(groups(), "a", "m1", "c")), [["b", "c", "a"], ["d"], ["e"]]);
});

test("moveOutlineLesson moves a lesson to another module and updates its moduleId", () => {
  const next = moveOutlineLesson(groups(), "b", "m2", "d");
  assert.deepEqual(ids(next), [["a", "c"], ["b", "d"], ["e"]]);
  assert.equal(next[1].lessons[0].moduleId, "m2");
  const loose = moveOutlineLesson(groups(), "d", "none", "e");
  assert.equal(loose[2].lessons[0].moduleId, null);
});

test("moveOutlineLesson leaves the outline unchanged for invalid moves", () => {
  const original = groups();
  assert.equal(moveOutlineLesson(original, "a", "m1", "a"), original);
  assert.equal(moveOutlineLesson(original, "missing", "m1", "a"), original);
  assert.equal(moveOutlineLesson(original, "a", "unknown", "d"), original);
  assert.equal(moveOutlineLesson(original, "a", "m2", "c"), original, "target must belong to the target module");
});

test("moved outline converts to the contiguous payload of the existing reorder API", () => {
  const next = moveOutlineLesson(groups(), "e", "m1", "b");
  const payload = computeGroupLessonOrder(next.map(group => ({ moduleId: group.moduleId, lessonIds: group.lessons.map(l => l.id) })));
  assert.deepEqual(payload.map(item => item.position), [1, 2, 3, 4, 5]);
  assert.deepEqual(payload.find(item => item.id === "e"), { id: "e", moduleId: "m1", position: 2 });
});

test("reorderShortcut maps Alt+Arrow keys and ignores other combinations", () => {
  assert.equal(reorderShortcut({ key: "ArrowUp", altKey: true }), -1);
  assert.equal(reorderShortcut({ key: "ArrowDown", altKey: true }), 1);
  assert.equal(reorderShortcut({ key: "ArrowDown", altKey: false }), null);
  assert.equal(reorderShortcut({ key: "ArrowDown", altKey: true, shiftKey: true }), null);
  assert.equal(reorderShortcut({ key: "ArrowLeft", altKey: true }), null);
});

test("studio mutation routes keep origin, permission, rate limit and audit checks", async () => {
  const routes = [
    ["src/app/api/admin/courses/[id]/duplicate/route.ts", 'getAdminSessionFor("courses.update")'],
    ["src/app/api/admin/lessons/[id]/route.ts", 'getAdminSessionFor("courses.update")'],
    ["src/app/api/admin/courses/[id]/route.ts", 'getAdminSessionFor("courses.update")'],
  ] as const;
  for (const [path, permission] of routes) {
    const src = await readFile(path, "utf8");
    const post = src.slice(src.search(/export async function (POST|PATCH)/));
    const originIdx = post.indexOf("isTrustedMutation(request)");
    const sessionIdx = post.indexOf(permission);
    const rateIdx = post.indexOf("adminMutationRateLimit(session.user.id)");
    assert.ok(originIdx > -1, `${path} must verify origin`);
    assert.ok(sessionIdx > originIdx, `${path} must check ${permission} after origin`);
    assert.ok(rateIdx > sessionIdx, `${path} must rate limit after the session check`);
    assert.ok(src.includes("auditLogs"), `${path} must write audit logs`);
  }
  const duplicate = await readFile("src/app/api/admin/courses/[id]/duplicate/route.ts", "utf8");
  assert.ok(!/learner_|lesson_progress|enrollments|lesson_personal_notes/.test(duplicate),
    "duplicates never copy learner data");
  assert.ok(duplicate.includes('.for("update")'), "duplicate locks the course row");
});
