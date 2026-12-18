import test from "node:test";
import assert from "node:assert/strict";
import {
  buildInitialCardStatuses,
  FLASHCARD_DECISION_TO_SM2_GRADE,
  mapDecisionToSm2Grade,
  mapSm2GradeToStatus,
  summarizeDeckStatuses,
} from "../../src/lib/flashcard-grading";
import { splitBidiRuns } from "../../src/lib/bidi";
import { calculateSm2Review } from "../../src/server/queries/learning-experience";

test("button-to-grade mapping maps À revoir -> 1 and Je savais -> 3", () => {
  assert.equal(FLASHCARD_DECISION_TO_SM2_GRADE.review, 1);
  assert.equal(FLASHCARD_DECISION_TO_SM2_GRADE.known, 3);
  assert.equal(mapDecisionToSm2Grade("review"), 1);
  assert.equal(mapDecisionToSm2Grade("known"), 3);
});

test("mapped grades feed SM-2 scheduler validly (review resets, known advances)", () => {
  const reviewOutcome = calculateSm2Review(mapDecisionToSm2Grade("review"), 3, 2.5, 15);
  assert.equal(reviewOutcome.repetitionCount, 0);
  assert.equal(reviewOutcome.intervalDays, 1);

  const firstKnown = calculateSm2Review(mapDecisionToSm2Grade("known"), 0, 2.5, 0);
  assert.equal(firstKnown.repetitionCount, 1);
  assert.equal(firstKnown.intervalDays, 1);

  const secondKnown = calculateSm2Review(
    mapDecisionToSm2Grade("known"),
    firstKnown.repetitionCount,
    firstKnown.easeFactor,
    firstKnown.intervalDays,
  );
  assert.equal(secondKnown.repetitionCount, 2);
  assert.equal(secondKnown.intervalDays, 6);
});

test("persisted SM-2 lastGrade maps back to card status after reload", () => {
  assert.equal(mapSm2GradeToStatus(null), "unseen");
  assert.equal(mapSm2GradeToStatus(undefined), "unseen");
  assert.equal(mapSm2GradeToStatus(1), "review");
  assert.equal(mapSm2GradeToStatus(2), "understood");
  assert.equal(mapSm2GradeToStatus(3), "understood");
  assert.equal(mapSm2GradeToStatus(4), "understood");

  const cards = [
    { id: "c1", lastGrade: 3 },
    { id: "c2", lastGrade: 1 },
    { id: "c3", lastGrade: null },
    { id: "c4", lastGrade: 4 },
  ];
  const statuses = buildInitialCardStatuses(cards);
  assert.deepEqual(statuses, { c1: "understood", c2: "review", c4: "understood" });

  assert.deepEqual(summarizeDeckStatuses(cards, statuses), {
    knownCount: 2,
    reviewCount: 1,
    unseenCount: 1,
  });
});

test("splitBidiRuns isolates embedded Latin terms (DSM-5, AVS) and ratios in Arabic text", () => {
  const runs = splitBidiRuns("ما هي معايير DSM-5 لتشخيص التوحد (TSA)؟");
  assert.deepEqual(runs, [
    { text: "ما هي معايير " },
    { text: "DSM-5", dir: "ltr" },
    { text: " لتشخيص التوحد (" },
    { text: "TSA", dir: "ltr" },
    { text: ")؟" },
  ]);

  const numericRuns = splitBidiRuns("النتيجة 4/5 في التقييم");
  assert.deepEqual(numericRuns, [
    { text: "النتيجة " },
    { text: "4/5", dir: "ltr" },
    { text: " في التقييم" },
  ]);
});
