import "server-only";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db";
import {
  auditLogs,
  courses,
  learningAssessment,
  learningQuestion,
  learningQuestionOption,
  organization,
  organizationMembership,
  practicalHoursLog,
  track,
  trackEnrollment,
  trackExam,
  trackExamAttempt,
  trackItem,
  user,
  type PracticalHoursLogRow,
  type TrackEnrollmentRow,
  type TrackExamRow,
  type TrackRow,
} from "@/server/db/schema";
import { PreviewReadOnlyError } from "@/server/auth/api-session";
import { isPreviewModeActive } from "@/server/auth/impersonation";
import { env } from "@/server/env";
import { logger } from "@/server/security/logger";
import { sendPracticalHoursConfirmationEmail } from "@/server/services/mailer";
import {
  buildProgressCourseItems,
  evaluateAndSyncTrackEnrollment,
  loadExamAttemptsByEnrollmentIds,
  loadHoursTotalsByEnrollment,
  loadLearnerCourseOutcomes,
  loadTrackExamsByTrackIds,
  loadTrackItemsForTracks,
  type LoadedTrackItemWithCourse,
} from "@/server/tracks/loader";
import {
  computeExamCooldownEndsAt,
  computeTrackProgress,
  type TrackExamAttemptSummary,
  type TrackProgressResult,
} from "@/server/tracks/progress";
import {
  computePracticalHoursTokenExpiry,
  evaluatePracticalHoursTokenState,
  generatePracticalHoursToken,
  hashPracticalHoursToken,
  isSupervisorSelfEmail,
} from "@/server/tracks/tokens";
import type { Locale } from "@/types";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TrackSummaryDto = {
  id: string;
  slug: string;
  field: "AVS" | "SPECIALIST";
  specialistCategory: string | null;
  titleFr: string;
  titleAr: string;
  summaryFr: string;
  summaryAr: string;
  optionalCoursesRequiredCount: number;
  practicalHoursRequired: number;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  requiredCoursesCount: number;
  optionalCoursesCount: number;
  hasExam: boolean;
  enrolled: boolean;
  enrollmentStatus: "ACTIVE" | "COMPLETED" | "LEFT" | null;
  completedAt: Date | null;
  progress: TrackProgressResult;
};

export type PracticalHoursConfirmedVia = "ESTABLISHMENT_MANAGER" | "FREE_EMAIL";

export type PracticalHoursEntryDto = {
  id: string;
  workDate: string;
  hours: number;
  place: string;
  supervisorName: string;
  supervisorEmail: string | null;
  establishmentId: string | null;
  establishmentName: string | null;
  description: string;
  status: "SUBMITTED" | "CONFIRMED" | "REJECTED";
  confirmedVia: PracticalHoursConfirmedVia | null;
  confirmedBy: string | null;
  confirmedAt: Date | null;
  rejectionReason: string | null;
  createdAt: Date;
};

export type AdminPracticalHoursLogDto = PracticalHoursEntryDto & {
  enrollmentId: string;
  enrollmentStatus: "ACTIVE" | "COMPLETED" | "LEFT";
  learnerId: string;
  learnerName: string;
  learnerEmail: string;
};

export type TrackDetailDto = {
  track: TrackRow;
  enrollment: TrackEnrollmentRow | null;
  items: LoadedTrackItemWithCourse[];
  exam: (TrackExamRow & {
    titleFr: string;
    titleAr: string;
    instructionsFr: string;
    instructionsAr: string;
    timeLimitSeconds: number;
    assessmentPublished: boolean;
  }) | null;
  examAttempts: TrackExamAttemptSummary[];
  practicalHours: PracticalHoursEntryDto[];
  establishments: Array<{ id: string; name: string }>;
  progress: TrackProgressResult;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function getTodayIsoInTunis(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Tunis",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function mapPracticalHoursRow(
  row: PracticalHoursLogRow,
  establishmentName: string | null,
): PracticalHoursEntryDto {
  const confirmedVia =
    row.confirmedVia === "ESTABLISHMENT_MANAGER" || row.confirmedVia === "FREE_EMAIL"
      ? row.confirmedVia
      : null;
  return {
    id: row.id,
    workDate: String(row.workDate),
    hours: Number.parseFloat(String(row.hours)) || 0,
    place: row.place,
    supervisorName: row.supervisorName,
    supervisorEmail: row.supervisorEmail,
    establishmentId: row.establishmentId,
    establishmentName,
    description: row.description,
    status: row.status as PracticalHoursEntryDto["status"],
    confirmedVia,
    confirmedBy: row.confirmedBy,
    confirmedAt: row.confirmedAt,
    rejectionReason: row.rejectionReason,
    createdAt: row.createdAt,
  };
}

// ---------------------------------------------------------------------------
// Learner Queries & Mutations
// ---------------------------------------------------------------------------

export async function listLearnerTracks(userId: string): Promise<TrackSummaryDto[]> {
  const [allTracks, userEnrollments] = await Promise.all([
    db.select().from(track).orderBy(asc(track.createdAt)),
    db
      .select()
      .from(trackEnrollment)
      .where(eq(trackEnrollment.userId, userId)),
  ]);

  const enrollmentByTrack = new Map<string, TrackEnrollmentRow>();
  for (const e of userEnrollments) {
    enrollmentByTrack.set(e.trackId, e);
  }

  // Published tracks are visible to everyone; archived tracks remain readable
  // for learners who already have an enrollment.
  const visibleTracks = allTracks.filter(
    (t) =>
      t.status === "PUBLISHED" ||
      (t.status === "ARCHIVED" &&
        enrollmentByTrack.has(t.id) &&
        enrollmentByTrack.get(t.id)?.status !== "LEFT"),
  );

  if (visibleTracks.length === 0) return [];

  const trackIds = visibleTracks.map((t) => t.id);
  const enrollmentIds = visibleTracks
    .map((t) => enrollmentByTrack.get(t.id)?.id)
    .filter((id): id is string => Boolean(id));

  const [itemsByTrack, examsByTrack, hoursByEnrollment, attemptsByEnrollment] = await Promise.all([
    loadTrackItemsForTracks(db, trackIds),
    loadTrackExamsByTrackIds(db, trackIds),
    loadHoursTotalsByEnrollment(db, enrollmentIds),
    loadExamAttemptsByEnrollmentIds(db, enrollmentIds),
  ]);

  const allCourseIds = Array.from(itemsByTrack.values())
    .flat()
    .map((item) => item.courseId);
  const courseOutcomes = await loadLearnerCourseOutcomes(db, userId, allCourseIds);

  return visibleTracks.map((t) => {
    const items = itemsByTrack.get(t.id) ?? [];
    const enrollment = enrollmentByTrack.get(t.id) ?? null;
    const examRow = examsByTrack.get(t.id) ?? null;
    const hoursTotals = enrollment ? hoursByEnrollment.get(enrollment.id) : undefined;
    const attempts = enrollment ? (attemptsByEnrollment.get(enrollment.id) ?? []) : [];
    const isEnrolled = Boolean(enrollment && enrollment.status !== "LEFT");

    const progress = computeTrackProgress({
      field: t.field === "SPECIALIST" ? "SPECIALIST" : "AVS",
      enrolled: isEnrolled,
      items: buildProgressCourseItems(items, courseOutcomes),
      optionalCoursesRequiredCount: t.optionalCoursesRequiredCount,
      practicalHoursRequired: t.practicalHoursRequired,
      confirmedHours: hoursTotals?.confirmedHours ?? 0,
      pendingHours: hoursTotals?.pendingHours ?? 0,
      exam: examRow
        ? {
            assessmentId: examRow.assessmentId,
            minScore: examRow.minScore,
            maxAttempts: examRow.maxAttempts,
            cooldownHours: examRow.cooldownHours,
            attempts,
          }
        : null,
    });

    return {
      id: t.id,
      slug: t.slug,
      field: t.field === "SPECIALIST" ? "SPECIALIST" : "AVS",
      specialistCategory: t.specialistCategory,
      titleFr: t.titleFr,
      titleAr: t.titleAr,
      summaryFr: t.summaryFr,
      summaryAr: t.summaryAr,
      optionalCoursesRequiredCount: t.optionalCoursesRequiredCount,
      practicalHoursRequired: t.practicalHoursRequired,
      status: t.status as TrackSummaryDto["status"],
      requiredCoursesCount: items.filter((i) => i.kind === "REQUIRED").length,
      optionalCoursesCount: items.filter((i) => i.kind === "OPTIONAL").length,
      hasExam: Boolean(examRow),
      enrolled: isEnrolled,
      enrollmentStatus: enrollment ? (enrollment.status as TrackSummaryDto["enrollmentStatus"]) : null,
      completedAt: enrollment?.completedAt ?? null,
      progress,
    };
  });
}

export async function getLearnerDashboardTrackSummary(
  userId: string,
): Promise<{ activeTrack: TrackSummaryDto | null; suggestedTrack: TrackSummaryDto | null }> {
  const tracks = await listLearnerTracks(userId);
  const enrolled = tracks.filter((t) => t.enrolled);
  // Prefer an active (not yet completed) track, otherwise the most recently completed track.
  const inProgress = enrolled
    .filter((t) => !t.progress.completed)
    .sort((a, b) => b.progress.progressPercent - a.progress.progressPercent);
  const activeTrack = inProgress[0] ?? enrolled[0] ?? null;
  const suggestedTrack = activeTrack ? null : (tracks.find((t) => t.status === "PUBLISHED") ?? null);
  return { activeTrack, suggestedTrack };
}

export async function getLearnerTrackDetail(
  userId: string,
  slugOrId: string,
  options?: { sync?: boolean },
): Promise<TrackDetailDto | null> {
  const [trackRow] = await db
    .select()
    .from(track)
    .where(eq(track.slug, slugOrId))
    .limit(1)
    .then(async (rows) =>
      rows.length
        ? rows
        : db.select().from(track).where(eq(track.id, slugOrId)).limit(1),
    );

  if (!trackRow) return null;

  const [existingEnrollment] = await db
    .select()
    .from(trackEnrollment)
    .where(and(eq(trackEnrollment.trackId, trackRow.id), eq(trackEnrollment.userId, userId)))
    .limit(1);

  const hasVisibleEnrollment = Boolean(existingEnrollment && existingEnrollment.status !== "LEFT");
  if (trackRow.status !== "PUBLISHED" && !hasVisibleEnrollment) {
    return null;
  }

  let enrollment = existingEnrollment ?? null;
  let progress: TrackProgressResult;

  const shouldSync =
    Boolean(options?.sync) &&
    hasVisibleEnrollment &&
    !(await isPreviewModeActive());

  if (shouldSync && enrollment) {
    const synced = await db.transaction((tx) =>
      evaluateAndSyncTrackEnrollment(tx, {
        userId,
        trackRow,
        enrollment,
        syncMutations: true,
      }),
    );
    enrollment = synced.enrollment ?? enrollment;
    progress = synced.progress;
  } else {
    const evaluated = await evaluateAndSyncTrackEnrollment(db, {
      userId,
      trackRow,
      enrollment,
      syncMutations: false,
    });
    progress = evaluated.progress;
  }

  const [itemsMap, examRows, establishmentsRows, hourRows, attemptsMap] = await Promise.all([
    loadTrackItemsForTracks(db, [trackRow.id]),
    db
      .select({
        exam: trackExam,
        titleFr: learningAssessment.titleFr,
        titleAr: learningAssessment.titleAr,
        instructionsFr: learningAssessment.instructionsFr,
        instructionsAr: learningAssessment.instructionsAr,
        timeLimitSeconds: learningAssessment.timeLimitSeconds,
        assessmentPublished: learningAssessment.published,
      })
      .from(trackExam)
      .innerJoin(learningAssessment, eq(trackExam.assessmentId, learningAssessment.id))
      .where(eq(trackExam.trackId, trackRow.id))
      .limit(1),
    db
      .select({ id: organization.id, name: organization.name })
      .from(organization)
      .where(eq(organization.status, "ACTIVE"))
      .orderBy(asc(organization.name))
      .limit(100),
    enrollment
      ? db
          .select({
            log: practicalHoursLog,
            establishmentName: organization.name,
          })
          .from(practicalHoursLog)
          .leftJoin(organization, eq(practicalHoursLog.establishmentId, organization.id))
          .where(eq(practicalHoursLog.enrollmentId, enrollment.id))
          .orderBy(desc(practicalHoursLog.workDate), desc(practicalHoursLog.createdAt))
      : Promise.resolve([]),
    enrollment ? loadExamAttemptsByEnrollmentIds(db, [enrollment.id]) : Promise.resolve(new Map()),
  ]);

  const examInfo = examRows[0]
    ? {
        ...examRows[0].exam,
        titleFr: examRows[0].titleFr,
        titleAr: examRows[0].titleAr,
        instructionsFr: examRows[0].instructionsFr,
        instructionsAr: examRows[0].instructionsAr,
        timeLimitSeconds: examRows[0].timeLimitSeconds,
        assessmentPublished: examRows[0].assessmentPublished,
      }
    : null;

  return {
    track: trackRow,
    enrollment,
    items: itemsMap.get(trackRow.id) ?? [],
    exam: examInfo,
    examAttempts: enrollment ? (attemptsMap.get(enrollment.id) ?? []) : [],
    practicalHours: hourRows.map((r) => mapPracticalHoursRow(r.log, r.establishmentName)),
    establishments: establishmentsRows,
    progress,
  };
}

export async function enrollInTrack(userId: string, trackId: string) {
  if (await isPreviewModeActive()) {
    throw new PreviewReadOnlyError();
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`track-enroll:${trackId}:${userId}`}, 0))`);
    const [trackRow] = await tx.select().from(track).where(eq(track.id, trackId)).limit(1);
    if (!trackRow) return { kind: "not_found" as const };
    if (trackRow.status !== "PUBLISHED") return { kind: "not_published" as const };

    const [existing] = await tx
      .select()
      .from(trackEnrollment)
      .where(and(eq(trackEnrollment.trackId, trackId), eq(trackEnrollment.userId, userId)))
      .limit(1);

    let enrollment: TrackEnrollmentRow;
    let alreadyEnrolled = false;

    if (existing) {
      if (existing.status === "LEFT") {
        const [reactivated] = await tx
          .update(trackEnrollment)
          .set({ status: "ACTIVE", updatedAt: new Date() })
          .where(eq(trackEnrollment.id, existing.id))
          .returning();
        enrollment = reactivated;
      } else {
        enrollment = existing;
        alreadyEnrolled = true;
      }
    } else {
      const [inserted] = await tx
        .insert(trackEnrollment)
        .values({ trackId, userId, status: "ACTIVE" })
        .returning();
      enrollment = inserted;
    }

    const synced = await evaluateAndSyncTrackEnrollment(tx, {
      userId,
      trackRow,
      enrollment,
      syncMutations: true,
    });

    if (!alreadyEnrolled) {
      await tx.insert(auditLogs).values({
        actorUserId: userId,
        action: "track.enroll",
        entityType: "track_enrollment",
        entityId: enrollment.id,
        metadata: { trackId, slug: trackRow.slug },
      });
    }

    return {
      kind: "ok" as const,
      enrollment: synced.enrollment ?? enrollment,
      progress: synced.progress,
      alreadyEnrolled,
    };
  });
}

// ---------------------------------------------------------------------------
// Practical Hours & Supervisor Confirmation
// ---------------------------------------------------------------------------

export async function submitPracticalHours(
  userId: string,
  trackId: string,
  input: {
    workDate: string;
    hours: number;
    place: string;
    supervisorName: string;
    supervisorEmail?: string | null;
    establishmentId?: string | null;
    description?: string;
    locale: Locale;
    originUrl?: string;
  },
) {
  if (await isPreviewModeActive()) {
    throw new PreviewReadOnlyError();
  }

  if (!isValidIsoDate(input.workDate)) {
    return { kind: "invalid_date" as const };
  }
  const todayIso = getTodayIsoInTunis();
  if (input.workDate > todayIso) {
    return { kind: "future_date" as const };
  }

  const roundedHours = Math.round(input.hours * 100) / 100;
  if (!Number.isFinite(roundedHours) || roundedHours <= 0 || roundedHours > 12) {
    return { kind: "invalid_hours" as const };
  }

  const rawToken = generatePracticalHoursToken();
  const tokenHash = hashPracticalHoursToken(rawToken);
  const now = new Date();
  const tokenExpiresAt = computePracticalHoursTokenExpiry(now);

  const txResult = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`practical-hours:${userId}:${trackId}`}, 0))`,
    );

    const [enrollment] = await tx
      .select()
      .from(trackEnrollment)
      .where(
        and(
          eq(trackEnrollment.trackId, trackId),
          eq(trackEnrollment.userId, userId),
          inArray(trackEnrollment.status, ["ACTIVE", "COMPLETED"]),
        ),
      )
      .limit(1);

    if (!enrollment) return { kind: "not_enrolled" as const };

    const [trackRow] = await tx.select().from(track).where(eq(track.id, trackId)).limit(1);
    if (!trackRow) return { kind: "not_enrolled" as const };

    const [daySum] = await tx
      .select({
        total: sql<string>`coalesce(sum(${practicalHoursLog.hours}), 0)::text`,
      })
      .from(practicalHoursLog)
      .where(
        and(
          eq(practicalHoursLog.enrollmentId, enrollment.id),
          eq(practicalHoursLog.workDate, input.workDate),
          inArray(practicalHoursLog.status, ["SUBMITTED", "CONFIRMED"]),
        ),
      );

    const existingDayHours = Number.parseFloat(daySum?.total ?? "0") || 0;
    if (existingDayHours + roundedHours > 12) {
      return {
        kind: "daily_limit_exceeded" as const,
        existingHours: existingDayHours,
      };
    }

    const [learner] = await tx
      .select({ name: user.name, email: user.email })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1);

    const typedEmail = input.supervisorEmail?.trim().toLowerCase() || null;
    const establishmentId: string | null = input.establishmentId?.trim() || null;
    let establishmentName: string | null = null;
    let resolvedEmail: string | null = typedEmail;

    if (establishmentId) {
      const [org] = await tx
        .select({ id: organization.id, name: organization.name, status: organization.status })
        .from(organization)
        .where(eq(organization.id, establishmentId))
        .limit(1);
      if (!org || org.status !== "ACTIVE") {
        return { kind: "invalid_establishment" as const };
      }
      establishmentName = org.name;

      if (!resolvedEmail) {
        const [manager] = await tx
          .select({ email: user.email })
          .from(organizationMembership)
          .innerJoin(user, eq(organizationMembership.userId, user.id))
          .where(
            and(
              eq(organizationMembership.organizationId, establishmentId),
              eq(organizationMembership.status, "ACTIVE"),
              inArray(organizationMembership.role, ["OWNER", "MANAGER"]),
            ),
          )
          .orderBy(asc(organizationMembership.createdAt))
          .limit(1);
        resolvedEmail = manager?.email?.trim().toLowerCase() ?? null;
      }
    }

    if (!resolvedEmail) {
      return { kind: "supervisor_email_required" as const };
    }

    if (isSupervisorSelfEmail(resolvedEmail, learner?.email)) {
      return { kind: "supervisor_is_self" as const };
    }

    const [inserted] = await tx
      .insert(practicalHoursLog)
      .values({
        enrollmentId: enrollment.id,
        workDate: input.workDate,
        hours: roundedHours.toFixed(2),
        place: input.place.trim(),
        supervisorName: input.supervisorName.trim(),
        supervisorEmail: resolvedEmail,
        establishmentId,
        description: (input.description ?? "").trim(),
        status: "SUBMITTED",
        confirmationTokenHash: tokenHash,
        tokenExpiresAt,
      })
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId: userId,
      action: "track.practical_hours.submit",
      entityType: "practical_hours_log",
      entityId: inserted.id,
      metadata: {
        trackId,
        enrollmentId: enrollment.id,
        workDate: input.workDate,
        hours: roundedHours,
        establishmentId,
      },
    });

    return {
      kind: "ok" as const,
      entry: mapPracticalHoursRow(inserted, establishmentName),
      resolvedEmail,
      learnerName: learner?.name?.trim() || "Apprenant ANEI",
      trackTitleFr: trackRow.titleFr,
      trackTitleAr: trackRow.titleAr,
    };
  });

  if (txResult.kind !== "ok") return txResult;

  const baseUrl = (input.originUrl || env.APP_URL).replace(/\/+$/, "");
  const confirmUrl = `${baseUrl}/${input.locale}/heures-pratiques/confirmer?token=${encodeURIComponent(rawToken)}`;

  await sendPracticalHoursConfirmationEmail({
    supervisorName: txResult.entry.supervisorName,
    supervisorEmail: txResult.resolvedEmail,
    learnerName: txResult.learnerName,
    trackTitleFr: txResult.trackTitleFr,
    trackTitleAr: txResult.trackTitleAr,
    workDate: txResult.entry.workDate,
    hours: txResult.entry.hours,
    place: txResult.entry.place,
    description: txResult.entry.description,
    confirmUrl,
    locale: input.locale,
  }).catch((err) => {
    logger.error("tracks.practical_hours_email_failed", {
      entryId: txResult.entry.id,
      error: err instanceof Error ? err.message : "UNKNOWN",
    });
  });

  return {
    kind: "ok" as const,
    entry: txResult.entry,
  };
}

export type PracticalHoursTokenPreview =
  | {
      state: "VALID";
      entry: {
        id: string;
        learnerName: string;
        trackTitleFr: string;
        trackTitleAr: string;
        workDate: string;
        hours: number;
        place: string;
        supervisorName: string;
        description: string;
        expiresAt: Date;
      };
    }
  | { state: "SELF_FORBIDDEN" }
  | { state: "ALREADY_USED"; status: string }
  | { state: "EXPIRED" }
  | { state: "INVALID" };

export async function getPracticalHoursConfirmationPreview(
  rawToken: string,
  viewerUserId?: string | null,
): Promise<PracticalHoursTokenPreview> {
  if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
    return { state: "INVALID" };
  }

  const tokenHash = hashPracticalHoursToken(rawToken);
  const [row] = await db
    .select({
      log: practicalHoursLog,
      learnerUserId: trackEnrollment.userId,
      learnerName: user.name,
      trackTitleFr: track.titleFr,
      trackTitleAr: track.titleAr,
    })
    .from(practicalHoursLog)
    .innerJoin(trackEnrollment, eq(practicalHoursLog.enrollmentId, trackEnrollment.id))
    .innerJoin(track, eq(trackEnrollment.trackId, track.id))
    .innerJoin(user, eq(trackEnrollment.userId, user.id))
    .where(eq(practicalHoursLog.confirmationTokenHash, tokenHash))
    .limit(1);

  if (!row) return { state: "INVALID" };

  if (viewerUserId && viewerUserId === row.learnerUserId) {
    return { state: "SELF_FORBIDDEN" };
  }

  const tokenState = evaluatePracticalHoursTokenState({
    status: row.log.status,
    tokenUsedAt: row.log.tokenUsedAt,
    tokenExpiresAt: row.log.tokenExpiresAt,
  });

  if (tokenState === "ALREADY_USED") {
    return { state: "ALREADY_USED", status: row.log.status };
  }
  if (tokenState === "EXPIRED") {
    return { state: "EXPIRED" };
  }

  return {
    state: "VALID",
    entry: {
      id: row.log.id,
      learnerName: row.learnerName,
      trackTitleFr: row.trackTitleFr,
      trackTitleAr: row.trackTitleAr,
      workDate: String(row.log.workDate),
      hours: Number.parseFloat(String(row.log.hours)) || 0,
      place: row.log.place,
      supervisorName: row.log.supervisorName,
      description: row.log.description,
      expiresAt: row.log.tokenExpiresAt!,
    },
  };
}

export async function decidePracticalHoursByToken(
  rawToken: string,
  decision: "CONFIRMED" | "REJECTED",
  reason?: string,
  actorUserId?: string | null,
) {
  if (await isPreviewModeActive()) {
    throw new PreviewReadOnlyError();
  }
  if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
    return { kind: "invalid" as const };
  }

  const tokenHash = hashPracticalHoursToken(rawToken);
  const now = new Date();

  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select({
        log: practicalHoursLog,
        enrollment: trackEnrollment,
        trackRow: track,
      })
      .from(practicalHoursLog)
      .innerJoin(trackEnrollment, eq(practicalHoursLog.enrollmentId, trackEnrollment.id))
      .innerJoin(track, eq(trackEnrollment.trackId, track.id))
      .where(eq(practicalHoursLog.confirmationTokenHash, tokenHash))
      .limit(1)
      .for("update", { of: practicalHoursLog });

    if (!locked) return { kind: "invalid" as const };

    if (actorUserId && actorUserId === locked.enrollment.userId) {
      return { kind: "supervisor_is_self" as const };
    }

    const tokenState = evaluatePracticalHoursTokenState(
      {
        status: locked.log.status,
        tokenUsedAt: locked.log.tokenUsedAt,
        tokenExpiresAt: locked.log.tokenExpiresAt,
      },
      now,
    );

    if (tokenState === "ALREADY_USED") {
      return { kind: "already_used" as const, status: locked.log.status };
    }
    if (tokenState === "EXPIRED") {
      return { kind: "expired" as const };
    }

    let confirmedVia: PracticalHoursConfirmedVia | null = null;
    if (decision === "CONFIRMED") {
      if (locked.log.establishmentId && locked.log.supervisorEmail) {
        const [matchingManager] = await tx
          .select({ id: organizationMembership.id })
          .from(organizationMembership)
          .innerJoin(user, eq(organizationMembership.userId, user.id))
          .where(
            and(
              eq(organizationMembership.organizationId, locked.log.establishmentId),
              eq(organizationMembership.status, "ACTIVE"),
              inArray(organizationMembership.role, ["OWNER", "MANAGER"]),
              sql`lower(btrim(${user.email})) = ${locked.log.supervisorEmail.trim().toLowerCase()}`,
            ),
          )
          .limit(1);
        confirmedVia = matchingManager ? "ESTABLISHMENT_MANAGER" : "FREE_EMAIL";
      } else {
        confirmedVia = "FREE_EMAIL";
      }
    }

    const [updated] = await tx
      .update(practicalHoursLog)
      .set({
        status: decision,
        confirmedVia,
        confirmedBy: locked.log.supervisorName,
        confirmedAt: now,
        rejectionReason: decision === "REJECTED" ? (reason?.trim().slice(0, 500) || null) : null,
        tokenUsedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(practicalHoursLog.id, locked.log.id),
          eq(practicalHoursLog.status, "SUBMITTED"),
        ),
      )
      .returning();

    if (!updated) {
      return { kind: "already_used" as const, status: locked.log.status };
    }

    await tx.insert(auditLogs).values({
      actorUserId: actorUserId ?? null,
      action:
        decision === "CONFIRMED"
          ? "track.practical_hours.confirmed"
          : "track.practical_hours.rejected",
      entityType: "practical_hours_log",
      entityId: updated.id,
      metadata: {
        trackId: locked.trackRow.id,
        enrollmentId: locked.enrollment.id,
        hours: Number.parseFloat(String(updated.hours)) || 0,
        decision,
        confirmedVia,
      },
    });

    if (decision === "CONFIRMED") {
      await evaluateAndSyncTrackEnrollment(tx, {
        userId: locked.enrollment.userId,
        trackRow: locked.trackRow,
        enrollment: locked.enrollment,
        syncMutations: true,
        now,
      });
    }

    return {
      kind: "ok" as const,
      status: decision,
      confirmedVia,
      hours: Number.parseFloat(String(updated.hours)) || 0,
      workDate: String(updated.workDate),
    };
  });
}

// ---------------------------------------------------------------------------
// Track Exam (reusing learning_assessment question bank & AssessmentPlayer)
// ---------------------------------------------------------------------------

export async function getLearnerTrackExamContext(userId: string, slugOrId: string) {
  const detail = await getLearnerTrackDetail(userId, slugOrId, { sync: false });
  if (!detail || !detail.enrollment || !detail.exam) return null;
  if (!detail.progress.examUnlocked) {
    return { kind: "locked" as const, detail };
  }

  const questions = await db
    .select({
      id: learningQuestion.id,
      promptFr: learningQuestion.promptFr,
      promptAr: learningQuestion.promptAr,
      type: learningQuestion.type,
      position: learningQuestion.position,
      points: learningQuestion.points,
    })
    .from(learningQuestion)
    .where(eq(learningQuestion.assessmentId, detail.exam.assessmentId))
    .orderBy(asc(learningQuestion.position));

  const options = questions.length
    ? await db
        .select({
          id: learningQuestionOption.id,
          questionId: learningQuestionOption.questionId,
          textFr: learningQuestionOption.textFr,
          textAr: learningQuestionOption.textAr,
          position: learningQuestionOption.position,
        })
        .from(learningQuestionOption)
        .where(
          inArray(
            learningQuestionOption.questionId,
            questions.map((q) => q.id),
          ),
        )
        .orderBy(asc(learningQuestionOption.position))
    : [];

  return {
    kind: "ready" as const,
    detail,
    playerData: {
      assessment: {
        id: detail.exam.id,
        titleFr: detail.exam.titleFr,
        titleAr: detail.exam.titleAr,
        instructionsFr: detail.exam.instructionsFr,
        instructionsAr: detail.exam.instructionsAr,
        timeLimitSeconds: detail.exam.timeLimitSeconds,
        passingScore: detail.exam.minScore,
        maxAttempts: detail.exam.maxAttempts,
      },
      questions: questions.map((q) => ({
        ...q,
        options: options.filter((opt) => opt.questionId === q.id),
      })),
      attempts: detail.examAttempts.map((a) => ({
        id: a.id,
        attemptNumber: a.attemptNumber,
        status: a.status,
        submittedAt: a.finishedAt,
        rawPoints: null,
        maxPoints: null,
        percentage: a.score,
        passed: a.passed,
      })),
    },
  };
}

export async function startTrackExamAttempt(userId: string, trackId: string) {
  if (await isPreviewModeActive()) {
    throw new PreviewReadOnlyError();
  }

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`track-exam:${trackId}:${userId}`}, 0))`,
    );

    const [trackRow] = await tx.select().from(track).where(eq(track.id, trackId)).limit(1);
    if (!trackRow) return { kind: "not_found" as const };

    const [enrollment] = await tx
      .select()
      .from(trackEnrollment)
      .where(
        and(
          eq(trackEnrollment.trackId, trackId),
          eq(trackEnrollment.userId, userId),
          inArray(trackEnrollment.status, ["ACTIVE", "COMPLETED"]),
        ),
      )
      .limit(1);
    if (!enrollment) return { kind: "forbidden" as const };

    const [examRow] = await tx
      .select()
      .from(trackExam)
      .where(eq(trackExam.trackId, trackId))
      .limit(1);
    if (!examRow) return { kind: "no_exam" as const };

    const [assessmentRow] = await tx
      .select({
        id: learningAssessment.id,
        timeLimitSeconds: learningAssessment.timeLimitSeconds,
        published: learningAssessment.published,
      })
      .from(learningAssessment)
      .where(eq(learningAssessment.id, examRow.assessmentId))
      .limit(1);
    if (!assessmentRow || !assessmentRow.published) {
      return { kind: "exam_unavailable" as const };
    }

    const now = new Date();
    const { progress } = await evaluateAndSyncTrackEnrollment(tx, {
      userId,
      trackRow,
      enrollment,
      syncMutations: false,
      now,
    });

    if (!progress.examUnlocked) {
      return { kind: "prerequisites_not_met" as const };
    }
    if (progress.examPassed) {
      return { kind: "already_passed" as const };
    }

    const attempts = await tx
      .select()
      .from(trackExamAttempt)
      .where(eq(trackExamAttempt.enrollmentId, enrollment.id))
      .orderBy(asc(trackExamAttempt.attemptNumber));

    const active = attempts.find((a) => a.status === "IN_PROGRESS");
    if (active && active.expiresAt.getTime() > now.getTime()) {
      return { kind: "ok" as const, attempt: active, reused: true };
    }
    if (active) {
      await tx
        .update(trackExamAttempt)
        .set({ status: "EXPIRED", finishedAt: active.expiresAt })
        .where(eq(trackExamAttempt.id, active.id));
    }

    const finishedOrExpired = attempts.filter(
      (a) => a.status === "GRADED" || a.status === "EXPIRED" || a.id === active?.id,
    ).length;
    if (finishedOrExpired >= examRow.maxAttempts) {
      return { kind: "max_attempts" as const };
    }

    const cooldownEndsAt = computeExamCooldownEndsAt(
      attempts.map((a) => ({
        status: a.status as TrackExamAttemptSummary["status"],
        passed: a.passed,
        finishedAt: a.finishedAt,
      })),
      examRow.cooldownHours,
    );
    if (cooldownEndsAt && cooldownEndsAt.getTime() > now.getTime()) {
      return {
        kind: "cooldown_active" as const,
        nextAllowedAt: cooldownEndsAt.toISOString(),
      };
    }

    const attemptNumber = attempts.length + 1;
    const expiresAt = new Date(now.getTime() + assessmentRow.timeLimitSeconds * 1000);

    const [created] = await tx
      .insert(trackExamAttempt)
      .values({
        trackExamId: examRow.id,
        enrollmentId: enrollment.id,
        attemptNumber,
        status: "IN_PROGRESS",
        startedAt: now,
        expiresAt,
      })
      .returning();

    return { kind: "ok" as const, attempt: created, reused: false };
  });
}

export async function submitTrackExamAttempt(
  userId: string,
  attemptId: string,
  answers: Array<{ questionId: string; optionIds: string[] }>,
  submitOpts?: { cheatingDetected?: boolean; reason?: string },
) {
  if (await isPreviewModeActive()) {
    throw new PreviewReadOnlyError();
  }

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`track-exam-attempt:${attemptId}`}, 0))`,
    );

    const [row] = await tx
      .select({
        attempt: trackExamAttempt,
        enrollment: trackEnrollment,
        exam: trackExam,
        trackRow: track,
      })
      .from(trackExamAttempt)
      .innerJoin(trackEnrollment, eq(trackExamAttempt.enrollmentId, trackEnrollment.id))
      .innerJoin(trackExam, eq(trackExamAttempt.trackExamId, trackExam.id))
      .innerJoin(track, eq(trackEnrollment.trackId, track.id))
      .where(and(eq(trackExamAttempt.id, attemptId), eq(trackEnrollment.userId, userId)))
      .limit(1);

    if (!row) return { kind: "forbidden" as const };

    if (row.attempt.status === "GRADED") {
      return {
        kind: "ok" as const,
        attempt: {
          id: row.attempt.id,
          attemptNumber: row.attempt.attemptNumber,
          submittedAt: row.attempt.finishedAt ?? new Date(),
          percentage: row.attempt.score ?? 0,
          passed: Boolean(row.attempt.passed),
          rawPoints: row.attempt.rawPoints ?? 0,
          maxPoints: row.attempt.maxPoints ?? 1,
        },
        idempotent: true,
        trackCompleted: row.enrollment.status === "COMPLETED",
      };
    }

    if (row.attempt.status !== "IN_PROGRESS") {
      return { kind: "invalid_state" as const };
    }

    const now = new Date();
    if (row.attempt.expiresAt.getTime() < now.getTime()) {
      await tx
        .update(trackExamAttempt)
        .set({ status: "EXPIRED", finishedAt: now })
        .where(eq(trackExamAttempt.id, row.attempt.id));
      return { kind: "expired" as const };
    }

    const questions = await tx
      .select()
      .from(learningQuestion)
      .where(eq(learningQuestion.assessmentId, row.exam.assessmentId));
    if (!questions.length) return { kind: "invalid_state" as const };

    if (submitOpts?.cheatingDetected) {
      const maxPoints = Math.max(1, questions.reduce((sum, q) => sum + q.points, 0));
      const [graded] = await tx
        .update(trackExamAttempt)
        .set({
          status: "GRADED",
          score: 0,
          rawPoints: 0,
          maxPoints,
          passed: false,
          finishedAt: now,
          cheatingDetected: true,
        })
        .where(eq(trackExamAttempt.id, attemptId))
        .returning();

      await tx.insert(auditLogs).values({
        actorUserId: userId,
        action: "track_exam.cheating_detected",
        entityType: "track_exam_attempt",
        entityId: attemptId,
        metadata: {
          trackId: row.trackRow.id,
          reason: submitOpts.reason || "FOCUS_LOCK_VIOLATION",
        },
      });

      return {
        kind: "ok" as const,
        attempt: {
          id: graded.id,
          attemptNumber: graded.attemptNumber,
          submittedAt: graded.finishedAt ?? now,
          percentage: 0,
          passed: false,
          rawPoints: 0,
          maxPoints,
          cheatingDetected: true,
        },
        idempotent: false,
        trackCompleted: false,
      };
    }

    if (
      answers.length !== questions.length ||
      new Set(answers.map((a) => a.questionId)).size !== answers.length
    ) {
      return { kind: "invalid_answers" as const };
    }
    const questionIds = questions.map((q) => q.id);
    if (
      answers.some(
        (a) =>
          !questionIds.includes(a.questionId) ||
          !a.optionIds.length ||
          new Set(a.optionIds).size !== a.optionIds.length,
      )
    ) {
      return { kind: "invalid_answers" as const };
    }

    const options = await tx
      .select()
      .from(learningQuestionOption)
      .where(inArray(learningQuestionOption.questionId, questionIds));

    let rawPoints = 0;
    const storedAnswers: Array<{
      questionId: string;
      selectedOptionIds: string[];
      pointsAwarded: number;
    }> = [];

    for (const question of questions) {
      const answer = answers.find((a) => a.questionId === question.id)!;
      const allowed = options.filter((opt) => opt.questionId === question.id);
      if (answer.optionIds.some((optId) => !allowed.some((opt) => opt.id === optId))) {
        return { kind: "invalid_answers" as const };
      }
      if (question.type !== "MULTIPLE_CHOICE" && answer.optionIds.length !== 1) {
        return { kind: "invalid_answers" as const };
      }
      const selected = [...answer.optionIds].sort();
      const correct = allowed
        .filter((opt) => opt.isCorrect)
        .map((opt) => opt.id)
        .sort();
      const pointsAwarded =
        selected.length === correct.length && selected.every((id, idx) => id === correct[idx])
          ? question.points
          : 0;
      rawPoints += pointsAwarded;
      storedAnswers.push({
        questionId: question.id,
        selectedOptionIds: selected,
        pointsAwarded,
      });
    }

    const maxPoints = questions.reduce((sum, q) => sum + q.points, 0);
    if (maxPoints <= 0) return { kind: "invalid_state" as const };

    const score = Math.round((rawPoints / maxPoints) * 100);
    const passed = score >= row.exam.minScore;

    const [graded] = await tx
      .update(trackExamAttempt)
      .set({
        status: "GRADED",
        score,
        rawPoints,
        maxPoints,
        passed,
        finishedAt: now,
        answers: storedAnswers,
      })
      .where(eq(trackExamAttempt.id, attemptId))
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId: userId,
      action: "track_exam.attempt.submitted",
      entityType: "track_exam_attempt",
      entityId: graded.id,
      metadata: {
        trackId: row.trackRow.id,
        enrollmentId: row.enrollment.id,
        score,
        rawPoints,
        maxPoints,
        passed,
        minScore: row.exam.minScore,
        attemptNumber: graded.attemptNumber,
      },
    });

    const synced = await evaluateAndSyncTrackEnrollment(tx, {
      userId,
      trackRow: row.trackRow,
      enrollment: row.enrollment,
      syncMutations: true,
      now,
    });

    return {
      kind: "ok" as const,
      attempt: {
        id: graded.id,
        attemptNumber: graded.attemptNumber,
        submittedAt: graded.finishedAt ?? now,
        percentage: score,
        passed,
        rawPoints,
        maxPoints,
      },
      idempotent: false,
      trackCompleted: synced.progress.completed,
    };
  });
}

// ---------------------------------------------------------------------------
// Admin Queries & Mutations (CONTENT role / tracks.manage)
// ---------------------------------------------------------------------------

export type AdminTrackListRow = TrackRow & {
  itemsCount: number;
  requiredCount: number;
  optionalCount: number;
  hasExam: boolean;
  activeEnrollments: number;
  completedEnrollments: number;
  totalEnrollments: number;
};

export async function listAdminTracks(): Promise<AdminTrackListRow[]> {
  const [tracksRows, itemCounts, examRows, enrollmentCounts] = await Promise.all([
    db.select().from(track).orderBy(desc(track.updatedAt)),
    db
      .select({
        trackId: trackItem.trackId,
        kind: trackItem.kind,
        total: sql<number>`count(*)::int`,
      })
      .from(trackItem)
      .groupBy(trackItem.trackId, trackItem.kind),
    db.select({ trackId: trackExam.trackId }).from(trackExam),
    db
      .select({
        trackId: trackEnrollment.trackId,
        status: trackEnrollment.status,
        total: sql<number>`count(*)::int`,
      })
      .from(trackEnrollment)
      .groupBy(trackEnrollment.trackId, trackEnrollment.status),
  ]);

  const examSet = new Set(examRows.map((e) => e.trackId));
  const countsMap = new Map<
    string,
    { required: number; optional: number; active: number; completed: number }
  >();

  for (const row of itemCounts) {
    const entry = countsMap.get(row.trackId) ?? { required: 0, optional: 0, active: 0, completed: 0 };
    if (row.kind === "REQUIRED") entry.required += Number(row.total);
    else entry.optional += Number(row.total);
    countsMap.set(row.trackId, entry);
  }
  for (const row of enrollmentCounts) {
    const entry = countsMap.get(row.trackId) ?? { required: 0, optional: 0, active: 0, completed: 0 };
    if (row.status === "ACTIVE") entry.active += Number(row.total);
    else if (row.status === "COMPLETED") entry.completed += Number(row.total);
    countsMap.set(row.trackId, entry);
  }

  return tracksRows.map((t) => {
    const c = countsMap.get(t.id) ?? { required: 0, optional: 0, active: 0, completed: 0 };
    return {
      ...t,
      itemsCount: c.required + c.optional,
      requiredCount: c.required,
      optionalCount: c.optional,
      hasExam: examSet.has(t.id),
      activeEnrollments: c.active,
      completedEnrollments: c.completed,
      totalEnrollments: c.active + c.completed,
    };
  });
}

export async function listTrackBuilderOptions() {
  const [courseRows, assessmentRows] = await Promise.all([
    db
      .select({
        id: courses.id,
        slug: courses.slug,
        titleFr: courses.titleFr,
        titleAr: courses.titleAr,
        published: courses.published,
        category: courses.category,
      })
      .from(courses)
      .orderBy(asc(courses.titleFr)),
    db
      .select({
        id: learningAssessment.id,
        courseId: learningAssessment.courseId,
        courseTitleFr: courses.titleFr,
        courseTitleAr: courses.titleAr,
        titleFr: learningAssessment.titleFr,
        titleAr: learningAssessment.titleAr,
        passingScore: learningAssessment.passingScore,
        maxAttempts: learningAssessment.maxAttempts,
        published: learningAssessment.published,
        questionCount: sql<number>`(select count(*)::int from learning_question where learning_question.assessment_id = ${learningAssessment.id})`,
      })
      .from(learningAssessment)
      .innerJoin(courses, eq(learningAssessment.courseId, courses.id))
      .orderBy(asc(courses.titleFr), asc(learningAssessment.titleFr)),
  ]);

  return {
    courses: courseRows,
    assessments: assessmentRows,
  };
}

export async function getAdminTrackDetail(trackId: string) {
  const [trackRow] = await db.select().from(track).where(eq(track.id, trackId)).limit(1);
  if (!trackRow) return null;

  const [itemsMap, examRows, enrollmentStats, logRows] = await Promise.all([
    loadTrackItemsForTracks(db, [trackId]),
    db.select().from(trackExam).where(eq(trackExam.trackId, trackId)).limit(1),
    db
      .select({
        status: trackEnrollment.status,
        total: sql<number>`count(*)::int`,
      })
      .from(trackEnrollment)
      .where(eq(trackEnrollment.trackId, trackId))
      .groupBy(trackEnrollment.status),
    db
      .select({
        log: practicalHoursLog,
        enrollmentId: trackEnrollment.id,
        enrollmentStatus: trackEnrollment.status,
        learnerId: user.id,
        learnerName: user.name,
        learnerEmail: user.email,
        establishmentName: organization.name,
      })
      .from(practicalHoursLog)
      .innerJoin(trackEnrollment, eq(practicalHoursLog.enrollmentId, trackEnrollment.id))
      .innerJoin(user, eq(trackEnrollment.userId, user.id))
      .leftJoin(organization, eq(practicalHoursLog.establishmentId, organization.id))
      .where(eq(trackEnrollment.trackId, trackId))
      .orderBy(desc(practicalHoursLog.createdAt)),
  ]);

  const counts = { active: 0, completed: 0, left: 0 };
  for (const row of enrollmentStats) {
    if (row.status === "ACTIVE") counts.active = Number(row.total);
    else if (row.status === "COMPLETED") counts.completed = Number(row.total);
    else if (row.status === "LEFT") counts.left = Number(row.total);
  }

  const practicalHoursLogs: AdminPracticalHoursLogDto[] = logRows.map((row) => ({
    ...mapPracticalHoursRow(row.log, row.establishmentName),
    enrollmentId: row.enrollmentId,
    enrollmentStatus: row.enrollmentStatus as AdminPracticalHoursLogDto["enrollmentStatus"],
    learnerId: row.learnerId,
    learnerName: row.learnerName,
    learnerEmail: row.learnerEmail,
  }));

  return {
    track: trackRow,
    items: itemsMap.get(trackId) ?? [],
    exam: examRows[0] ?? null,
    enrollmentCounts: counts,
    practicalHoursLogs,
  };
}

export async function createTrack(
  actorUserId: string,
  input: {
    slug: string;
    field: "AVS" | "SPECIALIST";
    specialistCategory?: string | null;
    titleFr: string;
    titleAr: string;
    summaryFr?: string;
    summaryAr?: string;
    optionalCoursesRequiredCount?: number;
    practicalHoursRequired?: number;
  },
) {
  const slug = normalizeSlug(input.slug);
  if (slug.length < 2) return { kind: "invalid_slug" as const };
  const specialistCategory =
    input.field === "SPECIALIST" ? (input.specialistCategory?.trim() || null) : null;

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: track.id })
      .from(track)
      .where(eq(track.slug, slug))
      .limit(1);
    if (existing) return { kind: "slug_taken" as const };

    const [created] = await tx
      .insert(track)
      .values({
        slug,
        field: input.field,
        specialistCategory,
        titleFr: input.titleFr.trim(),
        titleAr: input.titleAr.trim(),
        summaryFr: (input.summaryFr ?? "").trim(),
        summaryAr: (input.summaryAr ?? "").trim(),
        optionalCoursesRequiredCount: input.optionalCoursesRequiredCount ?? 0,
        practicalHoursRequired: input.practicalHoursRequired ?? 0,
        status: "DRAFT",
        createdBy: actorUserId,
      })
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "admin.track.create",
      entityType: "track",
      entityId: created.id,
      metadata: { slug: created.slug, field: created.field },
    });

    return { kind: "ok" as const, track: created };
  });
}

export async function updateTrack(
  actorUserId: string,
  trackId: string,
  input: {
    slug?: string;
    field?: "AVS" | "SPECIALIST";
    specialistCategory?: string | null;
    titleFr?: string;
    titleAr?: string;
    summaryFr?: string;
    summaryAr?: string;
    optionalCoursesRequiredCount?: number;
    practicalHoursRequired?: number;
  },
) {
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(track).where(eq(track.id, trackId)).limit(1);
    if (!existing) return { kind: "not_found" as const };

    const nextField = input.field ?? (existing.field as "AVS" | "SPECIALIST");
    const nextSlug = input.slug !== undefined ? normalizeSlug(input.slug) : existing.slug;
    if (nextSlug.length < 2) return { kind: "invalid_slug" as const };

    if (nextSlug !== existing.slug) {
      const [conflict] = await tx
        .select({ id: track.id })
        .from(track)
        .where(eq(track.slug, nextSlug))
        .limit(1);
      if (conflict) return { kind: "slug_taken" as const };
    }

    const nextSpecialistCategory =
      nextField === "SPECIALIST"
        ? input.specialistCategory !== undefined
          ? (input.specialistCategory?.trim() || null)
          : existing.specialistCategory
        : null;

    const [updated] = await tx
      .update(track)
      .set({
        slug: nextSlug,
        field: nextField,
        specialistCategory: nextSpecialistCategory,
        titleFr: input.titleFr !== undefined ? input.titleFr.trim() : existing.titleFr,
        titleAr: input.titleAr !== undefined ? input.titleAr.trim() : existing.titleAr,
        summaryFr: input.summaryFr !== undefined ? input.summaryFr.trim() : existing.summaryFr,
        summaryAr: input.summaryAr !== undefined ? input.summaryAr.trim() : existing.summaryAr,
        optionalCoursesRequiredCount:
          input.optionalCoursesRequiredCount !== undefined
            ? input.optionalCoursesRequiredCount
            : existing.optionalCoursesRequiredCount,
        practicalHoursRequired:
          input.practicalHoursRequired !== undefined
            ? input.practicalHoursRequired
            : existing.practicalHoursRequired,
        updatedAt: new Date(),
      })
      .where(eq(track.id, trackId))
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "admin.track.update",
      entityType: "track",
      entityId: trackId,
      metadata: { slug: updated.slug, field: updated.field },
    });

    return { kind: "ok" as const, track: updated };
  });
}

export async function replaceTrackItems(
  actorUserId: string,
  trackId: string,
  items: Array<{ courseId: string; kind: "REQUIRED" | "OPTIONAL"; minScore: number }>,
) {
  const uniqueCourseIds = Array.from(new Set(items.map((item) => item.courseId)));
  if (uniqueCourseIds.length !== items.length) {
    return { kind: "duplicate_course" as const };
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`track-items:${trackId}`}, 0))`);
    const [existing] = await tx.select().from(track).where(eq(track.id, trackId)).limit(1);
    if (!existing) return { kind: "not_found" as const };

    if (uniqueCourseIds.length > 0) {
      const foundCourses = await tx
        .select({ id: courses.id })
        .from(courses)
        .where(inArray(courses.id, uniqueCourseIds));
      if (foundCourses.length !== uniqueCourseIds.length) {
        return { kind: "course_not_found" as const };
      }
    }

    await tx.delete(trackItem).where(eq(trackItem.trackId, trackId));

    if (items.length > 0) {
      await tx.insert(trackItem).values(
        items.map((item, idx) => ({
          trackId,
          courseId: item.courseId,
          kind: item.kind,
          position: idx + 1,
          minScore: item.minScore,
        })),
      );
    }

    await tx.update(track).set({ updatedAt: new Date() }).where(eq(track.id, trackId));

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "admin.track.items.update",
      entityType: "track",
      entityId: trackId,
      metadata: { count: items.length },
    });

    const refreshed = await loadTrackItemsForTracks(tx, [trackId]);
    return { kind: "ok" as const, items: refreshed.get(trackId) ?? [] };
  });
}

export async function upsertTrackExam(
  actorUserId: string,
  trackId: string,
  input: {
    assessmentId: string;
    minScore: number;
    maxAttempts: number;
    cooldownHours: number;
  },
) {
  return db.transaction(async (tx) => {
    const [existingTrack] = await tx.select().from(track).where(eq(track.id, trackId)).limit(1);
    if (!existingTrack) return { kind: "not_found" as const };

    const [assessment] = await tx
      .select({ id: learningAssessment.id, published: learningAssessment.published })
      .from(learningAssessment)
      .where(eq(learningAssessment.id, input.assessmentId))
      .limit(1);
    if (!assessment) return { kind: "assessment_not_found" as const };
    if (!assessment.published) return { kind: "assessment_not_published" as const };

    const [{ value: questionCount }] = await tx
      .select({ value: count() })
      .from(learningQuestion)
      .where(eq(learningQuestion.assessmentId, assessment.id));
    if (Number(questionCount) === 0) return { kind: "assessment_empty" as const };

    const [existingExam] = await tx
      .select()
      .from(trackExam)
      .where(eq(trackExam.trackId, trackId))
      .limit(1);

    let saved: TrackExamRow;
    if (existingExam) {
      const [updated] = await tx
        .update(trackExam)
        .set({
          assessmentId: input.assessmentId,
          minScore: input.minScore,
          maxAttempts: input.maxAttempts,
          cooldownHours: input.cooldownHours,
          updatedAt: new Date(),
        })
        .where(eq(trackExam.id, existingExam.id))
        .returning();
      saved = updated;
    } else {
      const [inserted] = await tx
        .insert(trackExam)
        .values({
          trackId,
          assessmentId: input.assessmentId,
          minScore: input.minScore,
          maxAttempts: input.maxAttempts,
          cooldownHours: input.cooldownHours,
        })
        .returning();
      saved = inserted;
    }

    await tx.update(track).set({ updatedAt: new Date() }).where(eq(track.id, trackId));

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "admin.track.exam.upsert",
      entityType: "track_exam",
      entityId: saved.id,
      metadata: {
        trackId,
        assessmentId: input.assessmentId,
        minScore: input.minScore,
        maxAttempts: input.maxAttempts,
        cooldownHours: input.cooldownHours,
      },
    });

    return { kind: "ok" as const, exam: saved };
  });
}

export async function deleteTrackExam(actorUserId: string, trackId: string) {
  return db.transaction(async (tx) => {
    const [existingExam] = await tx
      .select()
      .from(trackExam)
      .where(eq(trackExam.trackId, trackId))
      .limit(1);
    if (!existingExam) return { kind: "not_found" as const };

    const [{ value: attemptsCount }] = await tx
      .select({ value: count() })
      .from(trackExamAttempt)
      .where(eq(trackExamAttempt.trackExamId, existingExam.id));
    if (Number(attemptsCount) > 0) {
      return { kind: "attempts_exist" as const };
    }

    await tx.delete(trackExam).where(eq(trackExam.id, existingExam.id));
    await tx.insert(auditLogs).values({
      actorUserId,
      action: "admin.track.exam.delete",
      entityType: "track_exam",
      entityId: existingExam.id,
      metadata: { trackId },
    });
    return { kind: "ok" as const };
  });
}

export async function setTrackStatus(
  actorUserId: string,
  trackId: string,
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED",
) {
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(track).where(eq(track.id, trackId)).limit(1);
    if (!existing) return { kind: "not_found" as const };

    if (status === "PUBLISHED") {
      const items = await tx.select().from(trackItem).where(eq(trackItem.trackId, trackId));
      const requiredCount = items.filter((i) => i.kind === "REQUIRED").length;
      const optionalCount = items.filter((i) => i.kind === "OPTIONAL").length;
      if (existing.optionalCoursesRequiredCount > optionalCount) {
        return { kind: "invalid_optional_count" as const };
      }

      const [examRow] = await tx
        .select({
          id: trackExam.id,
          published: learningAssessment.published,
          assessmentId: learningAssessment.id,
        })
        .from(trackExam)
        .innerJoin(learningAssessment, eq(trackExam.assessmentId, learningAssessment.id))
        .where(eq(trackExam.trackId, trackId))
        .limit(1);

      if (examRow && !examRow.published) {
        return { kind: "exam_not_published" as const };
      }

      if (
        requiredCount === 0 &&
        existing.optionalCoursesRequiredCount === 0 &&
        existing.practicalHoursRequired === 0 &&
        !examRow
      ) {
        return { kind: "empty_track" as const };
      }
    }

    const [updated] = await tx
      .update(track)
      .set({ status, updatedAt: new Date() })
      .where(eq(track.id, trackId))
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId,
      action: `admin.track.status.${status.toLowerCase()}`,
      entityType: "track",
      entityId: trackId,
      metadata: { previousStatus: existing.status, nextStatus: status },
    });

    return { kind: "ok" as const, track: updated };
  });
}

export async function deleteDraftTrack(actorUserId: string, trackId: string) {
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(track).where(eq(track.id, trackId)).limit(1);
    if (!existing) return { kind: "not_found" as const };
    const [{ value: enrollmentsCount }] = await tx
      .select({ value: count() })
      .from(trackEnrollment)
      .where(eq(trackEnrollment.trackId, trackId));

    if (existing.status !== "DRAFT" || Number(enrollmentsCount) > 0) {
      return { kind: "must_archive" as const };
    }

    await tx.delete(track).where(eq(track.id, trackId));
    await tx.insert(auditLogs).values({
      actorUserId,
      action: "admin.track.delete",
      entityType: "track",
      entityId: trackId,
      metadata: { slug: existing.slug },
    });
    return { kind: "ok" as const };
  });
}

export async function adminRejectPracticalHoursLog(
  actorUserId: string,
  trackId: string,
  logId: string,
  reason: string,
) {
  const trimmedReason = reason.trim();
  if (trimmedReason.length < 3 || trimmedReason.length > 500) {
    return { kind: "reason_required" as const };
  }

  const now = new Date();

  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select({
        log: practicalHoursLog,
        enrollment: trackEnrollment,
        trackRow: track,
      })
      .from(practicalHoursLog)
      .innerJoin(trackEnrollment, eq(practicalHoursLog.enrollmentId, trackEnrollment.id))
      .innerJoin(track, eq(trackEnrollment.trackId, track.id))
      .where(
        and(
          eq(practicalHoursLog.id, logId),
          eq(trackEnrollment.trackId, trackId),
        ),
      )
      .limit(1)
      .for("update", { of: practicalHoursLog });

    if (!locked) return { kind: "not_found" as const };
    if (locked.log.status === "REJECTED") {
      return { kind: "already_rejected" as const };
    }

    const [updated] = await tx
      .update(practicalHoursLog)
      .set({
        status: "REJECTED",
        rejectionReason: trimmedReason,
        tokenUsedAt: locked.log.tokenUsedAt ?? now,
        updatedAt: now,
      })
      .where(eq(practicalHoursLog.id, logId))
      .returning();

    const enrollmentAlreadyCompleted = locked.enrollment.status === "COMPLETED";
    const synced = await evaluateAndSyncTrackEnrollment(tx, {
      userId: locked.enrollment.userId,
      trackRow: locked.trackRow,
      enrollment: locked.enrollment,
      syncMutations: !enrollmentAlreadyCompleted,
      now,
    });

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "admin.track.practical_hours.reject",
      entityType: "practical_hours_log",
      entityId: logId,
      metadata: {
        trackId,
        enrollmentId: locked.enrollment.id,
        learnerUserId: locked.enrollment.userId,
        previousStatus: locked.log.status,
        previousConfirmedVia: locked.log.confirmedVia,
        hours: Number.parseFloat(String(updated.hours)) || 0,
        reason: trimmedReason,
        enrollmentAlreadyCompleted,
        enrollmentCompletionRetained: enrollmentAlreadyCompleted,
        recalculatedProgressPercent: synced.progress.progressPercent,
      },
    });

    return {
      kind: "ok" as const,
      entry: {
        id: updated.id,
        status: updated.status as "REJECTED",
        rejectionReason: updated.rejectionReason,
      },
      enrollmentAlreadyCompleted,
      recalculatedProgressPercent: synced.progress.progressPercent,
    };
  });
}
