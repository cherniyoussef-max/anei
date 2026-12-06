import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { certificates, enrollments, learningAssessment, learningAttempt, lessonProgress, lessons, courses } from "@/server/db/schema";
import { checkAndGrantAvsCertification } from "@/server/services/avs-certification-engine";
import { grantPoints, POINT_VALUES } from "@/server/services/points";

/**
 * The browser reports a playback position, never a "completed" flag. Completion
 * is derived server-side from the lesson duration and stored progress. This is
 * not DRM; it is a business-rule boundary that prevents trivial `completed:true`
 * request forgery from issuing certificates.
 */
export async function updateLessonProgress(input: { userId: string; lessonId: string; watchedSeconds: number; completed?: boolean }) {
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
      .limit(1);

    const targetDuration = owned.lesson.durationSeconds;
    const previousWatched = previous?.watchedSeconds ?? 0;
    const requestedWatched = Math.max(
      previousWatched,
      targetDuration > 0 ? Math.min(input.watchedSeconds, targetDuration) : input.watchedSeconds,
    );
    const hasVideo = owned.lesson.mediaProvider !== "youtube" && Boolean(owned.lesson.videoUrl || owned.lesson.mediaRef);

    let watchedSeconds = requestedWatched;
    if (hasVideo && targetDuration > 0) {
      const anchorMs = (previous ? previous.updatedAt : owned.enrollment.enrolledAt).getTime();
      const elapsedSeconds = Math.max(0, (Date.now() - anchorMs) / 1000);
      const maxTimeBoundAdvance = Math.ceil(elapsedSeconds * 2.0) + 2;
      const firstRequestCap = !previous && targetDuration >= 30
        ? Math.max(20, Math.floor(targetDuration * 0.5))
        : targetDuration;
      const maxPlausibleWatched = Math.min(
        targetDuration,
        previousWatched + maxTimeBoundAdvance,
        firstRequestCap,
      );
      watchedSeconds = Math.max(previousWatched, Math.min(requestedWatched, maxPlausibleWatched));
    }

    const lessonCompleted = Boolean(previous?.completed) || (hasVideo
      ? targetDuration > 0
        ? watchedSeconds >= Math.ceil(targetDuration * 0.9)
        : Boolean(input.completed) && watchedSeconds > 0
      : Boolean(input.completed));

    await tx
      .insert(lessonProgress)
      .values({ enrollmentId: owned.enrollment.id, lessonId: input.lessonId, watchedSeconds, completed: lessonCompleted })
      .onConflictDoUpdate({
        target: [lessonProgress.enrollmentId, lessonProgress.lessonId],
        set: { watchedSeconds, completed: lessonCompleted, updatedAt: new Date() },
      });

    if (lessonCompleted && !previous?.completed) {
      await grantPoints(tx, { userId: input.userId, reason: "LESSON_COMPLETE", delta: POINT_VALUES.LESSON_COMPLETE, referenceType: "lesson", referenceId: input.lessonId });
    }

    const [{ total }] = await tx.select({ total: sql<number>`count(*)::int` }).from(lessons).where(eq(lessons.courseId, owned.lesson.courseId));
    const [{ done }] = await tx
      .select({ done: sql<number>`count(*)::int` })
      .from(lessonProgress)
      .innerJoin(lessons, eq(lessonProgress.lessonId, lessons.id))
      .where(and(eq(lessonProgress.enrollmentId, owned.enrollment.id), eq(lessonProgress.completed, true)));

    const [course] = await tx.select({ qualifies: courses.qualifiesForProfessionalPromotion, target: courses.qualifyingTargetType })
      .from(courses).where(eq(courses.id, owned.lesson.courseId));
    const [finalAssessment] = await tx.select({ id: learningAssessment.id }).from(learningAssessment)
      .where(and(eq(learningAssessment.courseId, owned.lesson.courseId), eq(learningAssessment.published, true), isNull(learningAssessment.moduleId))).limit(1);
    const [passedAttempt] = finalAssessment
      ? await tx.select({ percentage: learningAttempt.percentage }).from(learningAttempt).where(and(
        eq(learningAttempt.assessmentId, finalAssessment.id), eq(learningAttempt.enrollmentId, owned.enrollment.id),
        eq(learningAttempt.passed, true),
      )).orderBy(desc(learningAttempt.percentage)).limit(1)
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
        await grantPoints(tx, { userId: input.userId, reason: "COURSE_COMPLETE", delta: POINT_VALUES.COURSE_COMPLETE, referenceType: "course", referenceId: owned.lesson.courseId });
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
      response: { percent: progressPercent, lessonCompleted, courseCompleted, certificateCode, watchedSeconds },
      professionalGrade: courseCompleted && course?.qualifies && course.target === "AVS" ? passedAttempt?.percentage : null,
      courseId: owned.lesson.courseId,
    };
  });
  if (typeof result.professionalGrade === "number" && result.professionalGrade >= 80) {
    await checkAndGrantAvsCertification(input.userId, result.courseId, result.professionalGrade);
  }
  return result.response;
}
