import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  clampTriggerSecondsToDuration,
  cleanFilenameToLessonTitle,
  computeGroupLessonOrder,
  computeReorderPositions,
  draftMaterialsFromTranscriptCues,
  extractApiErrors,
  formatEtaSeconds,
  formatLessonDuration,
  formatTimestamp,
  hasExactIdSet,
  hasMissingLessonTranslation,
  slugifyCourseTitle,
} from "../../src/components/admin/AdminCourseStudioUtils";

test("formatLessonDuration formats seconds cleanly in French and Arabic", () => {
  assert.equal(formatLessonDuration(0, "fr"), "Non définie");
  assert.equal(formatLessonDuration(0, "ar"), "غير محددة");
  assert.equal(formatLessonDuration(5, "fr"), "5 s");
  assert.equal(formatLessonDuration(5, "ar"), "5 ث");
  assert.equal(formatLessonDuration(250, "fr"), "4 min 10 s");
  assert.equal(formatLessonDuration(250, "ar"), "4 د 10 ث");
  assert.equal(formatLessonDuration(3660, "fr"), "1 h 1 min");
});

test("formatTimestamp and formatEtaSeconds stay readable and deterministic", () => {
  assert.equal(formatTimestamp(5), "0:05");
  assert.equal(formatTimestamp(250), "4:10");
  assert.equal(formatTimestamp(3665), "1:01:05");
  assert.equal(formatEtaSeconds(null, "fr"), "");
  assert.equal(formatEtaSeconds(12, "fr"), "~12 s restantes");
  assert.equal(formatEtaSeconds(95, "ar"), "~2 د متبقية");
});

test("cleanFilenameToLessonTitle and slugifyCourseTitle normalize names safely", () => {
  assert.equal(cleanFilenameToLessonTitle("01_accueil-sensoriel_classe.mp4"), "01 accueil sensoriel classe");
  assert.equal(cleanFilenameToLessonTitle("a.mp4"), "Nouvelle leçon");
  assert.equal(
    slugifyCourseTitle("L'école inclusive : accueil & observation"),
    "l-ecole-inclusive-accueil-observation",
  );
});

test("computeReorderPositions and computeGroupLessonOrder produce contiguous 1-based positions", () => {
  const reordered = computeReorderPositions(
    [{ id: "l1" }, { id: "l2" }, { id: "l3" }],
    0,
    2,
  );
  assert.deepEqual(reordered, [
    { id: "l2", position: 1 },
    { id: "l3", position: 2 },
    { id: "l1", position: 3 },
  ]);

  const grouped = computeGroupLessonOrder([
    { moduleId: "m1", lessonIds: ["l2", "l1"] },
    { moduleId: null, lessonIds: ["l3"] },
  ]);
  assert.deepEqual(grouped, [
    { id: "l2", moduleId: "m1", position: 1 },
    { id: "l1", moduleId: "m1", position: 2 },
    { id: "l3", moduleId: null, position: 3 },
  ]);
});

test("hasExactIdSet rejects subsets, unknown IDs, and duplicates for SET_MISMATCH validation", () => {
  assert.equal(hasExactIdSet(["a", "b", "c"], ["c", "b", "a"]), true);
  assert.equal(hasExactIdSet(["a", "b", "c"], ["c", "b"]), false);
  assert.equal(hasExactIdSet(["a", "b", "c"], ["a", "b", "x"]), false);
  assert.equal(hasExactIdSet(["a", "b", "c"], ["a", "b", "c", "d"]), false);
  assert.equal(hasExactIdSet(["a", "b", "c"], ["a", "a", "b"]), false);
});

test("clampTriggerSecondsToDuration bounds checkpoints to known positive video duration", () => {
  assert.equal(clampTriggerSecondsToDuration(-5, 120), 0);
  assert.equal(clampTriggerSecondsToDuration(42, 120), 42);
  assert.equal(clampTriggerSecondsToDuration(180, 120), 120);
  assert.equal(clampTriggerSecondsToDuration(500, 0), 500);
  assert.equal(clampTriggerSecondsToDuration(99999, 0), 86400);
});

test("hasMissingLessonTranslation detects missing French or Arabic titles accurately", () => {
  assert.deepEqual(
    hasMissingLessonTranslation({ titleFr: "Observation", titleAr: "الملاحظة" }),
    { missingFr: false, missingAr: false, hasMissing: false },
  );
  assert.deepEqual(
    hasMissingLessonTranslation({ titleFr: "Observation", titleAr: "Observation" }),
    { missingFr: false, missingAr: true, hasMissing: true },
  );
  assert.deepEqual(
    hasMissingLessonTranslation({ titleFr: "درس جديد", titleAr: "درس جديد" }),
    { missingFr: true, missingAr: false, hasMissing: true },
  );
});

test("extractApiErrors surfaces field-level Zod issues and known domain error codes", () => {
  const zodRes = extractApiErrors(
    {
      error: "INVALID_PAYLOAD",
      issues: {
        fieldErrors: {
          titleFr: ["String must contain at least 3 character(s)"],
          titleAr: ["Required"],
        },
      },
    },
    "fr",
  );
  assert.match(zodRes.fieldErrors.titleFr, /3 caractères/);
  assert.equal(zodRes.fieldErrors.titleAr, "Ce champ est requis.");

  const slugRes = extractApiErrors({ error: "SLUG_EXISTS" }, "ar");
  assert.ok(slugRes.fieldErrors.slug);
  assert.ok(slugRes.formError.length > 0);

  assert.match(extractApiErrors({ error: "SET_MISMATCH" }, "fr").formError, /correspond pas/i);
  assert.match(extractApiErrors({ error: "POSITION_LIMIT_REACHED" }, "fr").formError, /1000/);
  assert.match(extractApiErrors({ error: "TRIGGER_AFTER_END" }, "ar").formError, /مدة الفيديو/);
});

test("draftMaterialsFromTranscriptCues builds reviewable bilingual drafts", () => {
  const { flashcards, questions } = draftMaterialsFromTranscriptCues(
    [
      { start: 0, end: 4, text: "Observer les signaux sensoriels." },
      { start: 5, end: 9, text: "Réduire les bruits soudains." },
      { start: 10, end: 14, text: "Proposer un repère visuel stable." },
    ],
    [
      { start: 0, end: 4, text: "ملاحظة المؤشرات الحسية." },
      { start: 5, end: 9, text: "تقليل الأصوات المفاجئة." },
      { start: 10, end: 14, text: "توفير معلم بصري ثابت." },
    ],
  );
  assert.equal(flashcards.length, 3);
  assert.equal(questions.length, 2);
  assert.equal(questions[0]?.options.length, 2);
  assert.equal(questions[0]?.timestampSeconds, 0);
});

test("new course studio mutation routes preserve origin, RBAC, rate limit, and audit controls", async () => {
  const routes = [
    "src/app/api/admin/lessons/reorder/route.ts",
    "src/app/api/admin/modules/reorder/route.ts",
    "src/app/api/admin/lessons/[id]/checkpoints/[checkpointId]/route.ts",
  ];

  for (const path of routes) {
    const src = await readFile(path, "utf8");
    const originIdx = src.indexOf("isTrustedMutation(request)");
    const sessionIdx = src.indexOf('getAdminSessionFor("courses.update")');
    const rateIdx = src.indexOf("adminMutationRateLimit(session.user.id)");
    assert.ok(originIdx > -1, `${path} must verify origin`);
    assert.ok(sessionIdx > originIdx, `${path} must check courses.update after origin`);
    assert.ok(rateIdx > sessionIdx, `${path} must rate limit after session`);
    assert.ok(src.includes("auditLogs"), `${path} must write audit logs`);
  }

  const draftRoute = await readFile(
    "src/app/api/admin/lessons/[id]/learning-material/draft-from-transcript/route.ts",
    "utf8",
  );
  assert.ok(draftRoute.includes("env.ENABLE_AI"), "AI draft route must gate on env.ENABLE_AI");
  assert.ok(draftRoute.includes("isTrustedMutation(request)"));
  assert.ok(draftRoute.includes('getAdminSessionFor("courses.update")'));
  assert.ok(draftRoute.includes("adminMutationRateLimit(session.user.id)"));
  const notFoundIdx = draftRoute.indexOf("NOT_FOUND");
  const transcriptIdx = draftRoute.indexOf("TRANSCRIPT_REQUIRED");
  const quotaIdx = draftRoute.indexOf("await checkAndConsumeAiQuota(");
  assert.ok(notFoundIdx > -1 && transcriptIdx > notFoundIdx);
  assert.ok(quotaIdx > transcriptIdx, "checkAndConsumeAiQuota must run only after lesson & transcript checks");
  assert.ok(draftRoute.includes("getLLMProvider()"));

  const materialRoute = await readFile("src/app/api/admin/lessons/[id]/learning-material/route.ts", "utf8");
  assert.ok(materialRoute.includes("hasExactIdSet"), "flashcard/question reorder must enforce exact set match");
  assert.ok(materialRoute.includes("SET_MISMATCH"));

  for (const routePath of ["src/app/api/admin/modules/route.ts", "src/app/api/admin/lessons/route.ts"]) {
    const src = await readFile(routePath, "utf8");
    assert.ok(src.includes('.for("update")'), `${routePath} must lock parent courses row`);
    assert.ok(src.includes("POSITION_LIMIT_REACHED"), `${routePath} must return POSITION_LIMIT_REACHED at 1000`);
    assert.ok(!src.includes("Math.min(1000"), `${routePath} must not clamp position to 1000`);
  }

  for (const cpPath of [
    "src/app/api/admin/lessons/[id]/checkpoints/route.ts",
    "src/app/api/admin/lessons/[id]/checkpoints/[checkpointId]/route.ts",
  ]) {
    const src = await readFile(cpPath, "utf8");
    assert.ok(src.includes("TRIGGER_AFTER_END"), `${cpPath} must reject checkpoints after video duration`);
  }
});
