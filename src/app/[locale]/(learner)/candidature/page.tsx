import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireUser } from "@/server/auth/session";
import { isPreviewSession } from "@/server/auth/api-session";
import { getLearnerApplicationWorkspace } from "@/server/practitioner-applications/service";
import {
  LearnerApplicationPortal,
  type LearnerWorkspacePayload,
} from "@/components/practitioner-applications/LearnerApplicationPortal";
import type {
  ApplicationDocumentType,
  ApplicationPath,
  ApplicationStatus,
  PractitionerTarget,
} from "@/server/practitioner-applications/constants";

export const dynamic = "force-dynamic";

export default async function CandidaturePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const session = await requireUser(locale);
  const preview = isPreviewSession(session);
  const workspace = await getLearnerApplicationWorkspace(session.user.id);

  const serialized: LearnerWorkspacePayload = {
    applications: workspace.applications.map((app) => ({
      id: app.id,
      target: app.target as PractitionerTarget,
      specialistCategory: app.specialistCategory,
      path: app.path as ApplicationPath,
      trackId: app.trackId,
      status: app.status as ApplicationStatus,
      documentsStatus: app.documentsStatus,
      examStatus: app.examStatus,
      interviewStatus: app.interviewStatus,
      equivalenceAssessmentId: app.equivalenceAssessmentId,
      examScorePercent: app.examScorePercent,
      cityFr: app.cityFr,
      cityAr: app.cityAr,
      governorateFr: app.governorateFr,
      governorateAr: app.governorateAr,
      specialtyFr: app.specialtyFr,
      specialtyAr: app.specialtyAr,
      motivation: app.motivation,
      equivalenceDiplomaTitle: app.equivalenceDiplomaTitle,
      equivalenceInstitution: app.equivalenceInstitution,
      locale: app.locale,
      submittedAt: app.submittedAt ? app.submittedAt.toISOString() : null,
      decidedAt: app.decidedAt ? app.decidedAt.toISOString() : null,
      decisionReason: app.decisionReason,
      decidedLevel: app.decidedLevel,
      reapplyEligibleAt: app.reapplyEligibleAt ? app.reapplyEligibleAt.toISOString() : null,
      withdrawnAt: app.withdrawnAt ? app.withdrawnAt.toISOString() : null,
      createdAt: app.createdAt.toISOString(),
      updatedAt: app.updatedAt.toISOString(),
      documents: app.documents.map((d) => ({
        id: d.id,
        type: d.type as ApplicationDocumentType,
        originalName: d.originalName,
        mime: d.mime,
        size: d.size,
        status: d.status,
        reason: d.reason,
        issuedAt: d.issuedAt ? d.issuedAt.toISOString() : null,
        expiresAt: d.expiresAt ? d.expiresAt.toISOString() : null,
        createdAt: d.createdAt.toISOString(),
      })),
      interview: app.interview
        ? {
            id: app.interview.id,
            interviewStatus: app.interview.interviewStatus,
            interviewScheduledAt: app.interview.interviewScheduledAt
              ? app.interview.interviewScheduledAt.toISOString()
              : null,
            interviewVideoUrl: app.interview.interviewVideoUrl,
            interviewScore: app.interview.interviewScore,
          }
        : null,
      assignedAssessment: app.assignedAssessment,
    })),
    eligibility: workspace.eligibility,
    approvals: workspace.approvals.map((ap) => ({
      id: ap.id,
      target: ap.target as PractitionerTarget,
      status: ap.status as "ACTIVE" | "RENEWAL_DUE" | "SUSPENDED",
      approvedAt: ap.approvedAt.toISOString(),
      renewalDueAt: ap.renewalDueAt.toISOString(),
      b3ExpiresAt: ap.b3ExpiresAt ? ap.b3ExpiresAt.toISOString() : null,
      suspensionReason: ap.suspensionReason,
      level: ap.level,
      levelLabelFr: ap.levelLabelFr,
      levelLabelAr: ap.levelLabelAr,
    })),
  };

  return (
    <LearnerApplicationPortal
      locale={locale}
      initialData={serialized}
      isPreviewReadOnly={preview}
    />
  );
}
