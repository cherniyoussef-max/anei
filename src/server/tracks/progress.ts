/**
 * Pure, DB-free progress, milestone, and exam-cooldown calculation for ANEI tracks.
 *
 * Weights are defined in one place (`TRACK_PROGRESS_WEIGHTS`) and normalized
 * across active components of a track:
 * - REQUIRED_COURSES (40): active when requiredItems.length > 0
 * - OPTIONAL_COURSES (15): active when optionalCoursesRequiredCount > 0
 * - PRACTICAL_HOURS  (25): active when practicalHoursRequired > 0
 * - TRACK_EXAM       (20): active when hasExam is true
 *
 * If all active components are 100% satisfied, progressPercent is 100.
 * Otherwise, progressPercent is clamped to at most 99 so rounding never
 * reports 100% prematurely.
 */

export const TRACK_PROGRESS_WEIGHTS = {
  REQUIRED_COURSES: 40,
  OPTIONAL_COURSES: 15,
  PRACTICAL_HOURS: 25,
  TRACK_EXAM: 20,
} as const;

export const TRACK_MILESTONES = [25, 50, 75, 100] as const;
export type TrackMilestone = (typeof TRACK_MILESTONES)[number];

export const TRACK_MILESTONE_POINTS: Record<TrackMilestone, number> = {
  25: 20,
  50: 40,
  75: 60,
  100: 100,
};

export type TrackProgressCourseItem = {
  id: string;
  courseId: string;
  slug: string;
  titleFr: string;
  titleAr: string;
  kind: "REQUIRED" | "OPTIONAL";
  position: number;
  minScore: number;
  courseCompleted: boolean;
  hasFinalAssessment: boolean;
  bestScore: number | null;
};

export type TrackProgressCourseResult = TrackProgressCourseItem & {
  effectiveScore: number | null;
  passed: boolean;
};

export type TrackExamAttemptSummary = {
  id: string;
  attemptNumber: number;
  status: "IN_PROGRESS" | "GRADED" | "EXPIRED";
  score: number | null;
  passed: boolean | null;
  startedAt: Date;
  expiresAt: Date;
  finishedAt: Date | null;
};

export type TrackNextStep =
  | { kind: "ENROLL_TRACK" }
  | {
      kind: "COMPLETE_REQUIRED_COURSE";
      courseId: string;
      slug: string;
      titleFr: string;
      titleAr: string;
      minScore: number;
      effectiveScore: number | null;
      courseCompleted: boolean;
    }
  | {
      kind: "COMPLETE_OPTIONAL_COURSE";
      remainingCount: number;
      candidates: Array<{
        courseId: string;
        slug: string;
        titleFr: string;
        titleAr: string;
        minScore: number;
        effectiveScore: number | null;
      }>;
    }
  | {
      kind: "LOG_PRACTICAL_HOURS";
      remainingHours: number;
      confirmedHours: number;
      pendingHours: number;
      requiredHours: number;
    }
  | {
      kind: "TAKE_TRACK_EXAM";
      assessmentId: string | null;
      minScore: number;
      attemptsUsed: number;
      maxAttempts: number;
      cooldownEndsAt: Date | null;
      maxAttemptsReached: boolean;
    }
  | {
      kind: "APPLY_FOR_CERTIFICATION";
      field: "AVS" | "SPECIALIST";
    };

export type ComputeTrackProgressInput = {
  field: "AVS" | "SPECIALIST";
  enrolled: boolean;
  items: TrackProgressCourseItem[];
  optionalCoursesRequiredCount: number;
  practicalHoursRequired: number;
  confirmedHours: number;
  pendingHours?: number;
  exam: {
    assessmentId: string;
    minScore: number;
    maxAttempts: number;
    cooldownHours: number;
    attempts: TrackExamAttemptSummary[];
  } | null;
  now?: Date;
};

export type TrackProgressResult = {
  progressPercent: number;
  completed: boolean;
  reachedMilestones: TrackMilestone[];
  requiredItems: TrackProgressCourseResult[];
  optionalItems: TrackProgressCourseResult[];
  requiredTotal: number;
  requiredPassed: number;
  requiredSatisfied: boolean;
  optionalRequiredCount: number;
  optionalPassedTotal: number;
  optionalCounted: number;
  optionalSatisfied: boolean;
  practicalHoursRequired: number;
  confirmedHours: number;
  pendingHours: number;
  hoursSatisfied: boolean;
  hasExam: boolean;
  examUnlocked: boolean;
  examPassed: boolean;
  examBestScore: number | null;
  examAttemptsUsed: number;
  examMaxAttempts: number;
  examCooldownEndsAt: Date | null;
  examMaxAttemptsReached: boolean;
  nextStep: TrackNextStep;
};

export function evaluateTrackCourseItem(item: TrackProgressCourseItem): TrackProgressCourseResult {
  const effectiveScore = item.hasFinalAssessment
    ? item.bestScore
    : item.courseCompleted
      ? 100
      : null;

  const passed =
    item.courseCompleted &&
    effectiveScore !== null &&
    effectiveScore >= item.minScore;

  return {
    ...item,
    effectiveScore,
    passed,
  };
}

export function computeExamCooldownEndsAt(
  attempts: ReadonlyArray<Pick<TrackExamAttemptSummary, "status" | "passed" | "finishedAt">>,
  cooldownHours: number,
): Date | null {
  if (cooldownHours <= 0) return null;
  const latestGraded = attempts
    .filter((a) => a.status === "GRADED" && a.finishedAt !== null)
    .sort((a, b) => (b.finishedAt!.getTime() - a.finishedAt!.getTime()))[0];
  if (!latestGraded || latestGraded.passed) return null;
  return new Date(latestGraded.finishedAt!.getTime() + cooldownHours * 3_600_000);
}

export function computeTrackProgress(input: ComputeTrackProgressInput): TrackProgressResult {
  const now = input.now ?? new Date();
  const evaluated = [...input.items]
    .sort((a, b) => a.position - b.position)
    .map(evaluateTrackCourseItem);

  const requiredItems = evaluated.filter((item) => item.kind === "REQUIRED");
  const optionalItems = evaluated.filter((item) => item.kind === "OPTIONAL");

  const requiredTotal = requiredItems.length;
  const requiredPassed = requiredItems.filter((item) => item.passed).length;
  const requiredSatisfied = requiredPassed >= requiredTotal;

  const optionalRequiredCount = Math.max(0, Math.trunc(input.optionalCoursesRequiredCount));
  const optionalPassedTotal = optionalItems.filter((item) => item.passed).length;
  const optionalCounted = Math.min(optionalRequiredCount, optionalPassedTotal);
  const optionalSatisfied = optionalRequiredCount === 0 || optionalCounted >= optionalRequiredCount;

  const practicalHoursRequired = Math.max(0, Number(input.practicalHoursRequired) || 0);
  const confirmedHours = Math.max(0, Math.round((Number(input.confirmedHours) || 0) * 100) / 100);
  const pendingHours = Math.max(0, Math.round((Number(input.pendingHours) || 0) * 100) / 100);
  const hoursSatisfied = practicalHoursRequired === 0 || confirmedHours >= practicalHoursRequired;

  const hasExam = Boolean(input.exam);
  const examUnlocked = requiredSatisfied && optionalSatisfied && hoursSatisfied;

  const examAttempts = input.exam?.attempts ?? [];
  const gradedExamAttempts = examAttempts.filter((a) => a.status === "GRADED");
  const finishedOrExpiredCount = examAttempts.filter(
    (a) => a.status === "GRADED" || a.status === "EXPIRED",
  ).length;
  const examBestScore = gradedExamAttempts.length
    ? Math.max(...gradedExamAttempts.map((a) => a.score ?? 0))
    : null;
  const examMinScore = input.exam?.minScore ?? 0;
  const examPassed = hasExam
    ? gradedExamAttempts.some((a) => Boolean(a.passed) && (a.score ?? 0) >= examMinScore)
    : true;

  const examMaxAttempts = input.exam?.maxAttempts ?? 0;
  const examMaxAttemptsReached =
    hasExam && !examPassed && finishedOrExpiredCount >= examMaxAttempts;

  const rawCooldownEnds = input.exam
    ? computeExamCooldownEndsAt(examAttempts, input.exam.cooldownHours)
    : null;
  const examCooldownEndsAt =
    rawCooldownEnds && rawCooldownEnds.getTime() > now.getTime() ? rawCooldownEnds : null;

  const hasAnyActiveRequirement =
    requiredTotal > 0 || optionalRequiredCount > 0 || practicalHoursRequired > 0 || hasExam;

  const completed =
    hasAnyActiveRequirement &&
    requiredSatisfied &&
    optionalSatisfied &&
    hoursSatisfied &&
    examPassed;

  let progressPercent = 0;
  if (hasAnyActiveRequirement) {
    if (completed) {
      progressPercent = 100;
    } else {
      let activeWeight = 0;
      let weightedSum = 0;

      if (requiredTotal > 0) {
        activeWeight += TRACK_PROGRESS_WEIGHTS.REQUIRED_COURSES;
        weightedSum += TRACK_PROGRESS_WEIGHTS.REQUIRED_COURSES * (requiredPassed / requiredTotal);
      }
      if (optionalRequiredCount > 0) {
        activeWeight += TRACK_PROGRESS_WEIGHTS.OPTIONAL_COURSES;
        weightedSum +=
          TRACK_PROGRESS_WEIGHTS.OPTIONAL_COURSES * Math.min(1, optionalCounted / optionalRequiredCount);
      }
      if (practicalHoursRequired > 0) {
        activeWeight += TRACK_PROGRESS_WEIGHTS.PRACTICAL_HOURS;
        weightedSum +=
          TRACK_PROGRESS_WEIGHTS.PRACTICAL_HOURS * Math.min(1, confirmedHours / practicalHoursRequired);
      }
      if (hasExam) {
        activeWeight += TRACK_PROGRESS_WEIGHTS.TRACK_EXAM;
        weightedSum += TRACK_PROGRESS_WEIGHTS.TRACK_EXAM * (examPassed ? 1 : 0);
      }

      const raw = activeWeight > 0 ? (weightedSum / activeWeight) * 100 : 0;
      progressPercent = Math.min(99, Math.max(0, Math.round(raw)));
    }
  }

  const reachedMilestones = TRACK_MILESTONES.filter((m) => progressPercent >= m);

  let nextStep: TrackNextStep;
  if (!input.enrolled) {
    nextStep = { kind: "ENROLL_TRACK" };
  } else {
    const firstPendingRequired = requiredItems.find((item) => !item.passed);
    if (firstPendingRequired) {
      nextStep = {
        kind: "COMPLETE_REQUIRED_COURSE",
        courseId: firstPendingRequired.courseId,
        slug: firstPendingRequired.slug,
        titleFr: firstPendingRequired.titleFr,
        titleAr: firstPendingRequired.titleAr,
        minScore: firstPendingRequired.minScore,
        effectiveScore: firstPendingRequired.effectiveScore,
        courseCompleted: firstPendingRequired.courseCompleted,
      };
    } else if (!optionalSatisfied) {
      const candidates = optionalItems
        .filter((item) => !item.passed)
        .map((item) => ({
          courseId: item.courseId,
          slug: item.slug,
          titleFr: item.titleFr,
          titleAr: item.titleAr,
          minScore: item.minScore,
          effectiveScore: item.effectiveScore,
        }));
      nextStep = {
        kind: "COMPLETE_OPTIONAL_COURSE",
        remainingCount: optionalRequiredCount - optionalCounted,
        candidates,
      };
    } else if (!hoursSatisfied) {
      nextStep = {
        kind: "LOG_PRACTICAL_HOURS",
        remainingHours: Math.max(0, Math.round((practicalHoursRequired - confirmedHours) * 100) / 100),
        confirmedHours,
        pendingHours,
        requiredHours: practicalHoursRequired,
      };
    } else if (hasExam && !examPassed) {
      nextStep = {
        kind: "TAKE_TRACK_EXAM",
        assessmentId: input.exam?.assessmentId ?? null,
        minScore: examMinScore,
        attemptsUsed: finishedOrExpiredCount,
        maxAttempts: examMaxAttempts,
        cooldownEndsAt: examCooldownEndsAt,
        maxAttemptsReached: examMaxAttemptsReached,
      };
    } else {
      nextStep = {
        kind: "APPLY_FOR_CERTIFICATION",
        field: input.field,
      };
    }
  }

  return {
    progressPercent,
    completed,
    reachedMilestones,
    requiredItems,
    optionalItems,
    requiredTotal,
    requiredPassed,
    requiredSatisfied,
    optionalRequiredCount,
    optionalPassedTotal,
    optionalCounted,
    optionalSatisfied,
    practicalHoursRequired,
    confirmedHours,
    pendingHours,
    hoursSatisfied,
    hasExam,
    examUnlocked,
    examPassed,
    examBestScore,
    examAttemptsUsed: finishedOrExpiredCount,
    examMaxAttempts,
    examCooldownEndsAt,
    examMaxAttemptsReached,
    nextStep,
  };
}
