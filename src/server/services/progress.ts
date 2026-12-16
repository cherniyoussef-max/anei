import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db";
import {
  certificates,
  courses,
  enrollments,
  learningAssessment,
  learningAttempt,
  lessonProgress,
  lessonProgressEvents,
  lessons,
  videoAssets,
} from "@/server/db/schema";
import { checkAndGrantAvsCertification } from "@/server/services/avs-certification-engine";
import { grantPoints, POINT_VALUES } from "@/server/services/points";
import { syncUserTrackEnrollmentsForCourse } from "@/server/tracks/loader";
import { logger } from "@/server/security/logger";

export class LessonAccessDeniedError extends Error {
  constructor(message = "LESSON_NOT_ACCESSIBLE") {
    super(message);
    this.name = "LessonAccessDeniedError";
  }
}

export function mapProgressRouteError(
  error: unknown,
  context: { lessonId: string },
): { status: 403 | 503; body: { error: "FORBIDDEN" | "PROGRESS_STORAGE_UNAVAILABLE" } } {
  if (error instanceof LessonAccessDeniedError) {
    return { status: 403, body: { error: "FORBIDDEN" } };
  }
  const pgCode =
    error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : undefined;
  logger.error("progress.update_failed", {
    lessonId: context.lessonId,
    pgCode,
    errorName: error instanceof Error ? error.name : undefined,
  });
  return { status: 503, body: { error: "PROGRESS_STORAGE_UNAVAILABLE" } };
}

export type ProgressPlaybackEvent = "play" | "heartbeat" | "pause" | "seek" | "ended" | "complete";

export type ProgressTelemetryEventInput = {
  eventId?: string;
  positionSeconds: number;
  playbackDeltaSeconds?: number;
  event: ProgressPlaybackEvent;
  completed?: boolean;
};

export type ProgressUpdateResponse = {
  percent: number;
  lessonCompleted: boolean;
  courseCompleted: boolean;
  certificateCode: string | null;
  watchedSeconds: number;
  resumeSeconds: number;
  acceptedBudgetMs: number;
  playbackActive: boolean;
  idempotentReplay?: boolean;
};

export const PLAYBACK_RATE_MULTIPLIER = 2.1;
export const MAX_HEARTBEAT_GAP_MS = 45_000;
export const MAX_OUTAGE_PLAY_CATCHUP_MS = 15_000;
export const UNTIMED_VIDEO_MIN_WATCH_SECONDS = 30;

/**
 * The browser sends playback telemetry and resume position; completion is always
 * derived server-side from a frequency-invariant cumulative millisecond playback
 * budget (`Math.floor(dtMs * PLAYBACK_RATE_MULTIPLIER)`) plus trusted media
 * duration (`lessons.durationSeconds` or `video_assets.durationSeconds`).
 * Retried payloads sharing the same `eventId` are deduplicated in PostgreSQL via
 * `lesson_progress_events` so lost responses never double-credit watch time.
 */
export async function updateLessonProgress(input: {
  userId: string;
  lessonId: string;
  eventId?: string;
  watchedSeconds?: number;
  positionSeconds?: number;
  playbackDeltaSeconds?: number;
  event?: ProgressPlaybackEvent;
  completed?: boolean;
  events?: ProgressTelemetryEventInput[];
}): Promise<ProgressUpdateResponse> {
  const result = await db.transaction(async (tx) => {
    const [owned] = await tx
      .select({ enrollment: enrollments, lesson: lessons })
      .from(lessons)
      .innerJoin(enrollments, eq(enrollments.courseId, lessons.courseId))
      .where(
        and(
          eq(lessons.id, input.lessonId),
          eq(enrollments.userId, input.userId),
          inArray(enrollments.status, ["active", "completed"]),
        ),
      )
      .limit(1)
      .for("update", { of: enrollments });
    if (!owned) throw new LessonAccessDeniedError();

    const [previous] = await tx
      .select()
      .from(lessonProgress)
      .where(and(eq(lessonProgress.enrollmentId, owned.enrollment.id), eq(lessonProgress.lessonId, input.lessonId)))
      .limit(1)
      .for("update", { of: lessonProgress });

    const hasVideo = owned.lesson.mediaProvider !== "youtube" && Boolean(owned.lesson.videoUrl || owned.lesson.mediaRef);
    let activeExactMatchedDuration = 0;
    let readyAssetDuration = 0;
    if (hasVideo) {
      const exactCondition =
        owned.lesson.mediaProvider === "cloudflare_stream" && owned.lesson.mediaRef
          ? eq(videoAssets.cloudflareUid, owned.lesson.mediaRef)
          : owned.lesson.videoUrl
            ? eq(videoAssets.playbackHlsUrl, owned.lesson.videoUrl)
            : null;
      if (exactCondition) {
        activeExactMatchedDuration =
          (
            await tx
              .select({ durationSeconds: videoAssets.durationSeconds })
              .from(videoAssets)
              .where(and(exactCondition, eq(videoAssets.status, "READY"), gt(videoAssets.durationSeconds, 0)))
              .orderBy(desc(videoAssets.updatedAt))
              .limit(1)
          )[0]?.durationSeconds ?? 0;
      }
      if (activeExactMatchedDuration > 0) {
        readyAssetDuration = activeExactMatchedDuration;
      } else if (owned.lesson.durationSeconds <= 0) {
        readyAssetDuration =
          (
            await tx
              .select({ durationSeconds: videoAssets.durationSeconds })
              .from(videoAssets)
              .where(
                and(
                  eq(videoAssets.lessonId, input.lessonId),
                  eq(videoAssets.status, "READY"),
                  gt(videoAssets.durationSeconds, 0),
                ),
              )
              .orderBy(desc(videoAssets.updatedAt))
              .limit(1)
          )[0]?.durationSeconds ?? 0;
      }
    }
    const targetDuration =
      owned.lesson.durationSeconds > 0
        ? Math.max(owned.lesson.durationSeconds, activeExactMatchedDuration)
        : readyAssetDuration;

    const normalizedIncoming: ProgressTelemetryEventInput[] = input.events?.length
      ? input.events
      : [
          {
            eventId: input.eventId,
            positionSeconds: Math.max(0, Math.round(input.positionSeconds ?? input.watchedSeconds ?? 0)),
            playbackDeltaSeconds: input.playbackDeltaSeconds,
            event: input.event ?? (!hasVideo && input.completed ? "complete" : "heartbeat"),
            completed: input.completed,
          },
        ];

    const incomingEventIds = normalizedIncoming
      .map((item) => item.eventId)
      .filter((value): value is string => Boolean(value));

    const existingEventRows =
      incomingEventIds.length > 0
        ? await tx
            .select({
              eventId: lessonProgressEvents.eventId,
              responseSnapshot: lessonProgressEvents.responseSnapshot,
            })
            .from(lessonProgressEvents)
            .where(
              and(
                eq(lessonProgressEvents.enrollmentId, owned.enrollment.id),
                eq(lessonProgressEvents.lessonId, input.lessonId),
                inArray(lessonProgressEvents.eventId, incomingEventIds),
              ),
            )
        : [];

    const seenEventIds = new Set(existingEventRows.map((row) => row.eventId));
    const freshEvents: ProgressTelemetryEventInput[] = [];
    for (const item of normalizedIncoming) {
      if (item.eventId) {
        if (seenEventIds.has(item.eventId)) continue;
        seenEventIds.add(item.eventId);
      }
      freshEvents.push(item);
    }

    // All supplied events were already committed earlier (e.g., lost HTTP response retry):
    // return authoritative persisted state with zero extra budget credit or rewards.
    if (freshEvents.length === 0) {
      const currentWatchedSeconds = previous?.watchedSeconds ?? 0;
      const currentResumeSeconds = previous?.resumeSeconds ?? 0;
      const currentBudgetMs = previous?.watchedBudgetMs ?? 0;
      const currentActive = previous?.playbackActive ?? false;
      const currentCompleted = Boolean(previous?.completed);

      let certificateCode: string | null = null;
      if (owned.enrollment.status === "completed") {
        const [cert] = await tx
          .select({ code: certificates.code })
          .from(certificates)
          .where(and(eq(certificates.userId, input.userId), eq(certificates.courseId, owned.lesson.courseId)))
          .limit(1);
        certificateCode = cert?.code ?? null;
      }

      const lastSnapshot = existingEventRows[existingEventRows.length - 1]?.responseSnapshot;
      return {
        response: {
          percent: owned.enrollment.progressPercent,
          lessonCompleted: currentCompleted,
          courseCompleted: owned.enrollment.status === "completed",
          certificateCode: certificateCode ?? lastSnapshot?.certificateCode ?? null,
          watchedSeconds: currentWatchedSeconds,
          resumeSeconds: currentResumeSeconds,
          acceptedBudgetMs: currentBudgetMs,
          playbackActive: currentActive,
          idempotentReplay: true,
        },
        professionalGrade: null,
        courseId: owned.lesson.courseId,
      };
    }

    const nowDate = new Date();
    const nowMs = nowDate.getTime();
    const prevWatchedSeconds = previous?.watchedSeconds ?? 0;
    const prevBudgetMs = previous?.watchedBudgetMs ?? 0;
    const prevActive = previous?.playbackActive ?? false;
    const prevTelemetryMs = previous?.lastTelemetryAt?.getTime() ?? null;

    let nextBudgetMs = prevBudgetMs;
    let resumeSeconds = previous?.resumeSeconds ?? 0;
    let watchedSeconds = prevWatchedSeconds;
    let nextPlaybackActive = prevActive;
    let nextTelemetryAt: Date = nowDate;
    let explicitCompletionRequested = false;

    const processedRecords: Array<{
      eventId: string;
      eventType: ProgressPlaybackEvent;
      positionSeconds: number;
      playbackDeltaMs: number;
    }> = [];

    const isFullDrainBatch = normalizedIncoming.length === 50;

    if (hasVideo) {
      const maxBudgetMs = targetDuration > 0 ? targetDuration * 1000 : Number.MAX_SAFE_INTEGER;
      const rawDtMs = prevTelemetryMs !== null ? Math.max(0, nowMs - prevTelemetryMs) : 0;
      const effectiveDtMs = prevActive
        ? Math.min(rawDtMs, MAX_HEARTBEAT_GAP_MS)
        : freshEvents.length > 1
          ? Math.min(rawDtMs, MAX_OUTAGE_PLAY_CATCHUP_MS)
          : 0;
      let remainingWindowCapMs = Math.floor(effectiveDtMs * PLAYBACK_RATE_MULTIPLIER);
      let touchedNonSeek = false;

      for (const item of freshEvents) {
        const clampedPos =
          targetDuration > 0
            ? Math.min(Math.max(0, Math.round(item.positionSeconds)), targetDuration)
            : Math.max(0, Math.round(item.positionSeconds));
        resumeSeconds = clampedPos;

        let earnedMs = 0;
        if (item.event === "play") {
          nextPlaybackActive = true;
          touchedNonSeek = true;
        } else if (item.event === "seek") {
          // Seeking updates resumeSeconds without crediting watch budget.
          if (nextPlaybackActive) touchedNonSeek = true;
        } else {
          touchedNonSeek = true;
          if (nextPlaybackActive && prevTelemetryMs !== null && remainingWindowCapMs > 0) {
            const requestedDeltaMs =
              item.playbackDeltaSeconds !== undefined
                ? Math.max(0, Math.round(item.playbackDeltaSeconds * 1000))
                : Math.max(0, clampedPos * 1000 - nextBudgetMs);

            if (requestedDeltaMs > 0) {
              earnedMs = Math.min(requestedDeltaMs, remainingWindowCapMs, Math.max(0, maxBudgetMs - nextBudgetMs));
              nextBudgetMs = Math.min(maxBudgetMs, nextBudgetMs + earnedMs);
              remainingWindowCapMs = Math.max(0, remainingWindowCapMs - earnedMs);
            }
          }
          nextPlaybackActive = item.event === "heartbeat" ? nextPlaybackActive : false;
          if (item.event === "ended" || item.event === "complete" || Boolean(item.completed)) {
            explicitCompletionRequested = true;
          }
        }

        if (item.eventId) {
          processedRecords.push({
            eventId: item.eventId,
            eventType: item.event,
            positionSeconds: clampedPos,
            playbackDeltaMs: earnedMs,
          });
        }
      }

      if (!touchedNonSeek && !prevActive) {
        nextTelemetryAt = previous?.lastTelemetryAt ?? nowDate;
      } else if (isFullDrainBatch && prevTelemetryMs !== null) {
        const earnedInBatch = Math.max(0, nextBudgetMs - prevBudgetMs);
        const consumedWallMs = Math.ceil(earnedInBatch / PLAYBACK_RATE_MULTIPLIER);
        const minAnchorMs = Math.max(prevTelemetryMs, nowMs - MAX_HEARTBEAT_GAP_MS);
        nextTelemetryAt = new Date(Math.min(nowMs, minAnchorMs + consumedWallMs));
      }

      const derivedWatchedSeconds = Math.floor(nextBudgetMs / 1000);
      watchedSeconds = Math.max(
        prevWatchedSeconds,
        targetDuration > 0 ? Math.min(derivedWatchedSeconds, targetDuration) : derivedWatchedSeconds,
      );
    } else {
      for (const item of freshEvents) {
        const cappedPosition =
          targetDuration > 0
            ? Math.min(Math.max(0, Math.round(item.positionSeconds)), targetDuration)
            : Math.max(0, Math.round(item.positionSeconds));
        resumeSeconds = cappedPosition;
        watchedSeconds = Math.max(watchedSeconds, cappedPosition);
        nextBudgetMs = Math.max(nextBudgetMs, watchedSeconds * 1000);
        if (item.event === "ended" || item.event === "complete" || Boolean(item.completed)) {
          explicitCompletionRequested = true;
        }
        if (item.eventId) {
          processedRecords.push({
            eventId: item.eventId,
            eventType: item.event,
            positionSeconds: cappedPosition,
            playbackDeltaMs: 0,
          });
        }
      }
      nextPlaybackActive = false;
      nextTelemetryAt = nowDate;
    }

    const completionThresholdMs =
      targetDuration > 0 ? Math.ceil(targetDuration * 900) : UNTIMED_VIDEO_MIN_WATCH_SECONDS * 1000;

    const lessonCompleted =
      Boolean(previous?.completed) ||
      (hasVideo
        ? targetDuration > 0
          ? nextBudgetMs >= completionThresholdMs
          : explicitCompletionRequested && nextBudgetMs >= completionThresholdMs
        : explicitCompletionRequested);

    await tx
      .insert(lessonProgress)
      .values({
        enrollmentId: owned.enrollment.id,
        lessonId: input.lessonId,
        watchedSeconds,
        resumeSeconds,
        watchedBudgetMs: nextBudgetMs,
        playbackActive: nextPlaybackActive,
        lastTelemetryAt: nextTelemetryAt,
        completed: lessonCompleted,
        updatedAt: nowDate,
      })
      .onConflictDoUpdate({
        target: [lessonProgress.enrollmentId, lessonProgress.lessonId],
        set: {
          watchedSeconds,
          resumeSeconds,
          watchedBudgetMs: nextBudgetMs,
          playbackActive: nextPlaybackActive,
          lastTelemetryAt: nextTelemetryAt,
          completed: lessonCompleted,
          updatedAt: nowDate,
        },
      });

    if (lessonCompleted && !previous?.completed) {
      await grantPoints(tx, {
        userId: input.userId,
        reason: "LESSON_COMPLETE",
        delta: POINT_VALUES.LESSON_COMPLETE,
        referenceType: "lesson",
        referenceId: input.lessonId,
      });
    }

    const completion = await evaluateCourseCompletion(tx, owned.enrollment.id, nowDate);

    const response: ProgressUpdateResponse = {
      percent: completion.progressPercent,
      lessonCompleted,
      courseCompleted: completion.courseCompleted,
      certificateCode: completion.certificateCode,
      watchedSeconds,
      resumeSeconds,
      acceptedBudgetMs: nextBudgetMs,
      playbackActive: nextPlaybackActive,
    };

    if (processedRecords.length > 0) {
      await tx
        .insert(lessonProgressEvents)
        .values(
          processedRecords.map((rec) => ({
            enrollmentId: owned.enrollment.id,
            lessonId: input.lessonId,
            eventId: rec.eventId,
            eventType: rec.eventType,
            positionSeconds: rec.positionSeconds,
            playbackDeltaMs: rec.playbackDeltaMs,
            responseSnapshot: {
              percent: response.percent,
              lessonCompleted: response.lessonCompleted,
              courseCompleted: response.courseCompleted,
              certificateCode: response.certificateCode,
              watchedSeconds: response.watchedSeconds,
              resumeSeconds: response.resumeSeconds,
              acceptedBudgetMs: response.acceptedBudgetMs,
              playbackActive: response.playbackActive,
            },
          })),
        )
        .onConflictDoNothing({ target: [lessonProgressEvents.enrollmentId, lessonProgressEvents.lessonId, lessonProgressEvents.eventId] });
    }

    return {
      response,
      professionalGrade: completion.professionalGrade,
      courseId: completion.courseId,
    };
  });
  if (typeof result.professionalGrade === "number" && result.professionalGrade >= 80) {
    await checkAndGrantAvsCertification(input.userId, result.courseId, result.professionalGrade);
  }
  return result.response;
}

export type CourseCompletionInput = {
  alreadyCompleted: boolean;
  totalLessons: number;
  doneLessons: number;
  qualifiesForPromotion: boolean;
  hasPublishedFinalAssessment: boolean;
  passedFinalAttemptPercentage: number | null;
};

export type CourseCompletionOutcome = {
  courseCompleted: boolean;
  progressPercent: number;
};

/**
 * Pure completion rules shared across lesson-progress and assessment-submission paths.
 * - Completed enrollments never downgrade.
 * - Zero-lesson courses complete only when a published final assessment exists and is passed
 *   (or the enrollment was already completed).
 * - Qualifying courses always require a passed published final assessment.
 */
export function computeCourseCompletionState(input: CourseCompletionInput): CourseCompletionOutcome {
  const allLessonsDone =
    input.totalLessons > 0
      ? input.doneLessons >= input.totalLessons
      : input.hasPublishedFinalAssessment;
  const needsFinalAssessment = input.hasPublishedFinalAssessment || input.qualifiesForPromotion;
  const passedFinal = input.passedFinalAttemptPercentage !== null;
  const courseCompleted =
    input.alreadyCompleted || (allLessonsDone && (!needsFinalAssessment || passedFinal));
  const percent =
    input.totalLessons > 0
      ? Math.min(100, Math.round((input.doneLessons / input.totalLessons) * 100))
      : 0;
  const progressPercent = courseCompleted
    ? 100
    : input.totalLessons > 0 && input.doneLessons >= input.totalLessons
      ? 95
      : Math.min(99, percent);

  return { courseCompleted, progressPercent };
}

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type EvaluatedCourseCompletion = {
  courseCompleted: boolean;
  progressPercent: number;
  certificateCode: string | null;
  professionalGrade: number | null;
  courseId: string;
};

/**
 * Authoritative transactional course-completion evaluator shared by progress tracking
 * and assessment submission. Selects the canonical published final assessment
 * deterministically by (createdAt ASC, id ASC) and never downgrades completed enrollments.
 */
export async function evaluateCourseCompletion(
  tx: DbTx,
  enrollmentId: string,
  nowDate: Date = new Date(),
): Promise<EvaluatedCourseCompletion> {
  const [enrollment] = await tx
    .select({
      id: enrollments.id,
      userId: enrollments.userId,
      courseId: enrollments.courseId,
      status: enrollments.status,
      completedAt: enrollments.completedAt,
    })
    .from(enrollments)
    .where(eq(enrollments.id, enrollmentId))
    .limit(1)
    .for("update");

  if (!enrollment) {
    throw new LessonAccessDeniedError("ENROLLMENT_NOT_FOUND");
  }

  const [{ total }] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(lessons)
    .where(eq(lessons.courseId, enrollment.courseId));

  const [{ done }] = await tx
    .select({ done: sql<number>`count(*)::int` })
    .from(lessonProgress)
    .innerJoin(lessons, eq(lessonProgress.lessonId, lessons.id))
    .where(
      and(
        eq(lessonProgress.enrollmentId, enrollment.id),
        eq(lessons.courseId, enrollment.courseId),
        eq(lessonProgress.completed, true),
      ),
    );

  const [course] = await tx
    .select({
      qualifies: courses.qualifiesForProfessionalPromotion,
      target: courses.qualifyingTargetType,
    })
    .from(courses)
    .where(eq(courses.id, enrollment.courseId))
    .limit(1);

  const [finalAssessment] = await tx
    .select({ id: learningAssessment.id })
    .from(learningAssessment)
    .where(
      and(
        eq(learningAssessment.courseId, enrollment.courseId),
        eq(learningAssessment.published, true),
        isNull(learningAssessment.moduleId),
      ),
    )
    .orderBy(asc(learningAssessment.createdAt), asc(learningAssessment.id))
    .limit(1);

  const [passedAttempt] = finalAssessment
    ? await tx
        .select({ percentage: learningAttempt.percentage })
        .from(learningAttempt)
        .where(
          and(
            eq(learningAttempt.assessmentId, finalAssessment.id),
            eq(learningAttempt.enrollmentId, enrollment.id),
            eq(learningAttempt.passed, true),
          ),
        )
        .orderBy(desc(learningAttempt.percentage), desc(learningAttempt.submittedAt))
        .limit(1)
    : [];

  const outcome = computeCourseCompletionState({
    alreadyCompleted: enrollment.status === "completed",
    totalLessons: total,
    doneLessons: done,
    qualifiesForPromotion: Boolean(course?.qualifies),
    hasPublishedFinalAssessment: Boolean(finalAssessment),
    passedFinalAttemptPercentage: passedAttempt?.percentage ?? null,
  });

  await tx
    .update(enrollments)
    .set({
      progressPercent: outcome.progressPercent,
      status: outcome.courseCompleted ? "completed" : "active",
      completedAt: outcome.courseCompleted ? (enrollment.completedAt ?? nowDate) : null,
    })
    .where(eq(enrollments.id, enrollment.id));

  let certificateCode: string | null = null;
  if (outcome.courseCompleted) {
    const code = `ANEI-${nowDate.getFullYear()}-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;
    const verificationCode = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    const [inserted] = await tx
      .insert(certificates)
      .values({ userId: enrollment.userId, courseId: enrollment.courseId, code, verificationCode })
      .onConflictDoNothing({ target: [certificates.userId, certificates.courseId] })
      .returning({ code: certificates.code });
    if (inserted) {
      certificateCode = inserted.code;
      await grantPoints(tx, {
        userId: enrollment.userId,
        reason: "COURSE_COMPLETE",
        delta: POINT_VALUES.COURSE_COMPLETE,
        referenceType: "course",
        referenceId: enrollment.courseId,
      });
    } else {
      const [existing] = await tx
        .select({ code: certificates.code })
        .from(certificates)
        .where(
          and(
            eq(certificates.userId, enrollment.userId),
            eq(certificates.courseId, enrollment.courseId),
          ),
        )
        .limit(1);
      certificateCode = existing?.code ?? null;
    }
    await syncUserTrackEnrollmentsForCourse(tx, enrollment.userId, enrollment.courseId, nowDate);
  }

  return {
    courseCompleted: outcome.courseCompleted,
    progressPercent: outcome.progressPercent,
    certificateCode,
    professionalGrade:
      outcome.courseCompleted && course?.qualifies && course.target === "AVS"
        ? (passedAttempt?.percentage ?? null)
        : null,
    courseId: enrollment.courseId,
  };
}
