import "server-only";
import crypto from "node:crypto";
import { and, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/server/db";
import {
  applicationDocument,
  auditLogs,
  avsBookingRequests,
  avsProfiles,
  courses,
  enrollments,
  learningAssessment,
  learningAttempt,
  notifications,
  outboxEvent,
  personaMembership,
  practitionerApplication,
  practitionerApproval,
  practitionerLevel,
  practitionerPromotions,
  practitionerRenewalReminder,
  user,
  type ApplicationDocumentRow,
} from "@/server/db/schema";
import { upsertPractitionerProfileForUserTx } from "@/server/practitioners/profile";
import { generateAvsUniqueIdentifier } from "@/server/services/avs-certification-engine";
import { getTrackEligibility, listCompletedTracks } from "@/server/tracks/public";
import { runOutboxCycle } from "@/server/queue/worker-engine";
import type { Locale } from "@/types";
import {
  APPLICATION_DOCUMENT_MAX_BYTES,
  RENEWAL_WARNING_DAYS,
  getDocumentRetentionDaysAfterClose,
  getPractitionerLevelLabel,
  type ApplicationDocumentStatus,
  type ApplicationDocumentType,
  type ApplicationPath,
  type ApplicationStatus,
  type DocumentsStepStatus,
  type ExamStepStatus,
  type InterviewStepStatus,
  type PractitionerApprovalStatus,
  type PractitionerLevelNumber,
  type PractitionerTarget,
  type RenewalReminderStep,
} from "./constants";
import {
  addDaysUtc,
  addOneYearUtc,
  canTransitionApplicationStatus,
  computeReapplyEligibleAt,
  evaluateApplicationSubmissionEligibility,
  evaluateRenewalCycle,
  evaluateStepAdvancePreconditions,
  isOpenApplicationStatus,
  sniffApplicationDocumentMime,
} from "./state-machine";
import {
  buildPrivateDocumentObjectKey,
  computeDocumentSha256,
  deleteApplicationDocumentBytes,
  issueDocumentSignedOpenUrl,
  saveApplicationDocumentBytes,
} from "./storage";

function normalizeLocale(value: string | null | undefined): Locale {
  return value === "ar" ? "ar" : value === "en" ? "en" : "fr";
}

function mailKindForReminderStep(step: RenewalReminderStep) {
  switch (step) {
    case "DAYS_30":
      return "RENEWAL_REMINDER_30" as const;
    case "DAYS_7":
      return "RENEWAL_REMINDER_7" as const;
    case "DAYS_0":
      return "RENEWAL_REMINDER_0" as const;
    case "B3_EXPIRED":
      return "B3_EXPIRED" as const;
  }
}

async function flushApplicationEmailBestEffort(idempotencyKey: string) {
  try {
    await runOutboxCycle({
      eventType: "PRACTITIONER_APPLICATION_EMAIL",
      idempotencyKey,
      batchSize: 1,
    });
  } catch {
    // Worker or cron retries pending outbox rows safely.
  }
}

function safeRevalidateDirectoryPaths() {
  try {
    revalidatePath("/[locale]/avs", "page");
    revalidatePath("/[locale]/specialistes", "page");
    revalidatePath("/fr/avs");
    revalidatePath("/ar/avs");
    revalidatePath("/fr/specialistes");
    revalidatePath("/ar/specialistes");
    revalidatePath("/[locale]/candidature", "page");
    revalidatePath("/[locale]/admin/verification", "page");
  } catch {
    // Ignore outside HTTP request context (e.g. unit/integration scripts).
  }
}

export type SafeApplicationDocumentView = {
  id: string;
  applicationId: string;
  type: ApplicationDocumentType;
  originalName: string;
  mime: string;
  size: number;
  sha256: string;
  status: ApplicationDocumentStatus;
  reason: string | null;
  issuedAt: Date | null;
  expiresAt: Date | null;
  reviewedAt: Date | null;
  deletedFromStorageAt: Date | null;
  createdAt: Date;
};

function toSafeDocumentView(row: ApplicationDocumentRow): SafeApplicationDocumentView {
  return {
    id: row.id,
    applicationId: row.applicationId,
    type: row.type as ApplicationDocumentType,
    originalName: row.originalName,
    mime: row.mime,
    size: row.size,
    sha256: row.sha256,
    status: row.status as ApplicationDocumentStatus,
    reason: row.reason,
    issuedAt: row.issuedAt,
    expiresAt: row.expiresAt,
    reviewedAt: row.reviewedAt,
    deletedFromStorageAt: row.deletedFromStorageAt,
    createdAt: row.createdAt,
  };
}

type TxExecutor = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function guardNotOwnApplication(
  tx: TxExecutor,
  input: {
    adminUserId: string;
    subjectUserId: string;
    entityType: "practitioner_application" | "application_document" | "practitioner_approval";
    entityId: string;
    attemptedAction: string;
    applicationId?: string | null;
  },
): Promise<{ ok: false; error: "OWN_APPLICATION" } | null> {
  if (input.adminUserId !== input.subjectUserId) {
    return null;
  }
  await tx.insert(auditLogs).values({
    actorUserId: input.adminUserId,
    action: "practitioner_application.self_action_denied",
    entityType: input.entityType,
    entityId: input.entityId,
    metadata: {
      attemptedAction: input.attemptedAction,
      applicationId: input.applicationId ?? input.entityId,
      reason: "OWN_APPLICATION",
    },
  });
  return { ok: false as const, error: "OWN_APPLICATION" as const };
}

export async function getLearnerApplicationWorkspace(userId: string) {
  const [apps, avsElig, specElig, completedTracks, approvals, levels] = await Promise.all([
    db
      .select()
      .from(practitionerApplication)
      .where(eq(practitionerApplication.userId, userId))
      .orderBy(desc(practitionerApplication.createdAt)),
    getTrackEligibility(userId, "AVS"),
    getTrackEligibility(userId, "SPECIALIST"),
    listCompletedTracks(userId),
    db
      .select()
      .from(practitionerApproval)
      .where(eq(practitionerApproval.userId, userId))
      .orderBy(desc(practitionerApproval.approvedAt)),
    db
      .select()
      .from(practitionerLevel)
      .where(eq(practitionerLevel.userId, userId))
      .orderBy(desc(practitionerLevel.validFrom), desc(practitionerLevel.createdAt)),
  ]);

  const appIds = apps.map((a) => a.id);
  const promoIds = apps.map((a) => a.promotionId).filter((v): v is string => Boolean(v));
  const assessmentIds = apps.map((a) => a.equivalenceAssessmentId).filter((v): v is string => Boolean(v));

  const [docs, promos, assessments] = await Promise.all([
    appIds.length
      ? db
          .select()
          .from(applicationDocument)
          .where(and(inArray(applicationDocument.applicationId, appIds), isNull(applicationDocument.deletedFromStorageAt)))
          .orderBy(desc(applicationDocument.createdAt))
      : Promise.resolve([]),
    promoIds.length
      ? db
          .select({
            id: practitionerPromotions.id,
            interviewStatus: practitionerPromotions.interviewStatus,
            interviewScheduledAt: practitionerPromotions.interviewScheduledAt,
            interviewVideoUrl: practitionerPromotions.interviewVideoUrl,
            interviewScore: practitionerPromotions.interviewScore,
          })
          .from(practitionerPromotions)
          .where(inArray(practitionerPromotions.id, promoIds))
      : Promise.resolve([]),
    assessmentIds.length
      ? db
          .select({
            id: learningAssessment.id,
            titleFr: learningAssessment.titleFr,
            titleAr: learningAssessment.titleAr,
            passingScore: learningAssessment.passingScore,
            timeLimitSeconds: learningAssessment.timeLimitSeconds,
            courseSlug: courses.slug,
          })
          .from(learningAssessment)
          .innerJoin(courses, eq(courses.id, learningAssessment.courseId))
          .where(inArray(learningAssessment.id, assessmentIds))
      : Promise.resolve([]),
  ]);

  const promoMap = new Map(promos.map((p) => [p.id, p]));
  const assessmentMap = new Map(assessments.map((a) => [a.id, a]));

  const latestLevelByTarget = new Map<string, typeof levels[number]>();
  for (const lvl of levels) {
    if (!latestLevelByTarget.has(lvl.target)) {
      latestLevelByTarget.set(lvl.target, lvl);
    }
  }

  return {
    applications: apps.map((app) => ({
      ...app,
      documents: docs.filter((d) => d.applicationId === app.id).map(toSafeDocumentView),
      interview: app.promotionId ? promoMap.get(app.promotionId) ?? null : null,
      assignedAssessment: app.equivalenceAssessmentId
        ? assessmentMap.get(app.equivalenceAssessmentId) ?? null
        : null,
    })),
    eligibility: {
      AVS: avsElig,
      SPECIALIST: specElig,
    },
    completedTracks,
    approvals: approvals.map((approval) => {
      const latestLvl = latestLevelByTarget.get(approval.target);
      return {
        ...approval,
        level: latestLvl?.level ?? null,
        levelLabelFr: getPractitionerLevelLabel(latestLvl?.level, "fr"),
        levelLabelAr: getPractitionerLevelLabel(latestLvl?.level, "ar"),
      };
    }),
  };
}

export async function createApplicationDraft(input: {
  userId: string;
  target: PractitionerTarget;
  specialistCategory?: string | null;
  path: ApplicationPath;
  locale: Locale;
  cityFr?: string | null;
  cityAr?: string | null;
  governorateFr?: string | null;
  governorateAr?: string | null;
  specialtyFr?: string | null;
  specialtyAr?: string | null;
  motivation?: string | null;
  equivalenceDiplomaTitle?: string | null;
  equivalenceInstitution?: string | null;
}) {
  if (input.target === "SPECIALIST" && !input.specialistCategory?.trim()) {
    return { ok: false as const, error: "SPECIALIST_CATEGORY_REQUIRED" as const };
  }

  const eligibility =
    input.path === "TRACK" ? await getTrackEligibility(input.userId, input.target) : null;

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.userId}))`);

    const [usr] = await tx
      .select({ id: user.id, isPreviewAccount: user.isPreviewAccount })
      .from(user)
      .where(eq(user.id, input.userId))
      .limit(1);

    if (!usr) return { ok: false as const, error: "USER_NOT_FOUND" as const };
    if (usr.isPreviewAccount) return { ok: false as const, error: "PREVIEW_READ_ONLY" as const };

    const [openExisting] = await tx
      .select({ id: practitionerApplication.id })
      .from(practitionerApplication)
      .where(
        and(
          eq(practitionerApplication.userId, input.userId),
          eq(practitionerApplication.target, input.target),
          inArray(practitionerApplication.status, [
            "DRAFT",
            "SUBMITTED",
            "DOCUMENTS_REVIEW",
            "EXAM",
            "INTERVIEW",
            "DECISION",
          ]),
        ),
      )
      .limit(1);

    if (openExisting) {
      return { ok: false as const, error: "OPEN_APPLICATION_EXISTS" as const, existingId: openExisting.id };
    }

    const [latestRejected] = await tx
      .select({ reapplyEligibleAt: practitionerApplication.reapplyEligibleAt })
      .from(practitionerApplication)
      .where(
        and(
          eq(practitionerApplication.userId, input.userId),
          eq(practitionerApplication.target, input.target),
          eq(practitionerApplication.status, "REJECTED"),
        ),
      )
      .orderBy(desc(practitionerApplication.decidedAt))
      .limit(1);

    if (latestRejected?.reapplyEligibleAt && latestRejected.reapplyEligibleAt.getTime() > Date.now()) {
      return {
        ok: false as const,
        error: "REAPPLY_COOLDOWN" as const,
        reapplyEligibleAt: latestRejected.reapplyEligibleAt,
      };
    }

    const now = new Date();
    const [created] = await tx
      .insert(practitionerApplication)
      .values({
        userId: input.userId,
        target: input.target,
        specialistCategory: input.target === "SPECIALIST" ? input.specialistCategory?.trim() || null : null,
        path: input.path,
        trackId: eligibility?.trackId ?? null,
        status: "DRAFT",
        documentsStatus: "PENDING",
        examStatus: input.path === "TRACK" && eligibility?.eligible ? "PASSED" : "NOT_STARTED",
        interviewStatus: "NOT_SCHEDULED",
        cityFr: input.cityFr?.trim() || null,
        cityAr: input.cityAr?.trim() || null,
        governorateFr: input.governorateFr?.trim() || null,
        governorateAr: input.governorateAr?.trim() || null,
        specialtyFr: input.specialtyFr?.trim() || null,
        specialtyAr: input.specialtyAr?.trim() || null,
        motivation: input.motivation?.trim() || null,
        equivalenceDiplomaTitle: input.equivalenceDiplomaTitle?.trim() || null,
        equivalenceInstitution: input.equivalenceInstitution?.trim() || null,
        locale: input.locale,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId: input.userId,
      action: "practitioner_application.create",
      entityType: "practitioner_application",
      entityId: created.id,
      metadata: { target: created.target, path: created.path },
    });

    return { ok: true as const, application: created };
  });
}

export async function updateApplicationDraft(input: {
  userId: string;
  applicationId: string;
  patch: {
    specialistCategory?: string | null;
    cityFr?: string | null;
    cityAr?: string | null;
    governorateFr?: string | null;
    governorateAr?: string | null;
    specialtyFr?: string | null;
    specialtyAr?: string | null;
    motivation?: string | null;
    equivalenceDiplomaTitle?: string | null;
    equivalenceInstitution?: string | null;
    locale?: Locale;
  };
}) {
  return db.transaction(async (tx) => {
    const [usr] = await tx
      .select({ isPreviewAccount: user.isPreviewAccount })
      .from(user)
      .where(eq(user.id, input.userId))
      .limit(1);
    if (usr?.isPreviewAccount) return { ok: false as const, error: "PREVIEW_READ_ONLY" as const };

    const [app] = await tx
      .select()
      .from(practitionerApplication)
      .where(eq(practitionerApplication.id, input.applicationId))
      .for("update");

    if (!app) return { ok: false as const, error: "NOT_FOUND" as const };
    if (app.userId !== input.userId) return { ok: false as const, error: "FORBIDDEN" as const };
    if (app.status !== "DRAFT") return { ok: false as const, error: "NOT_EDITABLE" as const };

    const [updated] = await tx
      .update(practitionerApplication)
      .set({
        ...(input.patch.specialistCategory !== undefined && app.target === "SPECIALIST"
          ? { specialistCategory: input.patch.specialistCategory?.trim() || null }
          : {}),
        ...(input.patch.cityFr !== undefined ? { cityFr: input.patch.cityFr?.trim() || null } : {}),
        ...(input.patch.cityAr !== undefined ? { cityAr: input.patch.cityAr?.trim() || null } : {}),
        ...(input.patch.governorateFr !== undefined
          ? { governorateFr: input.patch.governorateFr?.trim() || null }
          : {}),
        ...(input.patch.governorateAr !== undefined
          ? { governorateAr: input.patch.governorateAr?.trim() || null }
          : {}),
        ...(input.patch.specialtyFr !== undefined
          ? { specialtyFr: input.patch.specialtyFr?.trim() || null }
          : {}),
        ...(input.patch.specialtyAr !== undefined
          ? { specialtyAr: input.patch.specialtyAr?.trim() || null }
          : {}),
        ...(input.patch.motivation !== undefined ? { motivation: input.patch.motivation?.trim() || null } : {}),
        ...(input.patch.equivalenceDiplomaTitle !== undefined
          ? { equivalenceDiplomaTitle: input.patch.equivalenceDiplomaTitle?.trim() || null }
          : {}),
        ...(input.patch.equivalenceInstitution !== undefined
          ? { equivalenceInstitution: input.patch.equivalenceInstitution?.trim() || null }
          : {}),
        ...(input.patch.locale !== undefined ? { locale: input.patch.locale } : {}),
        updatedAt: new Date(),
      })
      .where(eq(practitionerApplication.id, app.id))
      .returning();

    return { ok: true as const, application: updated };
  });
}

export async function uploadApplicationDocument(input: {
  userId: string;
  applicationId: string;
  type: ApplicationDocumentType;
  originalName: string;
  bytes: Uint8Array;
  issuedAt?: Date | null;
  expiresAt?: Date | null;
  replaceDocumentId?: string | null;
}) {
  if (input.bytes.length <= 0 || input.bytes.length > APPLICATION_DOCUMENT_MAX_BYTES) {
    return { ok: false as const, error: "INVALID_FILE_SIZE" as const };
  }

  const sniffedMime = sniffApplicationDocumentMime(input.bytes);
  if (!sniffedMime) {
    return { ok: false as const, error: "UNSUPPORTED_MEDIA_TYPE" as const };
  }

  const [usr] = await db
    .select({ id: user.id, isPreviewAccount: user.isPreviewAccount })
    .from(user)
    .where(eq(user.id, input.userId))
    .limit(1);

  if (!usr) return { ok: false as const, error: "USER_NOT_FOUND" as const };
  if (usr.isPreviewAccount) return { ok: false as const, error: "PREVIEW_READ_ONLY" as const };

  const [app] = await db
    .select()
    .from(practitionerApplication)
    .where(eq(practitionerApplication.id, input.applicationId))
    .limit(1);

  if (!app) return { ok: false as const, error: "NOT_FOUND" as const };
  if (app.userId !== input.userId) return { ok: false as const, error: "FORBIDDEN" as const };

  const uploadAllowedStatuses: readonly ApplicationStatus[] = ["DRAFT", "SUBMITTED", "DOCUMENTS_REVIEW"];
  if (!uploadAllowedStatuses.includes(app.status as ApplicationStatus)) {
    return { ok: false as const, error: "UPLOAD_NOT_ALLOWED_IN_STATUS" as const };
  }

  const docId = crypto.randomUUID();
  const objectKey = buildPrivateDocumentObjectKey(app.id, docId, sniffedMime);
  const sha256 = computeDocumentSha256(input.bytes);
  const safeOriginalName = input.originalName.replace(/[\r\n\0]/g, "").trim().slice(0, 180) || "document";

  const now = new Date();
  const effectiveIssuedAt = input.issuedAt ?? null;
  const effectiveExpiresAt =
    input.expiresAt ??
    (input.type === "CRIMINAL_RECORD_B3" ? addOneYearUtc(effectiveIssuedAt ?? now) : null);

  // Store private bytes before DB commit; delete on DB rollback/failure.
  await saveApplicationDocumentBytes({
    objectKey,
    filename: safeOriginalName,
    mime: sniffedMime,
    bytes: input.bytes,
  });

  const keysToDeleteAfterCommit: string[] = [];

  try {
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${app.id}))`);

      const [lockedApp] = await tx
        .select()
        .from(practitionerApplication)
        .where(eq(practitionerApplication.id, app.id))
        .for("update");

      if (!lockedApp || !uploadAllowedStatuses.includes(lockedApp.status as ApplicationStatus)) {
        return { ok: false as const, error: "UPLOAD_NOT_ALLOWED_IN_STATUS" as const };
      }

      // Supersede any rejected document being replaced (or rejected document of same type)
      const rejectedWhere = input.replaceDocumentId
        ? and(
            eq(applicationDocument.id, input.replaceDocumentId),
            eq(applicationDocument.applicationId, app.id),
            eq(applicationDocument.status, "REJECTED"),
            isNull(applicationDocument.deletedFromStorageAt),
          )
        : and(
            eq(applicationDocument.applicationId, app.id),
            eq(applicationDocument.type, input.type),
            eq(applicationDocument.status, "REJECTED"),
            isNull(applicationDocument.deletedFromStorageAt),
          );

      const supersededRows = await tx
        .update(applicationDocument)
        .set({ deletedFromStorageAt: now, updatedAt: now })
        .where(rejectedWhere)
        .returning({ objectKey: applicationDocument.objectKey });

      for (const row of supersededRows) {
        keysToDeleteAfterCommit.push(row.objectKey);
      }

      const [created] = await tx
        .insert(applicationDocument)
        .values({
          id: docId,
          applicationId: app.id,
          userId: input.userId,
          type: input.type,
          objectKey,
          originalName: safeOriginalName,
          mime: sniffedMime,
          size: input.bytes.length,
          sha256,
          status: "PENDING",
          issuedAt: effectiveIssuedAt,
          expiresAt: effectiveExpiresAt,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      if (lockedApp.status === "DOCUMENTS_REVIEW" && lockedApp.documentsStatus === "REJECTED") {
        await tx
          .update(practitionerApplication)
          .set({ documentsStatus: "IN_REVIEW", updatedAt: now })
          .where(eq(practitionerApplication.id, app.id));
      } else {
        await tx
          .update(practitionerApplication)
          .set({ updatedAt: now })
          .where(eq(practitionerApplication.id, app.id));
      }

      await tx.insert(auditLogs).values({
        actorUserId: input.userId,
        action: "practitioner_application.document.upload",
        entityType: "application_document",
        entityId: created.id,
        metadata: {
          applicationId: app.id,
          type: created.type,
          mime: created.mime,
          size: created.size,
          replacedCount: supersededRows.length,
        },
      });

      return { ok: true as const, document: toSafeDocumentView(created) };
    });

    if (!result.ok) {
      await deleteApplicationDocumentBytes(objectKey).catch(() => undefined);
      return result;
    }

    for (const oldKey of keysToDeleteAfterCommit) {
      await deleteApplicationDocumentBytes(oldKey).catch(() => undefined);
    }

    return result;
  } catch (error) {
    await deleteApplicationDocumentBytes(objectKey).catch(() => undefined);
    throw error;
  }
}

export async function submitApplication(input: { userId: string; applicationId: string }) {
  const [appPrecheck] = await db
    .select({
      id: practitionerApplication.id,
      userId: practitionerApplication.userId,
      target: practitionerApplication.target,
      path: practitionerApplication.path,
    })
    .from(practitionerApplication)
    .where(eq(practitionerApplication.id, input.applicationId))
    .limit(1);

  if (!appPrecheck) return { ok: false as const, error: "NOT_FOUND" as const };
  if (appPrecheck.userId !== input.userId) return { ok: false as const, error: "FORBIDDEN" as const };

  const eligibility =
    appPrecheck.path === "TRACK"
      ? await getTrackEligibility(input.userId, appPrecheck.target as PractitionerTarget)
      : null;

  let outboxKey: string | null = null;

  const txResult = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.userId}))`);

    const [usr] = await tx
      .select({ id: user.id, isPreviewAccount: user.isPreviewAccount, locale: user.locale })
      .from(user)
      .where(eq(user.id, input.userId))
      .limit(1);

    if (!usr) return { ok: false as const, error: "USER_NOT_FOUND" as const };
    if (usr.isPreviewAccount) return { ok: false as const, error: "PREVIEW_READ_ONLY" as const };

    const [app] = await tx
      .select()
      .from(practitionerApplication)
      .where(eq(practitionerApplication.id, input.applicationId))
      .for("update");

    if (!app) return { ok: false as const, error: "NOT_FOUND" as const };
    if (app.userId !== input.userId) return { ok: false as const, error: "FORBIDDEN" as const };
    if (!canTransitionApplicationStatus(app.status as ApplicationStatus, "SUBMITTED")) {
      return { ok: false as const, error: "INVALID_TRANSITION" as const };
    }

    const [latestRejected] = await tx
      .select({ reapplyEligibleAt: practitionerApplication.reapplyEligibleAt })
      .from(practitionerApplication)
      .where(
        and(
          eq(practitionerApplication.userId, input.userId),
          eq(practitionerApplication.target, app.target),
          eq(practitionerApplication.status, "REJECTED"),
        ),
      )
      .orderBy(desc(practitionerApplication.decidedAt))
      .limit(1);

    const activeDocs = await tx
      .select({ type: applicationDocument.type, status: applicationDocument.status })
      .from(applicationDocument)
      .where(
        and(
          eq(applicationDocument.applicationId, app.id),
          isNull(applicationDocument.deletedFromStorageAt),
        ),
      );

    const hasDiploma = activeDocs.some((d) => d.type === "DIPLOMA" && d.status !== "REJECTED");
    const now = new Date();

    const check = evaluateApplicationSubmissionEligibility({
      path: app.path as ApplicationPath,
      trackEligible: Boolean(eligibility?.eligible),
      hasDiplomaDocument: hasDiploma,
      latestRejectedReapplyAt: latestRejected?.reapplyEligibleAt,
      now,
    });

    if (!check.ok) {
      return {
        ok: false as const,
        error: check.reason,
        reapplyEligibleAt: check.reapplyEligibleAt,
      };
    }

    const [updated] = await tx
      .update(practitionerApplication)
      .set({
        status: "SUBMITTED",
        documentsStatus: activeDocs.length > 0 ? "IN_REVIEW" : "PENDING",
        trackId: app.path === "TRACK" ? eligibility?.trackId ?? app.trackId : null,
        examStatus: app.path === "TRACK" && eligibility?.eligible ? "PASSED" : app.examStatus,
        examCheckedAt: app.path === "TRACK" && eligibility?.eligible ? now : app.examCheckedAt,
        submittedAt: now,
        updatedAt: now,
      })
      .where(eq(practitionerApplication.id, app.id))
      .returning();

    const locale = normalizeLocale(app.locale || usr.locale);
    const ar = locale === "ar";

    await tx.insert(notifications).values({
      userId: input.userId,
      type: "practitioner_application_submitted",
      title: ar ? "تم تقديم طلب الاعتماد" : "Candidature soumise",
      body: ar
        ? "تم استلام ملفكم وهو الآن قيد المراجعة من لجنة التحقق."
        : "Votre dossier a bien été transmis à la commission de vérification ANEI.",
      href: `/${locale}/candidature`,
    });

    outboxKey = `app-submitted:${app.id}`;
    await tx
      .insert(outboxEvent)
      .values({
        aggregateType: "practitionerApplication",
        aggregateId: app.id,
        eventType: "PRACTITIONER_APPLICATION_EMAIL",
        payload: {
          userId: input.userId,
          applicationId: app.id,
          kind: "SUBMITTED",
          locale,
        },
        idempotencyKey: outboxKey,
      })
      .onConflictDoNothing({ target: outboxEvent.idempotencyKey });

    await tx.insert(auditLogs).values({
      actorUserId: input.userId,
      action: "practitioner_application.submit",
      entityType: "practitioner_application",
      entityId: app.id,
      metadata: { target: app.target, path: app.path },
    });

    return { ok: true as const, application: updated };
  });

  if (txResult.ok && outboxKey) {
    await flushApplicationEmailBestEffort(outboxKey);
  }

  return txResult;
}

export async function withdrawApplication(input: { userId: string; applicationId: string }) {
  return db.transaction(async (tx) => {
    const [usr] = await tx
      .select({ isPreviewAccount: user.isPreviewAccount })
      .from(user)
      .where(eq(user.id, input.userId))
      .limit(1);
    if (usr?.isPreviewAccount) return { ok: false as const, error: "PREVIEW_READ_ONLY" as const };

    const [app] = await tx
      .select()
      .from(practitionerApplication)
      .where(eq(practitionerApplication.id, input.applicationId))
      .for("update");

    if (!app) return { ok: false as const, error: "NOT_FOUND" as const };
    if (app.userId !== input.userId) return { ok: false as const, error: "FORBIDDEN" as const };
    if (!canTransitionApplicationStatus(app.status as ApplicationStatus, "WITHDRAWN")) {
      return { ok: false as const, error: "INVALID_TRANSITION" as const };
    }

    const now = new Date();
    const retentionDays = getDocumentRetentionDaysAfterClose();
    const purgeAfter = addDaysUtc(now, retentionDays);

    const [updated] = await tx
      .update(practitionerApplication)
      .set({
        status: "WITHDRAWN",
        withdrawnAt: now,
        documentsPurgeAfter: purgeAfter,
        updatedAt: now,
      })
      .where(eq(practitionerApplication.id, app.id))
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId: input.userId,
      action: "practitioner_application.withdraw",
      entityType: "practitioner_application",
      entityId: app.id,
      metadata: { target: app.target, purgeAfter: purgeAfter.toISOString() },
    });

    return { ok: true as const, application: updated };
  });
}

export async function checkAndSyncExamResult(input: {
  applicationId: string;
  actorUserId: string;
  isAdmin: boolean;
}) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.applicationId}))`);

    const [app] = await tx
      .select()
      .from(practitionerApplication)
      .where(eq(practitionerApplication.id, input.applicationId))
      .for("update");

    if (!app) return { ok: false as const, error: "NOT_FOUND" as const };
    if (!input.isAdmin && app.userId !== input.actorUserId) {
      return { ok: false as const, error: "FORBIDDEN" as const };
    }
    if (input.isAdmin) {
      const own = await guardNotOwnApplication(tx, {
        adminUserId: input.actorUserId,
        subjectUserId: app.userId,
        entityType: "practitioner_application",
        entityId: app.id,
        applicationId: app.id,
        attemptedAction: "exam.sync",
      });
      if (own) return own;
    }

    const now = new Date();

    if (app.path === "TRACK") {
      const elig = await getTrackEligibility(app.userId, app.target as PractitionerTarget);
      if (!elig.eligible) {
        return { ok: true as const, examStatus: app.examStatus as ExamStepStatus, passed: false };
      }
      const [updated] = await tx
        .update(practitionerApplication)
        .set({
          trackId: elig.trackId ?? app.trackId,
          examStatus: "PASSED",
          examCheckedAt: now,
          updatedAt: now,
        })
        .where(eq(practitionerApplication.id, app.id))
        .returning();
      return {
        ok: true as const,
        examStatus: updated.examStatus as ExamStepStatus,
        passed: true,
        application: updated,
      };
    }

    if (!app.equivalenceAssessmentId) {
      return { ok: false as const, error: "EXAM_NOT_ASSIGNED" as const };
    }

    const [assessment] = await tx
      .select({ id: learningAssessment.id, maxAttempts: learningAssessment.maxAttempts })
      .from(learningAssessment)
      .where(eq(learningAssessment.id, app.equivalenceAssessmentId))
      .limit(1);

    if (!assessment) {
      return { ok: false as const, error: "ASSESSMENT_NOT_FOUND" as const };
    }

    const gradedAttempts = await tx
      .select()
      .from(learningAttempt)
      .where(
        and(
          eq(learningAttempt.userId, app.userId),
          eq(learningAttempt.assessmentId, assessment.id),
          eq(learningAttempt.status, "GRADED"),
        ),
      )
      .orderBy(desc(learningAttempt.passed), desc(learningAttempt.percentage), desc(learningAttempt.submittedAt));

    const best = gradedAttempts[0];
    let nextExamStatus: ExamStepStatus = "ASSIGNED";
    if (best?.passed) {
      nextExamStatus = "PASSED";
    } else if (gradedAttempts.length >= assessment.maxAttempts) {
      nextExamStatus = "FAILED";
    }

    const [updated] = await tx
      .update(practitionerApplication)
      .set({
        examStatus: nextExamStatus,
        examAttemptId: best?.id ?? null,
        examScorePercent: best?.percentage ?? null,
        examCheckedAt: now,
        updatedAt: now,
      })
      .where(eq(practitionerApplication.id, app.id))
      .returning();

    return {
      ok: true as const,
      examStatus: nextExamStatus,
      passed: nextExamStatus === "PASSED",
      scorePercent: best?.percentage ?? null,
      application: updated,
    };
  });
}

export async function getAdminVerificationBoardData(filters?: {
  target?: PractitionerTarget | "ALL";
  path?: ApplicationPath | "ALL";
  minWaitingDays?: number | null;
  q?: string | null;
}) {
  const [apps, docs, promos, approvals, levels, assessments] = await Promise.all([
    db
      .select({
        app: practitionerApplication,
        applicantName: user.name,
        applicantEmail: user.email,
        applicantPhone: user.phone,
      })
      .from(practitionerApplication)
      .innerJoin(user, eq(user.id, practitionerApplication.userId))
      .orderBy(desc(practitionerApplication.submittedAt), desc(practitionerApplication.updatedAt)),
    db
      .select({
        id: applicationDocument.id,
        applicationId: applicationDocument.applicationId,
        type: applicationDocument.type,
        status: applicationDocument.status,
        expiresAt: applicationDocument.expiresAt,
      })
      .from(applicationDocument)
      .where(isNull(applicationDocument.deletedFromStorageAt)),
    db.select().from(practitionerPromotions),
    db
      .select({
        approval: practitionerApproval,
        userName: user.name,
        userEmail: user.email,
        profileSlug: avsProfiles.slug,
        profileVisible: avsProfiles.visible,
        profileVerificationStatus: avsProfiles.verificationStatus,
      })
      .from(practitionerApproval)
      .innerJoin(user, eq(user.id, practitionerApproval.userId))
      .leftJoin(avsProfiles, eq(avsProfiles.id, practitionerApproval.practitionerProfileId))
      .orderBy(desc(practitionerApproval.updatedAt)),
    db
      .select()
      .from(practitionerLevel)
      .orderBy(desc(practitionerLevel.validFrom), desc(practitionerLevel.createdAt)),
    db
      .select({
        id: learningAssessment.id,
        titleFr: learningAssessment.titleFr,
        titleAr: learningAssessment.titleAr,
        passingScore: learningAssessment.passingScore,
        courseTitleFr: courses.titleFr,
        courseTitleAr: courses.titleAr,
      })
      .from(learningAssessment)
      .innerJoin(courses, eq(courses.id, learningAssessment.courseId))
      .where(eq(learningAssessment.published, true)),
  ]);

  const promoMap = new Map(promos.map((p) => [p.id, p]));
  const docsByApp = new Map<string, typeof docs>();
  for (const d of docs) {
    const arr = docsByApp.get(d.applicationId) ?? [];
    arr.push(d);
    docsByApp.set(d.applicationId, arr);
  }

  const nowMs = Date.now();
  const qLower = filters?.q?.trim().toLowerCase() ?? "";

  const mappedApps = apps
    .map(({ app, applicantName, applicantEmail, applicantPhone }) => {
      const refDate = app.submittedAt ?? app.createdAt;
      const waitingDays = Math.max(0, Math.floor((nowMs - refDate.getTime()) / 86_400_000));
      const appDocs = docsByApp.get(app.id) ?? [];
      const promo = app.promotionId ? promoMap.get(app.promotionId) ?? null : null;
      return {
        ...app,
        applicantName,
        applicantEmail,
        applicantPhone,
        waitingDays,
        documentCounts: {
          total: appDocs.length,
          pending: appDocs.filter((d) => d.status === "PENDING").length,
          accepted: appDocs.filter((d) => d.status === "ACCEPTED").length,
          rejected: appDocs.filter((d) => d.status === "REJECTED").length,
        },
        interview: promo
          ? {
              id: promo.id,
              status: promo.interviewStatus,
              score: promo.interviewScore,
              scheduledAt: promo.interviewScheduledAt,
              videoUrl: promo.interviewVideoUrl,
              notes: promo.interviewNotes,
            }
          : null,
      };
    })
    .filter((item) => {
      if (filters?.target && filters.target !== "ALL" && item.target !== filters.target) return false;
      if (filters?.path && filters.path !== "ALL" && item.path !== filters.path) return false;
      if (filters?.minWaitingDays && item.waitingDays < filters.minWaitingDays) return false;
      if (qLower) {
        const hay = `${item.applicantName} ${item.applicantEmail} ${item.specialistCategory ?? ""}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

  const latestLevelByUserTarget = new Map<string, typeof levels[number]>();
  for (const l of levels) {
    const k = `${l.userId}:${l.target}`;
    if (!latestLevelByUserTarget.has(k)) {
      latestLevelByUserTarget.set(k, l);
    }
  }

  const mappedApprovals = approvals.map(
    ({ approval, userName, userEmail, profileSlug, profileVisible, profileVerificationStatus }) => {
      const lvl = latestLevelByUserTarget.get(`${approval.userId}:${approval.target}`);
      const daysUntilRenewal = Math.ceil((approval.renewalDueAt.getTime() - nowMs) / 86_400_000);
      const isDueWithin30Days = approval.status !== "SUSPENDED" && daysUntilRenewal <= RENEWAL_WARNING_DAYS;
      const isB3Expired = Boolean(approval.b3ExpiresAt && approval.b3ExpiresAt.getTime() <= nowMs);
      return {
        ...approval,
        userName,
        userEmail,
        profileSlug,
        profileVisible,
        profileVerificationStatus,
        level: (lvl?.level as PractitionerLevelNumber | undefined) ?? null,
        levelLabelFr: getPractitionerLevelLabel(lvl?.level, "fr"),
        levelLabelAr: getPractitionerLevelLabel(lvl?.level, "ar"),
        daysUntilRenewal,
        isDueWithin30Days,
        isB3Expired,
      };
    },
  );

  return {
    applications: mappedApps,
    approvals: mappedApprovals,
    assessments,
  };
}

export async function getAdminApplicationDetail(applicationId: string) {
  const [row] = await db
    .select({
      app: practitionerApplication,
      applicantName: user.name,
      applicantEmail: user.email,
      applicantPhone: user.phone,
    })
    .from(practitionerApplication)
    .innerJoin(user, eq(user.id, practitionerApplication.userId))
    .where(eq(practitionerApplication.id, applicationId))
    .limit(1);

  if (!row) return null;

  const [docs, promo, approval, levelHistory, logs] = await Promise.all([
    db
      .select()
      .from(applicationDocument)
      .where(eq(applicationDocument.applicationId, applicationId))
      .orderBy(desc(applicationDocument.createdAt)),
    row.app.promotionId
      ? db
          .select()
          .from(practitionerPromotions)
          .where(eq(practitionerPromotions.id, row.app.promotionId))
          .limit(1)
          .then((r) => r[0] ?? null)
      : Promise.resolve(null),
    db
      .select()
      .from(practitionerApproval)
      .where(
        and(
          eq(practitionerApproval.userId, row.app.userId),
          eq(practitionerApproval.target, row.app.target),
        ),
      )
      .limit(1)
      .then((r) => r[0] ?? null),
    db
      .select()
      .from(practitionerLevel)
      .where(
        and(
          eq(practitionerLevel.userId, row.app.userId),
          eq(practitionerLevel.target, row.app.target),
        ),
      )
      .orderBy(desc(practitionerLevel.validFrom), desc(practitionerLevel.createdAt)),
    db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        actorUserId: auditLogs.actorUserId,
        createdAt: auditLogs.createdAt,
        metadata: auditLogs.metadata,
      })
      .from(auditLogs)
      .where(
        or(
          and(eq(auditLogs.entityType, "practitioner_application"), eq(auditLogs.entityId, applicationId)),
          and(
            eq(auditLogs.entityType, "application_document"),
            sql`${auditLogs.metadata}->>'applicationId' = ${applicationId}`,
          ),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(40),
  ]);

  let activeBookings: Array<{
    id: string;
    childName: string;
    parentName: string;
    requestedDate: string;
    requestedTimeSlot: string;
    status: string;
  }> = [];

  if (approval?.practitionerProfileId) {
    activeBookings = await db
      .select({
        id: avsBookingRequests.id,
        childName: avsBookingRequests.childName,
        parentName: avsBookingRequests.parentName,
        requestedDate: avsBookingRequests.requestedDate,
        requestedTimeSlot: avsBookingRequests.requestedTimeSlot,
        status: avsBookingRequests.status,
      })
      .from(avsBookingRequests)
      .where(
        and(
          eq(avsBookingRequests.avsProfileId, approval.practitionerProfileId),
          inArray(avsBookingRequests.status, ["AWAITING_PRACTITIONER_CONFIRMATION", "PENDING", "CONFIRMED"]),
        ),
      );
  }

  return {
    application: row.app,
    applicant: {
      id: row.app.userId,
      name: row.applicantName,
      email: row.applicantEmail,
      phone: row.applicantPhone,
    },
    documents: docs.map(toSafeDocumentView),
    interview: promo,
    approval,
    levelHistory,
    activeBookings,
    auditTrail: logs,
  };
}

export async function openApplicationDocumentAsAdmin(input: {
  applicationId: string;
  documentId: string;
  adminUserId: string;
  reason: string;
}) {
  const cleanReason = input.reason.trim();

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.applicationId}))`);

    const [doc] = await tx
      .select()
      .from(applicationDocument)
      .where(
        and(
          eq(applicationDocument.id, input.documentId),
          eq(applicationDocument.applicationId, input.applicationId),
        ),
      )
      .for("update");

    if (!doc) return { ok: false as const, error: "NOT_FOUND" as const };

    const own = await guardNotOwnApplication(tx, {
      adminUserId: input.adminUserId,
      subjectUserId: doc.userId,
      entityType: "application_document",
      entityId: doc.id,
      applicationId: input.applicationId,
      attemptedAction: "document.open",
    });
    if (own) return own;

    if (cleanReason.length < 3) {
      return { ok: false as const, error: "REASON_REQUIRED" as const };
    }
    if (doc.deletedFromStorageAt) return { ok: false as const, error: "DOCUMENT_PURGED" as const };

    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId,
      action: "practitioner_application.document.open",
      entityType: "application_document",
      entityId: doc.id,
      metadata: {
        applicationId: input.applicationId,
        documentType: doc.type,
        reason: cleanReason,
      },
    });

    const { signedUrl, expiresAt } = issueDocumentSignedOpenUrl({
      docId: doc.id,
      actorId: input.adminUserId,
    });

    return {
      ok: true as const,
      signedUrl,
      expiresAt,
    };
  });
}

export async function reviewApplicationDocument(input: {
  applicationId: string;
  documentId: string;
  adminUserId: string;
  decision: "ACCEPTED" | "REJECTED";
  reason?: string | null;
}) {
  const cleanReason = input.reason?.trim() || null;
  let outboxKey: string | null = null;

  const txResult = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.applicationId}))`);

    const [app] = await tx
      .select()
      .from(practitionerApplication)
      .where(eq(practitionerApplication.id, input.applicationId))
      .for("update");

    if (!app) return { ok: false as const, error: "NOT_FOUND" as const };
    const own = await guardNotOwnApplication(tx, {
      adminUserId: input.adminUserId,
      subjectUserId: app.userId,
      entityType: "practitioner_application",
      entityId: app.id,
      applicationId: app.id,
      attemptedAction: "document.review",
    });
    if (own) return own;

    if (input.decision === "REJECTED" && (!cleanReason || cleanReason.length < 3)) {
      return { ok: false as const, error: "REJECTION_REASON_REQUIRED" as const };
    }
    if (!isOpenApplicationStatus(app.status as ApplicationStatus)) {
      return { ok: false as const, error: "APPLICATION_CLOSED" as const };
    }

    const [doc] = await tx
      .select()
      .from(applicationDocument)
      .where(
        and(
          eq(applicationDocument.id, input.documentId),
          eq(applicationDocument.applicationId, app.id),
          isNull(applicationDocument.deletedFromStorageAt),
        ),
      )
      .for("update");

    if (!doc) return { ok: false as const, error: "DOCUMENT_NOT_FOUND" as const };

    const now = new Date();
    const [updatedDoc] = await tx
      .update(applicationDocument)
      .set({
        status: input.decision,
        reviewerId: input.adminUserId,
        reviewedAt: now,
        reason: cleanReason,
        updatedAt: now,
      })
      .where(eq(applicationDocument.id, doc.id))
      .returning();

    const activeDocs = await tx
      .select({ id: applicationDocument.id, status: applicationDocument.status })
      .from(applicationDocument)
      .where(
        and(
          eq(applicationDocument.applicationId, app.id),
          isNull(applicationDocument.deletedFromStorageAt),
        ),
      );

    let nextDocsStatus: DocumentsStepStatus = "IN_REVIEW";
    if (activeDocs.some((d) => d.status === "REJECTED")) {
      nextDocsStatus = "REJECTED";
    } else if (activeDocs.length > 0 && activeDocs.every((d) => d.status === "ACCEPTED")) {
      nextDocsStatus = "ACCEPTED";
    }

    const nextAppStatus: ApplicationStatus =
      app.status === "SUBMITTED" ? "DOCUMENTS_REVIEW" : (app.status as ApplicationStatus);

    const [updatedApp] = await tx
      .update(practitionerApplication)
      .set({
        status: nextAppStatus,
        documentsStatus: nextDocsStatus,
        updatedAt: now,
      })
      .where(eq(practitionerApplication.id, app.id))
      .returning();

    if (input.decision === "REJECTED") {
      const locale = normalizeLocale(app.locale);
      const ar = locale === "ar";
      await tx.insert(notifications).values({
        userId: app.userId,
        type: "practitioner_document_rejected",
        title: ar ? "وثيقة مرفوضة في ملف الترشح" : "Document refusé dans votre dossier",
        body: ar
          ? `يرجى تعويض الوثيقة المرفوضة. السبب: ${cleanReason}`
          : `Veuillez remplacer le document refusé. Motif : ${cleanReason}`,
        href: `/${locale}/candidature`,
      });

      outboxKey = `app-doc-rejected:${doc.id}:${now.getTime()}`;
      await tx
        .insert(outboxEvent)
        .values({
          aggregateType: "practitionerApplication",
          aggregateId: app.id,
          eventType: "PRACTITIONER_APPLICATION_EMAIL",
          payload: {
            userId: app.userId,
            applicationId: app.id,
            kind: "DOCUMENT_REJECTED",
            locale,
          },
          idempotencyKey: outboxKey,
        })
        .onConflictDoNothing({ target: outboxEvent.idempotencyKey });
    }

    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId,
      action: `practitioner_application.document.${input.decision.toLowerCase()}`,
      entityType: "application_document",
      entityId: doc.id,
      metadata: {
        applicationId: app.id,
        documentType: doc.type,
        reason: cleanReason,
      },
    });

    return {
      ok: true as const,
      document: toSafeDocumentView(updatedDoc),
      application: updatedApp,
    };
  });

  if (txResult.ok && outboxKey) {
    await flushApplicationEmailBestEffort(outboxKey);
  }

  return txResult;
}

export async function assignEquivalenceExam(input: {
  applicationId: string;
  assessmentId: string;
  adminUserId: string;
}) {
  let outboxKey: string | null = null;

  const txResult = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.applicationId}))`);

    const [app] = await tx
      .select()
      .from(practitionerApplication)
      .where(eq(practitionerApplication.id, input.applicationId))
      .for("update");

    if (!app) return { ok: false as const, error: "NOT_FOUND" as const };
    const own = await guardNotOwnApplication(tx, {
      adminUserId: input.adminUserId,
      subjectUserId: app.userId,
      entityType: "practitioner_application",
      entityId: app.id,
      applicationId: app.id,
      attemptedAction: "exam.assign",
    });
    if (own) return own;
    if (app.path !== "EQUIVALENCE") return { ok: false as const, error: "NOT_EQUIVALENCE_PATH" as const };
    if (!isOpenApplicationStatus(app.status as ApplicationStatus)) {
      return { ok: false as const, error: "APPLICATION_CLOSED" as const };
    }

    const [assessment] = await tx
      .select()
      .from(learningAssessment)
      .where(and(eq(learningAssessment.id, input.assessmentId), eq(learningAssessment.published, true)))
      .limit(1);

    if (!assessment) return { ok: false as const, error: "ASSESSMENT_NOT_FOUND" as const };

    // Ensure applicant has an enrollment in assessment's course so existing LMS assessment engine works
    const [existingEnrollment] = await tx
      .select({ id: enrollments.id })
      .from(enrollments)
      .where(and(eq(enrollments.userId, app.userId), eq(enrollments.courseId, assessment.courseId)))
      .limit(1);

    const now = new Date();
    if (!existingEnrollment) {
      await tx.insert(enrollments).values({
        userId: app.userId,
        courseId: assessment.courseId,
        status: "active",
        enrolledAt: now,
      });
    }

    // Check if applicant already passed this assessment
    const [passingAttempt] = await tx
      .select()
      .from(learningAttempt)
      .where(
        and(
          eq(learningAttempt.userId, app.userId),
          eq(learningAttempt.assessmentId, assessment.id),
          eq(learningAttempt.status, "GRADED"),
          eq(learningAttempt.passed, true),
        ),
      )
      .orderBy(desc(learningAttempt.percentage))
      .limit(1);

    const nextExamStatus: ExamStepStatus = passingAttempt ? "PASSED" : "ASSIGNED";

    const [updated] = await tx
      .update(practitionerApplication)
      .set({
        equivalenceAssessmentId: assessment.id,
        examStatus: nextExamStatus,
        examAttemptId: passingAttempt?.id ?? null,
        examScorePercent: passingAttempt?.percentage ?? null,
        examCheckedAt: passingAttempt ? now : null,
        updatedAt: now,
      })
      .where(eq(practitionerApplication.id, app.id))
      .returning();

    const locale = normalizeLocale(app.locale);
    const ar = locale === "ar";

    await tx.insert(notifications).values({
      userId: app.userId,
      type: "practitioner_exam_assigned",
      title: ar ? "تم تعيين امتحان المعادلة" : "Examen d’équivalence assigné",
      body: ar
        ? `تم إسناد اختبار "${assessment.titleAr}" لملفكم.`
        : `L’évaluation « ${assessment.titleFr} » a été assignée à votre dossier.`,
      href: `/${locale}/candidature`,
    });

    outboxKey = `app-exam-assigned:${app.id}:${assessment.id}`;
    await tx
      .insert(outboxEvent)
      .values({
        aggregateType: "practitionerApplication",
        aggregateId: app.id,
        eventType: "PRACTITIONER_APPLICATION_EMAIL",
        payload: {
          userId: app.userId,
          applicationId: app.id,
          kind: "EXAM_ASSIGNED",
          locale,
        },
        idempotencyKey: outboxKey,
      })
      .onConflictDoNothing({ target: outboxEvent.idempotencyKey });

    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId,
      action: "practitioner_application.exam.assign",
      entityType: "practitioner_application",
      entityId: app.id,
      metadata: { assessmentId: assessment.id, examStatus: nextExamStatus },
    });

    return { ok: true as const, application: updated };
  });

  if (txResult.ok && outboxKey) {
    await flushApplicationEmailBestEffort(outboxKey);
  }

  return txResult;
}

export async function advanceApplicationStep(input: {
  applicationId: string;
  toStatus: "DOCUMENTS_REVIEW" | "EXAM" | "INTERVIEW" | "DECISION";
  adminUserId: string;
}) {
  // Sync exam or track eligibility before entering transaction if moving to EXAM or INTERVIEW
  const [preApp] = await db
    .select()
    .from(practitionerApplication)
    .where(eq(practitionerApplication.id, input.applicationId))
    .limit(1);

  if (!preApp) return { ok: false as const, error: "NOT_FOUND" as const };

  let trackEligibility: Awaited<ReturnType<typeof getTrackEligibility>> | null = null;
  if (preApp.userId !== input.adminUserId) {
    if (preApp.path === "TRACK" && (input.toStatus === "EXAM" || input.toStatus === "INTERVIEW")) {
      trackEligibility = await getTrackEligibility(preApp.userId, preApp.target as PractitionerTarget);
    }
    if (input.toStatus === "INTERVIEW") {
      await checkAndSyncExamResult({
        applicationId: preApp.id,
        actorUserId: input.adminUserId,
        isAdmin: true,
      });
    }
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.applicationId}))`);

    const [app] = await tx
      .select()
      .from(practitionerApplication)
      .where(eq(practitionerApplication.id, input.applicationId))
      .for("update");

    if (!app) return { ok: false as const, error: "NOT_FOUND" as const };
    const own = await guardNotOwnApplication(tx, {
      adminUserId: input.adminUserId,
      subjectUserId: app.userId,
      entityType: "practitioner_application",
      entityId: app.id,
      applicationId: app.id,
      attemptedAction: `step.advance:${input.toStatus}`,
    });
    if (own) return own;

    const activeDocs = await tx
      .select({ type: applicationDocument.type, status: applicationDocument.status })
      .from(applicationDocument)
      .where(
        and(
          eq(applicationDocument.applicationId, app.id),
          isNull(applicationDocument.deletedFromStorageAt),
        ),
      );

    const acceptedDocsCount = activeDocs.filter((d) => d.status === "ACCEPTED").length;
    const hasAcceptedDiploma = activeDocs.some((d) => d.type === "DIPLOMA" && d.status === "ACCEPTED");
    const hasPendingOrRejected = activeDocs.some((d) => d.status !== "ACCEPTED");

    let effectiveExamStatus = app.examStatus as ExamStepStatus;
    if (app.path === "TRACK" && trackEligibility?.eligible) {
      effectiveExamStatus = "PASSED";
    }

    const check = evaluateStepAdvancePreconditions({
      from: app.status as ApplicationStatus,
      to: input.toStatus,
      path: app.path as ApplicationPath,
      documentsStatus: app.documentsStatus as DocumentsStepStatus,
      acceptedDocumentsCount: acceptedDocsCount,
      hasAcceptedDiploma,
      hasPendingOrRejectedActiveDocs: hasPendingOrRejected,
      examStatus: effectiveExamStatus,
      interviewStatus: app.interviewStatus as InterviewStepStatus,
    });

    if (!check.ok) {
      return { ok: false as const, error: check.reason };
    }

    const now = new Date();
    let promotionId = app.promotionId;
    if (input.toStatus === "INTERVIEW" && !promotionId) {
      const [promo] = await tx
        .insert(practitionerPromotions)
        .values({
          userId: app.userId,
          targetDirectoryType: app.target,
          targetCategory: app.specialistCategory || (app.target === "AVS" ? "AVS" : "Spécialiste"),
          professionalPostStatus: "CANDIDATE_UNDER_REVIEW",
          interviewStatus: "NOT_SCHEDULED",
          qualifyingCourseIds: [],
          promotedByAdminId: input.adminUserId,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: practitionerPromotions.id });
      promotionId = promo.id;
    }

    const [updated] = await tx
      .update(practitionerApplication)
      .set({
        status: input.toStatus,
        examStatus: effectiveExamStatus,
        examCheckedAt: effectiveExamStatus === "PASSED" && !app.examCheckedAt ? now : app.examCheckedAt,
        promotionId,
        updatedAt: now,
      })
      .where(eq(practitionerApplication.id, app.id))
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId,
      action: "practitioner_application.step.advance",
      entityType: "practitioner_application",
      entityId: app.id,
      metadata: { from: app.status, to: input.toStatus },
    });

    return { ok: true as const, application: updated };
  });
}

export async function scheduleOrRecordInterview(input: {
  applicationId: string;
  adminUserId: string;
  interviewStatus: InterviewStepStatus;
  scheduledAt?: Date | null;
  videoUrl?: string | null;
  score?: number | null;
  notes?: string | null;
}) {
  let outboxKey: string | null = null;

  const txResult = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.applicationId}))`);

    const [app] = await tx
      .select()
      .from(practitionerApplication)
      .where(eq(practitionerApplication.id, input.applicationId))
      .for("update");

    if (!app) return { ok: false as const, error: "NOT_FOUND" as const };
    const own = await guardNotOwnApplication(tx, {
      adminUserId: input.adminUserId,
      subjectUserId: app.userId,
      entityType: "practitioner_application",
      entityId: app.id,
      applicationId: app.id,
      attemptedAction: "interview.record",
    });
    if (own) return own;
    if (!["EXAM", "INTERVIEW", "DECISION"].includes(app.status)) {
      return { ok: false as const, error: "INVALID_STATE_FOR_INTERVIEW" as const };
    }
    if (app.status === "EXAM" && app.examStatus !== "PASSED") {
      return { ok: false as const, error: "EXAM_NOT_PASSED" as const };
    }

    const now = new Date();
    let promotionId = app.promotionId;
    if (!promotionId) {
      const [promo] = await tx
        .insert(practitionerPromotions)
        .values({
          userId: app.userId,
          targetDirectoryType: app.target,
          targetCategory: app.specialistCategory || (app.target === "AVS" ? "AVS" : "Spécialiste"),
          professionalPostStatus: "CANDIDATE_UNDER_REVIEW",
          interviewStatus: input.interviewStatus,
          interviewScheduledAt: input.scheduledAt ?? null,
          interviewVideoUrl: input.videoUrl?.trim() || null,
          interviewScore: input.score ?? null,
          interviewNotes: input.notes?.trim() || null,
          qualifyingCourseIds: [],
          promotedByAdminId: input.adminUserId,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: practitionerPromotions.id });
      promotionId = promo.id;
    } else {
      await tx
        .update(practitionerPromotions)
        .set({
          interviewStatus: input.interviewStatus,
          ...(input.scheduledAt !== undefined ? { interviewScheduledAt: input.scheduledAt } : {}),
          ...(input.videoUrl !== undefined ? { interviewVideoUrl: input.videoUrl?.trim() || null } : {}),
          ...(input.score !== undefined ? { interviewScore: input.score } : {}),
          ...(input.notes !== undefined ? { interviewNotes: input.notes?.trim() || null } : {}),
          updatedAt: now,
        })
        .where(eq(practitionerPromotions.id, promotionId));
    }

    const nextAppStatus: ApplicationStatus =
      input.interviewStatus === "PASSED"
        ? "DECISION"
        : app.status === "EXAM"
          ? "INTERVIEW"
          : (app.status as ApplicationStatus);

    const [updated] = await tx
      .update(practitionerApplication)
      .set({
        status: nextAppStatus,
        interviewStatus: input.interviewStatus,
        promotionId,
        updatedAt: now,
      })
      .where(eq(practitionerApplication.id, app.id))
      .returning();

    if (input.interviewStatus === "SCHEDULED" && input.scheduledAt) {
      const locale = normalizeLocale(app.locale);
      const ar = locale === "ar";
      await tx.insert(notifications).values({
        userId: app.userId,
        type: "practitioner_interview_scheduled",
        title: ar ? "تم تحديد موعد المقابلة" : "Entretien vidéo planifié",
        body: ar
          ? "تمت برمجة مقابلة الاعتماد الخاصة بكم. تفقدوا تفاصيل الجلسة في فضاء الترشح."
          : "Votre entretien vidéo a été planifié. Consultez l’horaire et le lien dans votre dossier.",
        href: `/${locale}/candidature`,
      });

      outboxKey = `app-interview:${app.id}:${input.scheduledAt.toISOString()}`;
      await tx
        .insert(outboxEvent)
        .values({
          aggregateType: "practitionerApplication",
          aggregateId: app.id,
          eventType: "PRACTITIONER_APPLICATION_EMAIL",
          payload: {
            userId: app.userId,
            applicationId: app.id,
            kind: "INTERVIEW_SCHEDULED",
            locale,
          },
          idempotencyKey: outboxKey,
        })
        .onConflictDoNothing({ target: outboxEvent.idempotencyKey });
    }

    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId,
      action: "practitioner_application.interview.update",
      entityType: "practitioner_application",
      entityId: app.id,
      metadata: {
        promotionId,
        interviewStatus: input.interviewStatus,
        score: input.score ?? null,
      },
    });

    return { ok: true as const, application: updated, promotionId };
  });

  if (txResult.ok && outboxKey) {
    await flushApplicationEmailBestEffort(outboxKey);
  }

  return txResult;
}

/**
 * Atomic, idempotent application approval:
 * - activates AVS or SPECIALIST persona
 * - upserts certified + visible practitioner profile via Agent 13's service
 * - writes practitioner_level history row
 * - creates/updates practitioner_approval with annual renewal date
 * - dispatches in-app + outbox email notification
 * - writes audit log
 */
export async function approveApplication(input: {
  applicationId: string;
  adminUserId: string;
  level: PractitionerLevelNumber;
  reason?: string | null;
  cityFr?: string | null;
  cityAr?: string | null;
  governorateFr?: string | null;
  governorateAr?: string | null;
  specialtyFr?: string | null;
  specialtyAr?: string | null;
}) {
  const cleanReason = input.reason?.trim() || "Validation complète du parcours et de l'entretien";
  let outboxKey: string | null = null;

  const txResult = await db.transaction(async (tx) => {
    const [preApp] = await tx
      .select({ userId: practitionerApplication.userId })
      .from(practitionerApplication)
      .where(eq(practitionerApplication.id, input.applicationId))
      .limit(1);

    if (!preApp) return { ok: false as const, error: "NOT_FOUND" as const };

    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${preApp.userId}))`);

    const [app] = await tx
      .select()
      .from(practitionerApplication)
      .where(eq(practitionerApplication.id, input.applicationId))
      .for("update");

    if (!app) return { ok: false as const, error: "NOT_FOUND" as const };

    const own = await guardNotOwnApplication(tx, {
      adminUserId: input.adminUserId,
      subjectUserId: app.userId,
      entityType: "practitioner_application",
      entityId: app.id,
      applicationId: app.id,
      attemptedAction: "decision.approve",
    });
    if (own) return own;

    // Idempotent re-approval for already APPROVED application
    if (app.status === "APPROVED") {
      const [existingApproval] = await tx
        .select()
        .from(practitionerApproval)
        .where(
          and(
            eq(practitionerApproval.userId, app.userId),
            eq(practitionerApproval.target, app.target),
          ),
        )
        .limit(1);

      return {
        ok: true as const,
        idempotent: true,
        application: app,
        approval: existingApproval ?? null,
      };
    }

    if (
      !canTransitionApplicationStatus(app.status as ApplicationStatus, "APPROVED") ||
      app.interviewStatus !== "PASSED"
    ) {
      return { ok: false as const, error: "INVALID_TRANSITION" as const };
    }

    const [targetUser] = await tx
      .select({ id: user.id, name: user.name, email: user.email, locale: user.locale, phone: user.phone })
      .from(user)
      .where(eq(user.id, app.userId))
      .limit(1);

    if (!targetUser) return { ok: false as const, error: "USER_NOT_FOUND" as const };

    const now = new Date();
    const target = app.target as PractitionerTarget;
    const postStatus = target === "AVS" ? "APPROVED_AVS" : "APPROVED_SPECIALIST";

    // 1. Update application
    const [updatedApp] = await tx
      .update(practitionerApplication)
      .set({
        status: "APPROVED",
        decidedAt: now,
        decidedBy: input.adminUserId,
        decisionReason: cleanReason,
        decidedLevel: input.level,
        updatedAt: now,
      })
      .where(eq(practitionerApplication.id, app.id))
      .returning();

    // 2. Sync practitioner_promotions record
    if (app.promotionId) {
      await tx
        .update(practitionerPromotions)
        .set({
          professionalPostStatus: postStatus,
          promotedByAdminId: input.adminUserId,
          promotedAt: now,
          updatedAt: now,
        })
        .where(eq(practitionerPromotions.id, app.promotionId));
    }

    // 3. Update user professional post status
    await tx
      .update(user)
      .set({ professionalPostStatus: postStatus, updatedAt: now })
      .where(eq(user.id, app.userId));

    // 4. Activate persona membership (preserve existing primary persona if any)
    const [existingPrimary] = await tx
      .select({ id: personaMembership.id })
      .from(personaMembership)
      .where(and(eq(personaMembership.userId, app.userId), eq(personaMembership.isPrimary, true)))
      .limit(1);

    const [membership] = await tx
      .insert(personaMembership)
      .values({
        userId: app.userId,
        persona: target,
        status: "ACTIVE",
        isPrimary: !existingPrimary,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [personaMembership.userId, personaMembership.persona],
        set: { status: "ACTIVE", updatedAt: now },
      })
      .returning({ id: personaMembership.id });

    // 5. Upsert practitioner profile via Agent 13's unified service
    const existingProfileRows = await tx
      .select({ uniqueIdentifier: avsProfiles.uniqueIdentifier })
      .from(avsProfiles)
      .where(and(eq(avsProfiles.userId, app.userId), eq(avsProfiles.directoryType, target)))
      .limit(1);

    const category =
      target === "SPECIALIST" ? app.specialistCategory || "Spécialiste" : "Accompagnant scolaire";

    const profile = await upsertPractitionerProfileForUserTx(tx, {
      userId: app.userId,
      directoryType: target,
      personaMembershipId: membership.id,
      slugBase: targetUser.name || target.toLowerCase(),
      now,
      values: {
        displayName: targetUser.name || "Praticien ANEI",
        category,
        cityFr: input.cityFr?.trim() || app.cityFr || "Tunis",
        cityAr: input.cityAr?.trim() || app.cityAr || "تونس",
        governorateFr: input.governorateFr?.trim() || app.governorateFr || "Tunis",
        governorateAr: input.governorateAr?.trim() || app.governorateAr || "تونس",
        specialtyFr:
          input.specialtyFr?.trim() ||
          app.specialtyFr ||
          (target === "AVS" ? "Accompagnant de Vie Scolaire (AVS)" : category),
        specialtyAr:
          input.specialtyAr?.trim() ||
          app.specialtyAr ||
          (target === "AVS" ? "مرافق حياة مدرسية" : category),
        universityDegree: app.equivalenceDiplomaTitle || null,
        contactPhone: targetUser.phone || null,
        certified: true,
        visible: true,
        uniqueIdentifier:
          existingProfileRows[0]?.uniqueIdentifier || generateAvsUniqueIdentifier(now.getUTCFullYear()),
        verificationStatus: "CERTIFIED_ACTIVE",
        verifiedAt: now,
        verifiedByAdminId: input.adminUserId,
      },
    });

    // 6. Write practitioner_level history row
    await tx.insert(practitionerLevel).values({
      userId: app.userId,
      target,
      applicationId: app.id,
      level: input.level,
      givenBy: input.adminUserId,
      reason: cleanReason,
      validFrom: now,
      createdAt: now,
    });

    // 7. Find latest active B3 expiry date
    const [b3Doc] = await tx
      .select({ expiresAt: applicationDocument.expiresAt })
      .from(applicationDocument)
      .where(
        and(
          eq(applicationDocument.applicationId, app.id),
          eq(applicationDocument.type, "CRIMINAL_RECORD_B3"),
          isNull(applicationDocument.deletedFromStorageAt),
        ),
      )
      .orderBy(desc(applicationDocument.createdAt))
      .limit(1);

    const renewalDueAt = addOneYearUtc(now);
    const [approval] = await tx
      .insert(practitionerApproval)
      .values({
        userId: app.userId,
        target,
        applicationId: app.id,
        practitionerProfileId: profile.id,
        status: "ACTIVE",
        approvedAt: now,
        approvedBy: input.adminUserId,
        renewalDueAt,
        b3ExpiresAt: b3Doc?.expiresAt ?? null,
        suspendedAt: null,
        suspendedBy: null,
        suspensionReason: null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [practitionerApproval.userId, practitionerApproval.target],
        set: {
          applicationId: app.id,
          practitionerProfileId: profile.id,
          status: "ACTIVE",
          approvedAt: now,
          approvedBy: input.adminUserId,
          renewalDueAt,
          b3ExpiresAt: b3Doc?.expiresAt ?? null,
          suspendedAt: null,
          suspendedBy: null,
          suspensionReason: null,
          updatedAt: now,
        },
      })
      .returning();

    // 8. Notify user in-app + outbox email
    const locale = normalizeLocale(app.locale || targetUser.locale);
    const ar = locale === "ar";
    const levelLabel = getPractitionerLevelLabel(input.level, locale) ?? "";

    await tx.insert(notifications).values({
      userId: app.userId,
      type: "practitioner_application_approved",
      title: ar ? "تهانينا! تم قبول اعتمادكم" : "Agrément ANEI approuvé",
      body: ar
        ? `تم تفعيل ملفكم المهني (${levelLabel}) وإدراجه في الدليل الرسمي.`
        : `Votre profil professionnel (${levelLabel}) est désormais actif et visible dans l’annuaire.`,
      href: `/${locale}/candidature`,
    });

    outboxKey = `app-approved:${app.id}`;
    await tx
      .insert(outboxEvent)
      .values({
        aggregateType: "practitionerApplication",
        aggregateId: app.id,
        eventType: "PRACTITIONER_APPLICATION_EMAIL",
        payload: {
          userId: app.userId,
          applicationId: app.id,
          approvalId: approval.id,
          kind: "APPROVED",
          locale,
        },
        idempotencyKey: outboxKey,
      })
      .onConflictDoNothing({ target: outboxEvent.idempotencyKey });

    // 9. Audit log
    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId,
      action: "practitioner_application.approve",
      entityType: "practitioner_application",
      entityId: app.id,
      metadata: {
        target,
        level: input.level,
        profileId: profile.id,
        approvalId: approval.id,
        renewalDueAt: renewalDueAt.toISOString(),
        reason: cleanReason,
      },
    });

    return {
      ok: true as const,
      idempotent: false,
      application: updatedApp,
      approval,
      profile,
    };
  });

  if (txResult.ok && !txResult.idempotent) {
    safeRevalidateDirectoryPaths();
    if (outboxKey) {
      await flushApplicationEmailBestEffort(outboxKey);
    }
  }

  return txResult;
}

export async function rejectApplication(input: {
  applicationId: string;
  adminUserId: string;
  reason: string;
}) {
  const cleanReason = input.reason.trim();
  let outboxKey: string | null = null;

  const txResult = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.applicationId}))`);

    const [app] = await tx
      .select()
      .from(practitionerApplication)
      .where(eq(practitionerApplication.id, input.applicationId))
      .for("update");

    if (!app) return { ok: false as const, error: "NOT_FOUND" as const };
    const own = await guardNotOwnApplication(tx, {
      adminUserId: input.adminUserId,
      subjectUserId: app.userId,
      entityType: "practitioner_application",
      entityId: app.id,
      applicationId: app.id,
      attemptedAction: "decision.reject",
    });
    if (own) return own;

    if (cleanReason.length < 3) {
      return { ok: false as const, error: "REJECTION_REASON_REQUIRED" as const };
    }
    if (!canTransitionApplicationStatus(app.status as ApplicationStatus, "REJECTED")) {
      return { ok: false as const, error: "INVALID_TRANSITION" as const };
    }

    const now = new Date();
    const reapplyAt = computeReapplyEligibleAt(now);
    const purgeAfter = addDaysUtc(now, getDocumentRetentionDaysAfterClose());

    const [updated] = await tx
      .update(practitionerApplication)
      .set({
        status: "REJECTED",
        decidedAt: now,
        decidedBy: input.adminUserId,
        decisionReason: cleanReason,
        reapplyEligibleAt: reapplyAt,
        documentsPurgeAfter: purgeAfter,
        updatedAt: now,
      })
      .where(eq(practitionerApplication.id, app.id))
      .returning();

    const locale = normalizeLocale(app.locale);
    const ar = locale === "ar";
    await tx.insert(notifications).values({
      userId: app.userId,
      type: "practitioner_application_rejected",
      title: ar ? "نتيجة ملف الترشح" : "Décision sur votre candidature",
      body: ar
        ? `لم يتم قبول الطلب حالياً. السبب: ${cleanReason}`
        : `Votre candidature n’a pas été retenue. Motif : ${cleanReason}`,
      href: `/${locale}/candidature`,
    });

    outboxKey = `app-rejected:${app.id}`;
    await tx
      .insert(outboxEvent)
      .values({
        aggregateType: "practitionerApplication",
        aggregateId: app.id,
        eventType: "PRACTITIONER_APPLICATION_EMAIL",
        payload: {
          userId: app.userId,
          applicationId: app.id,
          kind: "REJECTED",
          locale,
        },
        idempotencyKey: outboxKey,
      })
      .onConflictDoNothing({ target: outboxEvent.idempotencyKey });

    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId,
      action: "practitioner_application.reject",
      entityType: "practitioner_application",
      entityId: app.id,
      metadata: {
        target: app.target,
        reason: cleanReason,
        reapplyEligibleAt: reapplyAt.toISOString(),
        documentsPurgeAfter: purgeAfter.toISOString(),
      },
    });

    return { ok: true as const, application: updated };
  });

  if (txResult.ok && outboxKey) {
    await flushApplicationEmailBestEffort(outboxKey);
  }

  return txResult;
}

export async function updatePractitionerLevelAdmin(input: {
  approvalId: string;
  adminUserId: string;
  level: PractitionerLevelNumber;
  reason: string;
}) {
  const cleanReason = input.reason.trim();

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.approvalId}))`);

    const [approval] = await tx
      .select()
      .from(practitionerApproval)
      .where(eq(practitionerApproval.id, input.approvalId))
      .for("update");

    if (!approval) return { ok: false as const, error: "NOT_FOUND" as const };
    const own = await guardNotOwnApplication(tx, {
      adminUserId: input.adminUserId,
      subjectUserId: approval.userId,
      entityType: "practitioner_approval",
      entityId: approval.id,
      applicationId: approval.applicationId,
      attemptedAction: "approval.set_level",
    });
    if (own) return own;

    if (cleanReason.length < 3) {
      return { ok: false as const, error: "REASON_REQUIRED" as const };
    }

    const now = new Date();
    const [levelRow] = await tx
      .insert(practitionerLevel)
      .values({
        userId: approval.userId,
        target: approval.target,
        applicationId: approval.applicationId,
        level: input.level,
        givenBy: input.adminUserId,
        reason: cleanReason,
        validFrom: now,
        createdAt: now,
      })
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId,
      action: "practitioner_level.update",
      entityType: "practitioner_approval",
      entityId: approval.id,
      metadata: { userId: approval.userId, target: approval.target, level: input.level, reason: cleanReason },
    });

    return { ok: true as const, level: levelRow };
  });
}

/**
 * Suspends a practitioner approval:
 * - hides practitioner profile (`visible = false`, `verificationStatus = 'SUSPENDED'`) via Agent 13's service
 * - suspends persona membership (blocking new bookings)
 * - lists existing active/upcoming bookings WITHOUT cancelling them automatically
 */
export async function suspendPractitionerApproval(input: {
  approvalId: string;
  adminUserId: string;
  reason: string;
}) {
  const cleanReason = input.reason.trim();
  let outboxKey: string | null = null;

  const txResult = await db.transaction(async (tx) => {
    const [approval] = await tx
      .select()
      .from(practitionerApproval)
      .where(eq(practitionerApproval.id, input.approvalId))
      .for("update");

    if (!approval) return { ok: false as const, error: "NOT_FOUND" as const };

    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${approval.userId}))`);

    const own = await guardNotOwnApplication(tx, {
      adminUserId: input.adminUserId,
      subjectUserId: approval.userId,
      entityType: "practitioner_approval",
      entityId: approval.id,
      applicationId: approval.applicationId,
      attemptedAction: "approval.suspend",
    });
    if (own) return own;

    if (cleanReason.length < 3) {
      return { ok: false as const, error: "REASON_REQUIRED" as const };
    }

    const now = new Date();
    const [updatedApproval] = await tx
      .update(practitionerApproval)
      .set({
        status: "SUSPENDED",
        suspendedAt: now,
        suspendedBy: input.adminUserId,
        suspensionReason: cleanReason,
        updatedAt: now,
      })
      .where(eq(practitionerApproval.id, approval.id))
      .returning();

    const target = approval.target as PractitionerTarget;
    await tx
      .update(personaMembership)
      .set({ status: "SUSPENDED", updatedAt: now })
      .where(and(eq(personaMembership.userId, approval.userId), eq(personaMembership.persona, target)));

    const profile = await upsertPractitionerProfileForUserTx(tx, {
      userId: approval.userId,
      directoryType: target,
      now,
      values: {
        visible: false,
        verificationStatus: "SUSPENDED",
      },
    });

    const existingBookings = await tx
      .select({
        id: avsBookingRequests.id,
        parentName: avsBookingRequests.parentName,
        parentEmail: avsBookingRequests.parentEmail,
        childName: avsBookingRequests.childName,
        requestedDate: avsBookingRequests.requestedDate,
        requestedTimeSlot: avsBookingRequests.requestedTimeSlot,
        status: avsBookingRequests.status,
      })
      .from(avsBookingRequests)
      .where(
        and(
          eq(avsBookingRequests.avsProfileId, profile.id),
          inArray(avsBookingRequests.status, ["AWAITING_PRACTITIONER_CONFIRMATION", "PENDING", "CONFIRMED"]),
        ),
      );

    const [usr] = await tx
      .select({ locale: user.locale })
      .from(user)
      .where(eq(user.id, approval.userId))
      .limit(1);

    const locale = normalizeLocale(usr?.locale);
    const ar = locale === "ar";
    await tx.insert(notifications).values({
      userId: approval.userId,
      type: "practitioner_approval_suspended",
      title: ar ? "تعليق الاعتماد المهني" : "Agrément suspendu",
      body: ar
        ? `تم تعليق ملفكم المهني وإخفاؤه من الدليل. السبب: ${cleanReason}`
        : `Votre agrément a été suspendu et masqué de l’annuaire. Motif : ${cleanReason}`,
      href: `/${locale}/candidature`,
    });

    outboxKey = `app-suspended:${approval.id}:${now.getTime()}`;
    await tx
      .insert(outboxEvent)
      .values({
        aggregateType: "practitionerApproval",
        aggregateId: approval.id,
        eventType: "PRACTITIONER_APPLICATION_EMAIL",
        payload: {
          userId: approval.userId,
          approvalId: approval.id,
          kind: "SUSPENDED",
          locale,
        },
        idempotencyKey: outboxKey,
      })
      .onConflictDoNothing({ target: outboxEvent.idempotencyKey });

    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId,
      action: "practitioner_approval.suspend",
      entityType: "practitioner_approval",
      entityId: approval.id,
      metadata: {
        userId: approval.userId,
        target,
        reason: cleanReason,
        activeBookingsCount: existingBookings.length,
      },
    });

    return {
      ok: true as const,
      approval: updatedApproval,
      existingBookings,
    };
  });

  if (txResult.ok) {
    safeRevalidateDirectoryPaths();
    if (outboxKey) {
      await flushApplicationEmailBestEffort(outboxKey);
    }
  }

  return txResult;
}

export async function renewPractitionerApproval(input: {
  approvalId: string;
  adminUserId: string;
  b3ExpiresAt?: Date | null;
}) {
  const result = await db.transaction(async (tx) => {
    const [approval] = await tx
      .select()
      .from(practitionerApproval)
      .where(eq(practitionerApproval.id, input.approvalId))
      .for("update");

    if (!approval) return { ok: false as const, error: "NOT_FOUND" as const };

    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${approval.userId}))`);

    const own = await guardNotOwnApplication(tx, {
      adminUserId: input.adminUserId,
      subjectUserId: approval.userId,
      entityType: "practitioner_approval",
      entityId: approval.id,
      applicationId: approval.applicationId,
      attemptedAction: "approval.renew",
    });
    if (own) return own;

    const now = new Date();
    const nextRenewalDue = addOneYearUtc(now);
    const nextB3Expiry = input.b3ExpiresAt ?? addOneYearUtc(now);

    const [updated] = await tx
      .update(practitionerApproval)
      .set({
        status: "ACTIVE",
        lastRenewedAt: now,
        renewalDueAt: nextRenewalDue,
        b3ExpiresAt: nextB3Expiry,
        suspendedAt: null,
        suspendedBy: null,
        suspensionReason: null,
        updatedAt: now,
      })
      .where(eq(practitionerApproval.id, approval.id))
      .returning();

    const target = approval.target as PractitionerTarget;
    await tx
      .update(personaMembership)
      .set({ status: "ACTIVE", updatedAt: now })
      .where(and(eq(personaMembership.userId, approval.userId), eq(personaMembership.persona, target)));

    await upsertPractitionerProfileForUserTx(tx, {
      userId: approval.userId,
      directoryType: target,
      now,
      values: {
        certified: true,
        visible: true,
        verificationStatus: "CERTIFIED_ACTIVE",
      },
    });

    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId,
      action: "practitioner_approval.renew",
      entityType: "practitioner_approval",
      entityId: approval.id,
      metadata: {
        userId: approval.userId,
        target,
        renewalDueAt: nextRenewalDue.toISOString(),
        b3ExpiresAt: nextB3Expiry.toISOString(),
      },
    });

    return { ok: true as const, approval: updated };
  });

  if (result.ok) {
    safeRevalidateDirectoryPaths();
  }

  return result;
}

/**
 * Daily cron job:
 * 1. Flags approvals due in 30 days & expired ones (`RENEWAL_DUE`), flags expired B3 -> `RENEWAL_DUE`.
 *    Never suspends automatically.
 * 2. Sends 30/7/0 day and B3_EXPIRED reminders at most once per step per due cycle.
 * 3. Deletes B3 objects once expired, and deletes withdrawn/rejected documents after retention period.
 */
export async function runPractitionerRenewalAndRetentionJob(nowInput?: Date) {
  const now = nowInput ?? new Date();
  let flaggedDueSoon = 0;
  let movedToRenewalDue = 0;
  let remindersEnqueued = 0;
  let expiredB3Deleted = 0;
  let closedAppDocsDeleted = 0;

  const activeOrDueApprovals = await db
    .select({
      approval: practitionerApproval,
      locale: user.locale,
    })
    .from(practitionerApproval)
    .innerJoin(user, eq(user.id, practitionerApproval.userId))
    .where(inArray(practitionerApproval.status, ["ACTIVE", "RENEWAL_DUE"]));

  for (const { approval, locale: userLocale } of activeOrDueApprovals) {
    const existingReminders = await db
      .select({ step: practitionerRenewalReminder.step })
      .from(practitionerRenewalReminder)
      .where(
        and(
          eq(practitionerRenewalReminder.approvalId, approval.id),
          eq(practitionerRenewalReminder.dueAt, approval.renewalDueAt),
        ),
      );

    const sentSteps = new Set(existingReminders.map((r) => r.step as RenewalReminderStep));
    const evaluation = evaluateRenewalCycle({
      now,
      renewalDueAt: approval.renewalDueAt,
      b3ExpiresAt: approval.b3ExpiresAt,
      currentStatus: approval.status as PractitionerApprovalStatus,
      sentSteps,
    });

    if (evaluation.isDueWithin30Days) flaggedDueSoon += 1;

    if (evaluation.nextStatus !== approval.status) {
      await db
        .update(practitionerApproval)
        .set({ status: evaluation.nextStatus, updatedAt: now })
        .where(eq(practitionerApproval.id, approval.id));
      if (evaluation.nextStatus === "RENEWAL_DUE") {
        movedToRenewalDue += 1;
      }
    }

    const locale = normalizeLocale(userLocale);
    const ar = locale === "ar";

    for (const step of evaluation.stepsToSend) {
      const [inserted] = await db
        .insert(practitionerRenewalReminder)
        .values({
          approvalId: approval.id,
          userId: approval.userId,
          dueAt: approval.renewalDueAt,
          step,
          sentAt: now,
        })
        .onConflictDoNothing({
          target: [
            practitionerRenewalReminder.approvalId,
            practitionerRenewalReminder.dueAt,
            practitionerRenewalReminder.step,
          ],
        })
        .returning({ id: practitionerRenewalReminder.id });

      if (!inserted) continue;

      const mailKind = mailKindForReminderStep(step);
      await db.insert(notifications).values({
        userId: approval.userId,
        type: `practitioner_renewal_${step.toLowerCase()}`,
        title:
          step === "B3_EXPIRED"
            ? ar
              ? "انتهاء صلاحية بطاقة عدد 3"
              : "Bulletin n°3 expiré"
            : ar
              ? "تذكير بتجديد الاعتماد"
              : "Rappel de renouvellement d’agrément",
        body:
          step === "B3_EXPIRED"
            ? ar
              ? "انتهت صلاحية بطاقة عدد 3. يرجى تحيينها لتجديد اعتمادكم."
              : "Votre Bulletin n°3 a expiré. Merci de le renouveler."
            : ar
              ? "موعد تجديد اعتمادكم السنوي يقترب أو حان وقته."
              : "Votre agrément annuel arrive à échéance.",
        href: `/${locale}/candidature`,
      });

      await db
        .insert(outboxEvent)
        .values({
          aggregateType: "practitionerApproval",
          aggregateId: approval.id,
          eventType: "PRACTITIONER_APPLICATION_EMAIL",
          payload: {
            userId: approval.userId,
            approvalId: approval.id,
            kind: mailKind,
            locale,
          },
          idempotencyKey: `renewal-reminder:${approval.id}:${approval.renewalDueAt.toISOString()}:${step}`,
        })
        .onConflictDoNothing({ target: outboxEvent.idempotencyKey });

      remindersEnqueued += 1;
    }
  }

  // Purge expired B3 documents from storage (B3 kept only until it expires)
  const expiredB3Docs = await db
    .select({ id: applicationDocument.id, objectKey: applicationDocument.objectKey })
    .from(applicationDocument)
    .where(
      and(
        eq(applicationDocument.type, "CRIMINAL_RECORD_B3"),
        isNull(applicationDocument.deletedFromStorageAt),
        lte(applicationDocument.expiresAt, now),
      ),
    );

  for (const doc of expiredB3Docs) {
    await deleteApplicationDocumentBytes(doc.objectKey).catch(() => undefined);
    await db
      .update(applicationDocument)
      .set({ deletedFromStorageAt: now, updatedAt: now })
      .where(eq(applicationDocument.id, doc.id));
    expiredB3Deleted += 1;
  }

  // Purge documents of withdrawn or rejected applications past retention window (default 90 days)
  const purgeApps = await db
    .select({ id: practitionerApplication.id })
    .from(practitionerApplication)
    .where(
      and(
        inArray(practitionerApplication.status, ["WITHDRAWN", "REJECTED"]),
        isNull(practitionerApplication.documentsPurgedAt),
        lte(practitionerApplication.documentsPurgeAfter, now),
      ),
    );

  for (const app of purgeApps) {
    const appDocs = await db
      .select({ id: applicationDocument.id, objectKey: applicationDocument.objectKey })
      .from(applicationDocument)
      .where(
        and(
          eq(applicationDocument.applicationId, app.id),
          isNull(applicationDocument.deletedFromStorageAt),
        ),
      );

    for (const doc of appDocs) {
      await deleteApplicationDocumentBytes(doc.objectKey).catch(() => undefined);
      await db
        .update(applicationDocument)
        .set({ deletedFromStorageAt: now, updatedAt: now })
        .where(eq(applicationDocument.id, doc.id));
      closedAppDocsDeleted += 1;
    }

    await db
      .update(practitionerApplication)
      .set({ documentsPurgedAt: now, updatedAt: now })
      .where(eq(practitionerApplication.id, app.id));
  }

  return {
    checkedApprovals: activeOrDueApprovals.length,
    flaggedDueSoon,
    movedToRenewalDue,
    remindersEnqueued,
    expiredB3Deleted,
    closedAppDocsDeleted,
  };
}
