import "server-only";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db";
import {
  courses,
  enrollments,
  learningAssessment,
  learningAttempt,
  notifications,
  practicalHoursLog,
  track,
  trackEnrollment,
  trackExam,
  trackExamAttempt,
  trackItem,
  user,
  type TrackEnrollmentRow,
  type TrackExamRow,
  type TrackRow,
} from "@/server/db/schema";
import { grantPoints } from "@/server/services/points";
import {
  computeTrackProgress,
  TRACK_MILESTONE_POINTS,
  type TrackExamAttemptSummary,
  type TrackProgressCourseItem,
  type TrackProgressResult,
} from "@/server/tracks/progress";

export type DbClient = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export type LoadedTrackItemWithCourse = {
  id: string;
  trackId: string;
  courseId: string;
  kind: "REQUIRED" | "OPTIONAL";
  position: number;
  minScore: number;
  courseSlug: string;
  courseTitleFr: string;
  courseTitleAr: string;
  courseCategory: string;
  courseLevel: string;
  courseDurationMinutes: number;
  coursePublished: boolean;
};

/**
 * Loads ordered track_items joined with course metadata for one or more tracks.
 */
export async function loadTrackItemsForTracks(
  client: DbClient,
  trackIds: string[],
): Promise<Map<string, LoadedTrackItemWithCourse[]>> {
  const result = new Map<string, LoadedTrackItemWithCourse[]>();
  if (trackIds.length === 0) return result;

  const rows = await client
    .select({
      id: trackItem.id,
      trackId: trackItem.trackId,
      courseId: trackItem.courseId,
      kind: trackItem.kind,
      position: trackItem.position,
      minScore: trackItem.minScore,
      courseSlug: courses.slug,
      courseTitleFr: courses.titleFr,
      courseTitleAr: courses.titleAr,
      courseCategory: courses.category,
      courseLevel: courses.level,
      courseDurationMinutes: courses.durationMinutes,
      coursePublished: courses.published,
    })
    .from(trackItem)
    .innerJoin(courses, eq(trackItem.courseId, courses.id))
    .where(inArray(trackItem.trackId, trackIds))
    .orderBy(asc(trackItem.position), asc(trackItem.createdAt));

  for (const row of rows) {
    const list = result.get(row.trackId) ?? [];
    list.push({
      ...row,
      kind: row.kind === "OPTIONAL" ? "OPTIONAL" : "REQUIRED",
    });
    result.set(row.trackId, list);
  }
  return result;
}

export type CourseOutcomeMap = Map<
  string,
  {
    courseCompleted: boolean;
    hasFinalAssessment: boolean;
    bestScore: number | null;
  }
>;

/**
 * Batched lookup of a learner's completion and canonical final-assessment best score
 * for a set of course IDs (zero N+1 queries).
 */
export async function loadLearnerCourseOutcomes(
  client: DbClient,
  userId: string,
  courseIds: string[],
): Promise<CourseOutcomeMap> {
  const map: CourseOutcomeMap = new Map();
  if (courseIds.length === 0) return map;

  const uniqueCourseIds = Array.from(new Set(courseIds));

  const [enrollmentRows, finalAssessmentRows] = await Promise.all([
    client
      .select({
        courseId: enrollments.courseId,
        status: enrollments.status,
      })
      .from(enrollments)
      .where(and(eq(enrollments.userId, userId), inArray(enrollments.courseId, uniqueCourseIds))),
    client
      .select({
        id: learningAssessment.id,
        courseId: learningAssessment.courseId,
      })
      .from(learningAssessment)
      .where(
        and(
          inArray(learningAssessment.courseId, uniqueCourseIds),
          eq(learningAssessment.published, true),
          isNull(learningAssessment.moduleId),
        ),
      )
      .orderBy(asc(learningAssessment.createdAt), asc(learningAssessment.id)),
  ]);

  const completedCourses = new Set(
    enrollmentRows.filter((row) => row.status === "completed").map((row) => row.courseId),
  );

  // Pick canonical first published final assessment per course (matches progress.ts).
  const canonicalAssessmentByCourse = new Map<string, string>();
  for (const row of finalAssessmentRows) {
    if (!canonicalAssessmentByCourse.has(row.courseId)) {
      canonicalAssessmentByCourse.set(row.courseId, row.id);
    }
  }

  const assessmentIds = Array.from(canonicalAssessmentByCourse.values());
  const bestScoreByAssessment = new Map<string, number>();

  if (assessmentIds.length > 0) {
    const scoreRows = await client
      .select({
        assessmentId: learningAttempt.assessmentId,
        bestScore: sql<number>`max(${learningAttempt.percentage})::int`,
      })
      .from(learningAttempt)
      .where(
        and(
          eq(learningAttempt.userId, userId),
          inArray(learningAttempt.assessmentId, assessmentIds),
          eq(learningAttempt.status, "GRADED"),
        ),
      )
      .groupBy(learningAttempt.assessmentId);

    for (const row of scoreRows) {
      if (row.bestScore !== null) {
        bestScoreByAssessment.set(row.assessmentId, Number(row.bestScore));
      }
    }
  }

  for (const courseId of uniqueCourseIds) {
    const assessmentId = canonicalAssessmentByCourse.get(courseId);
    map.set(courseId, {
      courseCompleted: completedCourses.has(courseId),
      hasFinalAssessment: Boolean(assessmentId),
      bestScore: assessmentId ? (bestScoreByAssessment.get(assessmentId) ?? null) : null,
    });
  }

  return map;
}

export function buildProgressCourseItems(
  items: LoadedTrackItemWithCourse[],
  outcomes: CourseOutcomeMap,
): TrackProgressCourseItem[] {
  return items.map((item) => {
    const outcome = outcomes.get(item.courseId);
    return {
      id: item.id,
      courseId: item.courseId,
      slug: item.courseSlug,
      titleFr: item.courseTitleFr,
      titleAr: item.courseTitleAr,
      kind: item.kind,
      position: item.position,
      minScore: item.minScore,
      courseCompleted: outcome?.courseCompleted ?? false,
      hasFinalAssessment: outcome?.hasFinalAssessment ?? false,
      bestScore: outcome?.bestScore ?? null,
    };
  });
}

export async function loadHoursTotalsByEnrollment(
  client: DbClient,
  enrollmentIds: string[],
): Promise<Map<string, { confirmedHours: number; pendingHours: number }>> {
  const map = new Map<string, { confirmedHours: number; pendingHours: number }>();
  if (enrollmentIds.length === 0) return map;

  const rows = await client
    .select({
      enrollmentId: practicalHoursLog.enrollmentId,
      status: practicalHoursLog.status,
      total: sql<string>`coalesce(sum(${practicalHoursLog.hours}), 0)::text`,
    })
    .from(practicalHoursLog)
    .where(
      and(
        inArray(practicalHoursLog.enrollmentId, enrollmentIds),
        inArray(practicalHoursLog.status, ["CONFIRMED", "SUBMITTED"]),
      ),
    )
    .groupBy(practicalHoursLog.enrollmentId, practicalHoursLog.status);

  for (const row of rows) {
    const entry = map.get(row.enrollmentId) ?? { confirmedHours: 0, pendingHours: 0 };
    const val = Number.parseFloat(row.total) || 0;
    if (row.status === "CONFIRMED") {
      entry.confirmedHours = Math.round((entry.confirmedHours + val) * 100) / 100;
    } else if (row.status === "SUBMITTED") {
      entry.pendingHours = Math.round((entry.pendingHours + val) * 100) / 100;
    }
    map.set(row.enrollmentId, entry);
  }
  return map;
}

export async function loadTrackExamsByTrackIds(
  client: DbClient,
  trackIds: string[],
): Promise<Map<string, TrackExamRow>> {
  const map = new Map<string, TrackExamRow>();
  if (trackIds.length === 0) return map;
  const rows = await client
    .select()
    .from(trackExam)
    .where(inArray(trackExam.trackId, trackIds));
  for (const row of rows) {
    map.set(row.trackId, row);
  }
  return map;
}

export async function loadExamAttemptsByEnrollmentIds(
  client: DbClient,
  enrollmentIds: string[],
): Promise<Map<string, TrackExamAttemptSummary[]>> {
  const map = new Map<string, TrackExamAttemptSummary[]>();
  if (enrollmentIds.length === 0) return map;
  const rows = await client
    .select({
      id: trackExamAttempt.id,
      enrollmentId: trackExamAttempt.enrollmentId,
      attemptNumber: trackExamAttempt.attemptNumber,
      status: trackExamAttempt.status,
      score: trackExamAttempt.score,
      passed: trackExamAttempt.passed,
      startedAt: trackExamAttempt.startedAt,
      expiresAt: trackExamAttempt.expiresAt,
      finishedAt: trackExamAttempt.finishedAt,
    })
    .from(trackExamAttempt)
    .where(inArray(trackExamAttempt.enrollmentId, enrollmentIds))
    .orderBy(asc(trackExamAttempt.attemptNumber));

  for (const row of rows) {
    const list = map.get(row.enrollmentId) ?? [];
    list.push({
      id: row.id,
      attemptNumber: row.attemptNumber,
      status: row.status as TrackExamAttemptSummary["status"],
      score: row.score,
      passed: row.passed,
      startedAt: row.startedAt,
      expiresAt: row.expiresAt,
      finishedAt: row.finishedAt,
    });
    map.set(row.enrollmentId, list);
  }
  return map;
}

/**
 * Evaluates live track progress for an enrollment (or non-enrolled user) inside
 * any transaction/client, and if `syncMutations` is true:
 * - awards 25/50/75/100 milestone points idempotently via `points_ledger`
 * - transitions ACTIVE -> COMPLETED once (setting `completed_at` idempotently)
 * - creates one learner notification upon completion
 */
export async function evaluateAndSyncTrackEnrollment(
  tx: DbClient,
  input: {
    userId: string;
    trackRow: TrackRow;
    enrollment: TrackEnrollmentRow | null;
    syncMutations: boolean;
    now?: Date;
  },
): Promise<{ enrollment: TrackEnrollmentRow | null; progress: TrackProgressResult }> {
  const now = input.now ?? new Date();
  let enrollment = input.enrollment;

  if (input.syncMutations && enrollment) {
    const [locked] = await tx
      .select()
      .from(trackEnrollment)
      .where(eq(trackEnrollment.id, enrollment.id))
      .limit(1)
      .for("update");
    if (locked) enrollment = locked;
  }

  const itemsMap = await loadTrackItemsForTracks(tx, [input.trackRow.id]);
  const items = itemsMap.get(input.trackRow.id) ?? [];
  const outcomes = await loadLearnerCourseOutcomes(
    tx,
    input.userId,
    items.map((item) => item.courseId),
  );
  const examsMap = await loadTrackExamsByTrackIds(tx, [input.trackRow.id]);
  const examRow = examsMap.get(input.trackRow.id) ?? null;

  let confirmedHours = 0;
  let pendingHours = 0;
  let attempts: TrackExamAttemptSummary[] = [];

  if (enrollment) {
    const [hoursMap, attemptsMap] = await Promise.all([
      loadHoursTotalsByEnrollment(tx, [enrollment.id]),
      loadExamAttemptsByEnrollmentIds(tx, [enrollment.id]),
    ]);
    const hoursTotals = hoursMap.get(enrollment.id);
    confirmedHours = hoursTotals?.confirmedHours ?? 0;
    pendingHours = hoursTotals?.pendingHours ?? 0;
    attempts = attemptsMap.get(enrollment.id) ?? [];
  }

  const isEnrolled = Boolean(enrollment && enrollment.status !== "LEFT");
  const progress = computeTrackProgress({
    field: input.trackRow.field === "SPECIALIST" ? "SPECIALIST" : "AVS",
    enrolled: isEnrolled,
    items: buildProgressCourseItems(items, outcomes),
    optionalCoursesRequiredCount: input.trackRow.optionalCoursesRequiredCount,
    practicalHoursRequired: input.trackRow.practicalHoursRequired,
    confirmedHours,
    pendingHours,
    exam: examRow
      ? {
          assessmentId: examRow.assessmentId,
          minScore: examRow.minScore,
          maxAttempts: examRow.maxAttempts,
          cooldownHours: examRow.cooldownHours,
          attempts,
        }
      : null,
    now,
  });

  if (input.syncMutations && enrollment && enrollment.status !== "LEFT") {
    for (const milestone of progress.reachedMilestones) {
      await grantPoints(tx, {
        userId: input.userId,
        reason: "TRACK_MILESTONE",
        delta: TRACK_MILESTONE_POINTS[milestone],
        referenceType: "track_milestone",
        referenceId: `${input.trackRow.id}:${milestone}`,
      });
    }

    if (progress.completed && enrollment.status === "ACTIVE" && enrollment.completedAt === null) {
      const [updated] = await tx
        .update(trackEnrollment)
        .set({
          status: "COMPLETED",
          completedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(trackEnrollment.id, enrollment.id),
            eq(trackEnrollment.status, "ACTIVE"),
            isNull(trackEnrollment.completedAt),
          ),
        )
        .returning();

      if (updated) {
        enrollment = updated;
        const [learnerRow] = await tx
          .select({ locale: user.locale })
          .from(user)
          .where(eq(user.id, input.userId))
          .limit(1);
        const learnerLocale = learnerRow?.locale === "ar" ? "ar" : "fr";
        await tx.insert(notifications).values({
          userId: input.userId,
          type: "TRACK_COMPLETED",
          title:
            learnerLocale === "ar"
              ? "تهانينا! اكتمل مسارك المهني"
              : "Félicitations ! Parcours terminé",
          body:
            learnerLocale === "ar"
              ? `أتممت مسار «${input.trackRow.titleAr}» بنسبة 100%. يمكنك الآن تقديم طلب الاعتماد.`
              : `Vous avez complété le parcours « ${input.trackRow.titleFr} » à 100 %. Vous pouvez maintenant déposer votre candidature.`,
          href: `/${learnerLocale}/candidature`,
          read: false,
        });
      }
    }
  }

  return { enrollment, progress };
}

/**
 * Called inside course-completion or assessment-grading transactions so active
 * track enrollments update completion & milestone points automatically.
 */
export async function syncUserTrackEnrollmentsForCourse(
  tx: DbClient,
  userId: string,
  courseId: string,
  now: Date = new Date(),
): Promise<void> {
  const affectedRows = await tx
    .select({
      trackRow: track,
      enrollment: trackEnrollment,
    })
    .from(trackItem)
    .innerJoin(track, eq(trackItem.trackId, track.id))
    .innerJoin(
      trackEnrollment,
      and(
        eq(trackEnrollment.trackId, track.id),
        eq(trackEnrollment.userId, userId),
        eq(trackEnrollment.status, "ACTIVE"),
      ),
    )
    .where(eq(trackItem.courseId, courseId))
    .orderBy(desc(trackEnrollment.startedAt));

  for (const row of affectedRows) {
    if (!row?.trackRow?.id || !row?.enrollment?.id) continue;
    await evaluateAndSyncTrackEnrollment(tx, {
      userId,
      trackRow: row.trackRow,
      enrollment: row.enrollment,
      syncMutations: true,
      now,
    });
  }
}
