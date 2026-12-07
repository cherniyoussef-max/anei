import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { certificates, courses, enrollments, learningAssessment, learningAttempt, lessonProgress, lessons, videoAssets } from "@/server/db/schema";
import { checkAndGrantAvsCertification } from "@/server/services/avs-certification-engine";
import { grantPoints, POINT_VALUES } from "@/server/services/points";

export type ProgressPlaybackEvent = "play" | "heartbeat" | "pause" | "seek" | "ended" | "complete";

export const PLAYBACK_RATE_MULTIPLIER = 2.1;
export const MAX_HEARTBEAT_GAP_MS = 45_000;
export const UNTIMED_VIDEO_MIN_WATCH_SECONDS = 30;

/**
 * The browser sends playback telemetry and resume position; completion is always
 * derived server-side from a frequency-invariant cumulative millisecond playback
 * budget (`Math.floor(dtMs * PLAYBACK_RATE_MULTIPLIER)`) plus trusted media
 * duration (`lessons.durationSeconds` or `video_assets.durationSeconds`).
 */
export async function updateLessonProgress(input: {
  userId: string;
  lessonId: string;
  watchedSeconds?: number;
  positionSeconds?: number;
  playbackDeltaSeconds?: number;
  event?: ProgressPlaybackEvent;
  completed?: boolean;
}) {
  const result = await db.transaction(async (tx) => {
    const [owned] = await tx
      .select({ enrollment: enrollments, lesson: lessons })
      .from(lessons)
      .innerJoin(enrollments, eq(enrollments.courseId, lessons.courseId))
      .where(and(eq(lessons.id, input.lessonId), eq(enrollments.userId, input.userId), eq(enrollments.status, "active")))
      .limit(1)
      .for("update", { of: enrollments });
    if (!owned) throw new Error("LESSON_NOT_ACCESSIBLE");

    const [previous] = await tx
      .select()
      .from(lessonProgress)
      .where(and(eq(lessonProgress.enrollmentId, owned.enrollment.id), eq(lessonProgress.lessonId, input.lessonId)))
      .limit(1)
      .for("update", { of: lessonProgress });

    const hasVideo = owned.lesson.mediaProvider !== "youtube" && Boolean(owned.lesson.videoUrl || owned.lesson.mediaRef);
    const readyAssetDuration =
      hasVideo && owned.lesson.durationSeconds <= 0
        ? (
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
          )[0]?.durationSeconds ?? 0
        : 0;
    const targetDuration = owned.lesson.durationSeconds > 0 ? owned.lesson.durationSeconds : readyAssetDuration;

    const rawPosition = Math.max(0, Math.round(input.positionSeconds ?? input.watchedSeconds ?? 0));
    const resumeSeconds = targetDuration > 0 ? Math.min(rawPosition, targetDuration) : rawPosition;
    const event: ProgressPlaybackEvent =
      input.event ?? (!hasVideo && input.completed ? "complete" : "heartbeat");

    const nowDate = new Date();
    const nowMs = nowDate.getTime();
    const prevWatchedSeconds = previous?.watchedSeconds ?? 0;
    const prevBudgetMs = previous?.watchedBudgetMs ?? prevWatchedSeconds * 1000;
    const prevActive = previous?.playbackActive ?? false;
    const prevTelemetryMs = previous?.lastTelemetryAt?.getTime() ?? previous?.updatedAt?.getTime() ?? null;

    let nextBudgetMs = prevBudgetMs;
    let watchedSeconds = prevWatchedSeconds;
    let nextPlaybackActive = false;
    let nextTelemetryAt: Date = nowDate;

    if (hasVideo) {
      const maxBudgetMs = targetDuration > 0 ? targetDuration * 1000 : Number.MAX_SAFE_INTEGER;

      if (event === "play") {
        nextPlaybackActive = true;
        nextTelemetryAt = nowDate;
      } else if (event === "seek") {
        // Seeking repositions resumeSeconds cleanly without earning watch budget.
        nextPlaybackActive = prevActive;
        nextTelemetryAt = prevActive ? nowDate : (previous?.lastTelemetryAt ?? nowDate);
      } else {
        const shouldCredit = prevActive && prevTelemetryMs !== null;
        let earnedMs = 0;

        if (shouldCredit) {
          const rawDtMs = Math.max(0, nowMs - prevTelemetryMs);
          const effectiveDtMs = Math.min(rawDtMs, MAX_HEARTBEAT_GAP_MS);
          const rateCapMs = Math.floor(effectiveDtMs * PLAYBACK_RATE_MULTIPLIER);
          const requestedDeltaMs =
            input.playbackDeltaSeconds !== undefined
              ? Math.max(0, Math.round(input.playbackDeltaSeconds * 1000))
              : Math.max(0, resumeSeconds * 1000 - prevBudgetMs);

          if (requestedDeltaMs > 0 && rateCapMs > 0) {
            earnedMs = Math.min(requestedDeltaMs, rateCapMs, Math.max(0, maxBudgetMs - prevBudgetMs));
          }
        }

        nextBudgetMs = Math.min(maxBudgetMs, prevBudgetMs + earnedMs);
        nextPlaybackActive = event === "heartbeat" ? prevActive : false;
        nextTelemetryAt = nowDate;
      }

      const derivedWatchedSeconds = Math.floor(nextBudgetMs / 1000);
      watchedSeconds = Math.max(
        prevWatchedSeconds,
        targetDuration > 0 ? Math.min(derivedWatchedSeconds, targetDuration) : derivedWatchedSeconds,
      );
    } else {
      const cappedPosition = targetDuration > 0 ? Math.min(rawPosition, targetDuration) : rawPosition;
      watchedSeconds = Math.max(prevWatchedSeconds, cappedPosition);
      nextBudgetMs = Math.max(prevBudgetMs, watchedSeconds * 1000);
      nextPlaybackActive = false;
      nextTelemetryAt = nowDate;
    }

    const completionThresholdMs =
      targetDuration > 0 ? Math.ceil(targetDuration * 900) : UNTIMED_VIDEO_MIN_WATCH_SECONDS * 1000;
    const explicitCompletionRequested =
      event === "ended" || event === "complete" || Boolean(input.completed);

    const lessonCompleted =
      Boolean(previous?.completed) ||
      (hasVideo
        ? targetDuration > 0
          ? nextBudgetMs >= completionThresholdMs
          : explicitCompletionRequested && nextBudgetMs >= completionThresholdMs
        : Boolean(input.completed));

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

    const [{ total }] = await tx.select({ total: sql<number>`count(*)::int` }).from(lessons).where(eq(lessons.courseId, owned.lesson.courseId));
    const [{ done }] = await tx
      .select({ done: sql<number>`count(*)::int` })
      .from(lessonProgress)
      .innerJoin(lessons, eq(lessonProgress.lessonId, lessons.id))
      .where(and(eq(lessonProgress.enrollmentId, owned.enrollment.id), eq(lessonProgress.completed, true)));

    const [course] = await tx
      .select({ qualifies: courses.qualifiesForProfessionalPromotion, target: courses.qualifyingTargetType })
      .from(courses)
      .where(eq(courses.id, owned.lesson.courseId));
    const [finalAssessment] = await tx
      .select({ id: learningAssessment.id })
      .from(learningAssessment)
      .where(and(eq(learningAssessment.courseId, owned.lesson.courseId), eq(learningAssessment.published, true), isNull(learningAssessment.moduleId)))
      .limit(1);
    const [passedAttempt] = finalAssessment
      ? await tx
          .select({ percentage: learningAttempt.percentage })
          .from(learningAttempt)
          .where(
            and(
              eq(learningAttempt.assessmentId, finalAssessment.id),
              eq(learningAttempt.enrollmentId, owned.enrollment.id),
              eq(learningAttempt.passed, true),
            ),
          )
          .orderBy(desc(learningAttempt.percentage))
          .limit(1)
      : [];

    const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
    const allLessonsDone = done === total && total > 0;
    const needsFinalAssessment = Boolean(finalAssessment || course?.qualifies);
    const courseCompleted = allLessonsDone && (!needsFinalAssessment || Boolean(passedAttempt));
    const progressPercent = courseCompleted ? 100 : allLessonsDone ? 95 : Math.min(99, percent);

    await tx
      .update(enrollments)
      .set({ progressPercent, status: courseCompleted ? "completed" : "active", completedAt: courseCompleted ? new Date() : null })
      .where(eq(enrollments.id, owned.enrollment.id));

    let certificateCode: string | null = null;
    if (courseCompleted) {
      const code = `ANEI-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;
      const [inserted] = await tx
        .insert(certificates)
        .values({ userId: input.userId, courseId: owned.lesson.courseId, code })
        .onConflictDoNothing({ target: [certificates.userId, certificates.courseId] })
        .returning({ code: certificates.code });
      if (inserted) {
        certificateCode = inserted.code;
        await grantPoints(tx, {
          userId: input.userId,
          reason: "COURSE_COMPLETE",
          delta: POINT_VALUES.COURSE_COMPLETE,
          referenceType: "course",
          referenceId: owned.lesson.courseId,
        });
      } else {
        const [existing] = await tx
          .select({ code: certificates.code })
          .from(certificates)
          .where(and(eq(certificates.userId, input.userId), eq(certificates.courseId, owned.lesson.courseId)))
          .limit(1);
        certificateCode = existing?.code ?? null;
      }
    }

    return {
      response: {
        percent: progressPercent,
        lessonCompleted,
        courseCompleted,
        certificateCode,
        watchedSeconds,
        resumeSeconds,
        acceptedBudgetMs: nextBudgetMs,
        playbackActive: nextPlaybackActive,
      },
      professionalGrade: courseCompleted && course?.qualifies && course.target === "AVS" ? passedAttempt?.percentage : null,
      courseId: owned.lesson.courseId,
    };
  });
  if (typeof result.professionalGrade === "number" && result.professionalGrade >= 80) {
    await checkAndGrantAvsCertification(input.userId, result.courseId, result.professionalGrade);
  }
  return result.response;
}
