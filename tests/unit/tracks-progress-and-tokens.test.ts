import test from "node:test";
import assert from "node:assert/strict";
import {
  computeExamCooldownEndsAt,
  computeTrackProgress,
  TRACK_MILESTONE_POINTS,
  TRACK_PROGRESS_WEIGHTS,
  type TrackProgressCourseItem,
} from "../../src/server/tracks/progress";
import {
  computePracticalHoursTokenExpiry,
  evaluatePracticalHoursTokenState,
  generatePracticalHoursToken,
  hashPracticalHoursToken,
  isSupervisorSelfEmail,
  PRACTICAL_HOURS_TOKEN_TTL_DAYS,
} from "../../src/server/tracks/tokens";

function makeCourse(overrides: Partial<TrackProgressCourseItem> & { courseId: string }): TrackProgressCourseItem {
  return {
    id: `item-${overrides.courseId}`,
    slug: `slug-${overrides.courseId}`,
    titleFr: `Cours ${overrides.courseId}`,
    titleAr: `دورة ${overrides.courseId}`,
    kind: "REQUIRED",
    position: 1,
    minScore: 70,
    courseCompleted: false,
    hasFinalAssessment: true,
    bestScore: null,
    ...overrides,
  };
}

test("track progress weights sum to 100 across all four active components", () => {
  const sum =
    TRACK_PROGRESS_WEIGHTS.REQUIRED_COURSES +
    TRACK_PROGRESS_WEIGHTS.OPTIONAL_COURSES +
    TRACK_PROGRESS_WEIGHTS.PRACTICAL_HOURS +
    TRACK_PROGRESS_WEIGHTS.TRACK_EXAM;
  assert.equal(sum, 100);
  assert.deepEqual(Object.keys(TRACK_MILESTONE_POINTS).map(Number), [25, 50, 75, 100]);
});

test("progress calculation: empty or non-enrolled track starts at 0% with ENROLL_TRACK next step", () => {
  const res = computeTrackProgress({
    field: "AVS",
    enrolled: false,
    items: [makeCourse({ courseId: "c1", position: 1 })],
    optionalCoursesRequiredCount: 0,
    practicalHoursRequired: 10,
    confirmedHours: 0,
    exam: null,
  });

  assert.equal(res.progressPercent, 0);
  assert.equal(res.completed, false);
  assert.deepEqual(res.reachedMilestones, []);
  assert.equal(res.nextStep.kind, "ENROLL_TRACK");
});

test("progress calculation: minimum score edge cases and course completion checks", () => {
  const resBelow = computeTrackProgress({
    field: "AVS",
    enrolled: true,
    items: [
      makeCourse({
        courseId: "c1",
        position: 1,
        minScore: 80,
        courseCompleted: true,
        hasFinalAssessment: true,
        bestScore: 79,
      }),
    ],
    optionalCoursesRequiredCount: 0,
    practicalHoursRequired: 0,
    confirmedHours: 0,
    exam: null,
  });

  assert.equal(resBelow.requiredPassed, 0);
  assert.equal(resBelow.requiredSatisfied, false);
  assert.equal(resBelow.progressPercent, 0);
  assert.equal(resBelow.nextStep.kind, "COMPLETE_REQUIRED_COURSE");

  const resExact = computeTrackProgress({
    field: "AVS",
    enrolled: true,
    items: [
      makeCourse({
        courseId: "c1",
        position: 1,
        minScore: 80,
        courseCompleted: true,
        hasFinalAssessment: true,
        bestScore: 80,
      }),
    ],
    optionalCoursesRequiredCount: 0,
    practicalHoursRequired: 0,
    confirmedHours: 0,
    exam: null,
  });

  assert.equal(resExact.requiredPassed, 1);
  assert.equal(resExact.completed, true);
  assert.equal(resExact.progressPercent, 100);
  assert.deepEqual(resExact.reachedMilestones, [25, 50, 75, 100]);
  assert.equal(resExact.nextStep.kind, "APPLY_FOR_CERTIFICATION");

  // Course without final assessment passes when courseCompleted=true
  const resNoQuiz = computeTrackProgress({
    field: "AVS",
    enrolled: true,
    items: [
      makeCourse({
        courseId: "c2",
        position: 1,
        minScore: 70,
        courseCompleted: true,
        hasFinalAssessment: false,
        bestScore: null,
      }),
    ],
    optionalCoursesRequiredCount: 0,
    practicalHoursRequired: 0,
    confirmedHours: 0,
    exam: null,
  });
  assert.equal(resNoQuiz.completed, true);
  assert.equal(resNoQuiz.progressPercent, 100);
});

test("progress calculation: optional N among list, practical hours, exam lock, and nextStep progression", () => {
  const baseItems = [
    makeCourse({
      courseId: "req1",
      kind: "REQUIRED",
      position: 1,
      minScore: 70,
      courseCompleted: true,
      bestScore: 85,
    }),
    makeCourse({
      courseId: "req2",
      kind: "REQUIRED",
      position: 2,
      minScore: 75,
      courseCompleted: true,
      bestScore: 75,
    }),
    makeCourse({
      courseId: "opt1",
      kind: "OPTIONAL",
      position: 3,
      minScore: 70,
      courseCompleted: true,
      bestScore: 90,
    }),
    makeCourse({
      courseId: "opt2",
      kind: "OPTIONAL",
      position: 4,
      minScore: 70,
      courseCompleted: true,
      bestScore: 95,
    }),
    makeCourse({
      courseId: "opt3",
      kind: "OPTIONAL",
      position: 5,
      minScore: 70,
      courseCompleted: false,
      bestScore: null,
    }),
  ];

  // Required (40) + Optional 1/1 (15) + Hours 5/10 (12.5) + Exam 0/1 (0) = 67.5 -> 68%
  // Even though 2 optionals passed, quota N=1 caps optional contribution at 1/1!
  const stepHours = computeTrackProgress({
    field: "SPECIALIST",
    enrolled: true,
    items: baseItems,
    optionalCoursesRequiredCount: 1,
    practicalHoursRequired: 10,
    confirmedHours: 5,
    pendingHours: 3,
    exam: {
      assessmentId: "exam-1",
      minScore: 80,
      maxAttempts: 3,
      cooldownHours: 24,
      attempts: [],
    },
  });

  assert.equal(stepHours.optionalCounted, 1);
  assert.equal(stepHours.optionalPassedTotal, 2);
  assert.equal(stepHours.optionalSatisfied, true);
  assert.equal(stepHours.hoursSatisfied, false);
  assert.equal(stepHours.examUnlocked, false);
  assert.equal(stepHours.progressPercent, 68);
  assert.deepEqual(stepHours.reachedMilestones, [25, 50]);
  assert.equal(stepHours.nextStep.kind, "LOG_PRACTICAL_HOURS");
  if (stepHours.nextStep.kind === "LOG_PRACTICAL_HOURS") {
    assert.equal(stepHours.nextStep.remainingHours, 5);
    assert.equal(stepHours.nextStep.pendingHours, 3);
  }

  // Hours met (10/10) -> Exam unlocked, progress = 80%, milestones [25, 50, 75]
  const stepExam = computeTrackProgress({
    field: "SPECIALIST",
    enrolled: true,
    items: baseItems,
    optionalCoursesRequiredCount: 1,
    practicalHoursRequired: 10,
    confirmedHours: 10,
    exam: {
      assessmentId: "exam-1",
      minScore: 80,
      maxAttempts: 3,
      cooldownHours: 24,
      attempts: [],
    },
  });
  assert.equal(stepExam.examUnlocked, true);
  assert.equal(stepExam.progressPercent, 80);
  assert.deepEqual(stepExam.reachedMilestones, [25, 50, 75]);
  assert.equal(stepExam.nextStep.kind, "TAKE_TRACK_EXAM");

  // Exam passed -> 100%
  const now = new Date("2026-12-16T12:00:00Z");
  const stepDone = computeTrackProgress({
    field: "SPECIALIST",
    enrolled: true,
    items: baseItems,
    optionalCoursesRequiredCount: 1,
    practicalHoursRequired: 10,
    confirmedHours: 10,
    exam: {
      assessmentId: "exam-1",
      minScore: 80,
      maxAttempts: 3,
      cooldownHours: 24,
      attempts: [
        {
          id: "att-1",
          attemptNumber: 1,
          status: "GRADED",
          score: 85,
          passed: true,
          startedAt: new Date("2026-12-16T11:30:00Z"),
          expiresAt: new Date("2026-12-16T12:00:00Z"),
          finishedAt: new Date("2026-12-16T11:45:00Z"),
        },
      ],
    },
    now,
  });
  assert.equal(stepDone.completed, true);
  assert.equal(stepDone.progressPercent, 100);
  assert.deepEqual(stepDone.reachedMilestones, [25, 50, 75, 100]);
  assert.equal(stepDone.nextStep.kind, "APPLY_FOR_CERTIFICATION");
});

test("progress calculation never rounds 99.6% up to 100% when an exam or requirement remains", () => {
  const res = computeTrackProgress({
    field: "AVS",
    enrolled: true,
    items: [
      makeCourse({
        courseId: "c1",
        kind: "REQUIRED",
        position: 1,
        minScore: 70,
        courseCompleted: true,
        bestScore: 100,
      }),
    ],
    optionalCoursesRequiredCount: 0,
    practicalHoursRequired: 1000,
    confirmedHours: 999,
    exam: null,
  });

  assert.equal(res.completed, false);
  assert.equal(res.progressPercent, 99);
});

test("exam cooldown calculation enforces wait after failed graded attempt and clears on pass", () => {
  const finishedAt = new Date("2026-12-16T10:00:00Z");
  const cooldownEnd = computeExamCooldownEndsAt(
    [{ status: "GRADED", passed: false, finishedAt }],
    12,
  );
  assert.equal(cooldownEnd?.toISOString(), "2026-12-16T22:00:00.000Z");

  const clearedOnPass = computeExamCooldownEndsAt(
    [
      { status: "GRADED", passed: false, finishedAt },
      { status: "GRADED", passed: true, finishedAt: new Date("2026-12-16T23:00:00Z") },
    ],
    12,
  );
  assert.equal(clearedOnPass, null);
});

test("practical hours token hashing is deterministic, domain-separated, and validates 14-day expiry & single use", () => {
  const token = generatePracticalHoursToken();
  assert.ok(token.length >= 32);

  const secret = "test-secret-for-unit-suite";
  const hashA = hashPracticalHoursToken(token, secret);
  const hashB = hashPracticalHoursToken(token, secret);
  const hashOther = hashPracticalHoursToken(`${token}-tamper`, secret);

  assert.equal(hashA, hashB);
  assert.equal(hashA.length, 64);
  assert.notEqual(hashA, token);
  assert.notEqual(hashA, hashOther);

  const now = new Date("2026-12-01T10:00:00Z");
  const expiry = computePracticalHoursTokenExpiry(now);
  assert.equal(
    expiry.getTime() - now.getTime(),
    PRACTICAL_HOURS_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  );

  assert.equal(
    evaluatePracticalHoursTokenState(
      { status: "SUBMITTED", tokenUsedAt: null, tokenExpiresAt: expiry },
      new Date("2026-12-10T10:00:00Z"),
    ),
    "VALID",
  );
  assert.equal(
    evaluatePracticalHoursTokenState(
      { status: "SUBMITTED", tokenUsedAt: null, tokenExpiresAt: expiry },
      new Date("2026-12-16T10:00:00Z"),
    ),
    "EXPIRED",
  );
  assert.equal(
    evaluatePracticalHoursTokenState(
      { status: "CONFIRMED", tokenUsedAt: new Date("2026-12-02T10:00:00Z"), tokenExpiresAt: expiry },
      new Date("2026-12-03T10:00:00Z"),
    ),
    "ALREADY_USED",
  );
});

test("supervisor self-email check normalizes case and whitespace cleanly", () => {
  assert.equal(isSupervisorSelfEmail("learner@anei.tn", "learner@anei.tn"), true);
  assert.equal(isSupervisorSelfEmail("  LEARNER@ANEI.TN ", "learner@anei.tn "), true);
  assert.equal(isSupervisorSelfEmail("supervisor@anei.tn", "learner@anei.tn"), false);
  assert.equal(isSupervisorSelfEmail(null, "learner@anei.tn"), false);
  assert.equal(isSupervisorSelfEmail("learner@anei.tn", null), false);
  assert.equal(isSupervisorSelfEmail("   ", "   "), false);
});
