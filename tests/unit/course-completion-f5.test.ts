import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { computeCourseCompletionState, evaluateCourseCompletion } from "@/server/services/progress";
import {
  courses,
  enrollments,
  learningAssessment,
  learningAttempt,
  lessonProgress,
  lessons,
} from "@/server/db/schema";

test("F5 computeCourseCompletionState: handles zero lessons consistently", () => {
  const noAssessment = computeCourseCompletionState({
    alreadyCompleted: false,
    totalLessons: 0,
    doneLessons: 0,
    qualifiesForPromotion: false,
    hasPublishedFinalAssessment: false,
    passedFinalAttemptPercentage: null,
  });
  assert.deepEqual(noAssessment, { courseCompleted: false, progressPercent: 0 });

  const withUnpassedAssessment = computeCourseCompletionState({
    alreadyCompleted: false,
    totalLessons: 0,
    doneLessons: 0,
    qualifiesForPromotion: false,
    hasPublishedFinalAssessment: true,
    passedFinalAttemptPercentage: null,
  });
  assert.deepEqual(withUnpassedAssessment, { courseCompleted: false, progressPercent: 0 });

  const withPassedAssessment = computeCourseCompletionState({
    alreadyCompleted: false,
    totalLessons: 0,
    doneLessons: 0,
    qualifiesForPromotion: false,
    hasPublishedFinalAssessment: true,
    passedFinalAttemptPercentage: 85,
  });
  assert.deepEqual(withPassedAssessment, { courseCompleted: true, progressPercent: 100 });
});

test("F5 computeCourseCompletionState: never downgrades completed enrollment", () => {
  const outcome = computeCourseCompletionState({
    alreadyCompleted: true,
    totalLessons: 5,
    doneLessons: 2,
    qualifiesForPromotion: true,
    hasPublishedFinalAssessment: true,
    passedFinalAttemptPercentage: null,
  });
  assert.deepEqual(outcome, { courseCompleted: true, progressPercent: 100 });
});

test("F5 computeCourseCompletionState: qualifying course without final assessment cannot complete", () => {
  const outcome = computeCourseCompletionState({
    alreadyCompleted: false,
    totalLessons: 4,
    doneLessons: 4,
    qualifiesForPromotion: true,
    hasPublishedFinalAssessment: false,
    passedFinalAttemptPercentage: null,
  });
  assert.deepEqual(outcome, { courseCompleted: false, progressPercent: 95 });
});

test("F5 computeCourseCompletionState: final assessment gates completion until both lessons and exam pass", () => {
  const lessonsDoneOnly = computeCourseCompletionState({
    alreadyCompleted: false,
    totalLessons: 4,
    doneLessons: 4,
    qualifiesForPromotion: false,
    hasPublishedFinalAssessment: true,
    passedFinalAttemptPercentage: null,
  });
  assert.deepEqual(lessonsDoneOnly, { courseCompleted: false, progressPercent: 95 });

  const examDoneOnly = computeCourseCompletionState({
    alreadyCompleted: false,
    totalLessons: 4,
    doneLessons: 2,
    qualifiesForPromotion: false,
    hasPublishedFinalAssessment: true,
    passedFinalAttemptPercentage: 90,
  });
  assert.deepEqual(examDoneOnly, { courseCompleted: false, progressPercent: 50 });

  const bothDone = computeCourseCompletionState({
    alreadyCompleted: false,
    totalLessons: 4,
    doneLessons: 4,
    qualifiesForPromotion: false,
    hasPublishedFinalAssessment: true,
    passedFinalAttemptPercentage: 90,
  });
  assert.deepEqual(bothDone, { courseCompleted: true, progressPercent: 100 });
});

function buildFakeTx(opts: {
  enrollment: { id: string; userId: string; courseId: string; status: string; completedAt: Date | null };
  totalLessons: number;
  doneLessons: number;
  qualifies: boolean;
  target: string | null;
  finalAssessmentId: string | null;
  passedPercentage: number | null;
  existingCertCode?: string | null;
}) {
  const updates: Array<Record<string, unknown>> = [];
  let assessmentOrderByCalled = false;

  const makeChain = (table: unknown) => {
    const chain = {
      from(t: unknown) {
        table = t;
        return chain;
      },
      innerJoin() {
        return chain;
      },
      where() {
        return chain;
      },
      orderBy(...args: unknown[]) {
        if (table === learningAssessment) {
          assessmentOrderByCalled = args.length >= 2;
        }
        return chain;
      },
      limit() {
        return chain;
      },
      for() {
        return Promise.resolve([opts.enrollment]);
      },
      then(resolve: (val: unknown) => void, reject?: (err: unknown) => void) {
        try {
          if (table === lessons) return Promise.resolve([{ total: opts.totalLessons }]).then(resolve, reject);
          if (table === lessonProgress) return Promise.resolve([{ done: opts.doneLessons }]).then(resolve, reject);
          if (table === courses) return Promise.resolve([{ qualifies: opts.qualifies, target: opts.target }]).then(resolve, reject);
          if (table === learningAssessment) {
            return Promise.resolve(opts.finalAssessmentId ? [{ id: opts.finalAssessmentId }] : []).then(resolve, reject);
          }
          if (table === learningAttempt) {
            return Promise.resolve(
              opts.passedPercentage !== null ? [{ percentage: opts.passedPercentage }] : [],
            ).then(resolve, reject);
          }
          // certificates lookup
          return Promise.resolve(opts.existingCertCode ? [{ code: opts.existingCertCode }] : []).then(resolve, reject);
        } catch (err) {
          return reject ? reject(err) : Promise.reject(err);
        }
      },
    };
    return chain;
  };

  const tx = {
    select() {
      return makeChain(null);
    },
    update(table: unknown) {
      return {
        set(values: Record<string, unknown>) {
          if (table === enrollments) updates.push(values);
          return {
            where() {
              return Promise.resolve([]);
            },
          };
        },
      };
    },
    insert() {
      return {
        values() {
          return {
            onConflictDoNothing() {
              return {
                returning() {
                  return Promise.resolve(opts.existingCertCode ? [] : [{ code: "ANEI-2026-TESTCERT" }]);
                },
              };
            },
          };
        },
      };
    },
  };

  return { tx, updates, getAssessmentOrderByCalled: () => assessmentOrderByCalled };
}

test("F5 evaluateCourseCompletion: uses deterministic ordering for final assessment and preserves completed status", async () => {
  const originalCompletedAt = new Date("2026-01-15T10:00:00.000Z");
  const { tx, updates, getAssessmentOrderByCalled } = buildFakeTx({
    enrollment: {
      id: "enr-1",
      userId: "user-1",
      courseId: "course-1",
      status: "completed",
      completedAt: originalCompletedAt,
    },
    totalLessons: 5,
    doneLessons: 3,
    qualifies: true,
    target: "AVS",
    finalAssessmentId: "assess-1",
    passedPercentage: 92,
    existingCertCode: "ANEI-2026-EXISTING",
  });

  const result = await evaluateCourseCompletion(tx as never, "enr-1");
  assert.equal(getAssessmentOrderByCalled(), true, "must deterministically order final assessments");
  assert.equal(result.courseCompleted, true);
  assert.equal(result.progressPercent, 100);
  assert.equal(result.certificateCode, "ANEI-2026-EXISTING");
  assert.equal(result.professionalGrade, 92);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].status, "completed");
  assert.equal(updates[0].completedAt, originalCompletedAt);
});

test("F5 source contracts: video-checkpoints accepts completed enrollments, learning-assessments shares evaluateCourseCompletion, and course publish checks qualifying courses", async () => {
  const [checkpointsSource, assessmentsSource, coursePatchSource] = await Promise.all([
    readFile("src/server/services/video-checkpoints.ts", "utf8"),
    readFile("src/server/services/learning-assessments.ts", "utf8"),
    readFile("src/app/api/admin/courses/[id]/route.ts", "utf8"),
  ]);

  assert.match(checkpointsSource, /inArray\(enrollments\.status,\s*\["active",\s*"completed"\]\)/);
  assert.match(assessmentsSource, /evaluateCourseCompletion\(/);
  assert.match(assessmentsSource, /qualifying_course_requires_final_assessment/);
  assert.match(coursePatchSource, /willBePublished && !finalAssessment && \(rest\.published === true \|\| willQualify\)/);
});
