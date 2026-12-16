import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { AdminFooter } from "@/modules/admin/components/AdminFooter";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { getAdminVerificationBoardData } from "@/server/practitioner-applications/service";
import {
  AdminVerificationBoard,
  type AdminBoardData,
} from "@/components/admin/AdminVerificationBoard";
import type {
  ApplicationPath,
  ApplicationStatus,
  PractitionerLevelNumber,
  PractitionerTarget,
} from "@/server/practitioner-applications/constants";

export const dynamic = "force-dynamic";

export default async function AdminVerificationPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const session = await requireAdminPermission(locale, "verification.manage");
  const board = await getAdminVerificationBoardData();
  const ar = locale === "ar";
  const en = locale === "en";

  const serialized: AdminBoardData = {
    applications: board.applications.map((app) => ({
      id: app.id,
      userId: app.userId,
      target: app.target as PractitionerTarget,
      specialistCategory: app.specialistCategory,
      path: app.path as ApplicationPath,
      status: app.status as ApplicationStatus,
      documentsStatus: app.documentsStatus,
      examStatus: app.examStatus,
      interviewStatus: app.interviewStatus,
      equivalenceAssessmentId: app.equivalenceAssessmentId,
      examScorePercent: app.examScorePercent,
      submittedAt: app.submittedAt ? app.submittedAt.toISOString() : null,
      decidedAt: app.decidedAt ? app.decidedAt.toISOString() : null,
      decidedLevel: app.decidedLevel,
      decisionReason: app.decisionReason,
      updatedAt: app.updatedAt.toISOString(),
      applicantName: app.applicantName,
      applicantEmail: app.applicantEmail,
      applicantPhone: app.applicantPhone,
      waitingDays: app.waitingDays,
      documentCounts: app.documentCounts,
      interview: app.interview
        ? {
            id: app.interview.id,
            status: app.interview.status,
            score: app.interview.score,
            scheduledAt: app.interview.scheduledAt ? app.interview.scheduledAt.toISOString() : null,
            videoUrl: app.interview.videoUrl,
            notes: app.interview.notes,
          }
        : null,
    })),
    approvals: board.approvals.map((ap) => ({
      id: ap.id,
      userId: ap.userId,
      target: ap.target as PractitionerTarget,
      status: ap.status as "ACTIVE" | "RENEWAL_DUE" | "SUSPENDED",
      approvedAt: ap.approvedAt.toISOString(),
      renewalDueAt: ap.renewalDueAt.toISOString(),
      b3ExpiresAt: ap.b3ExpiresAt ? ap.b3ExpiresAt.toISOString() : null,
      suspensionReason: ap.suspensionReason,
      userName: ap.userName,
      userEmail: ap.userEmail,
      profileSlug: ap.profileSlug,
      profileVisible: ap.profileVisible,
      profileVerificationStatus: ap.profileVerificationStatus,
      level: ap.level as PractitionerLevelNumber | null,
      levelLabelFr: ap.levelLabelFr,
      levelLabelAr: ap.levelLabelAr,
      daysUntilRenewal: ap.daysUntilRenewal,
      isDueWithin30Days: ap.isDueWithin30Days,
      isB3Expired: ap.isB3Expired,
    })),
    assessments: board.assessments,
  };

  return (
    <div className="space-y-6">
      <AdminPageHeader
        locale={locale}
        eyebrow={ar ? "لجنة التحقق والاعتماد" : en ? "Accreditation Commission" : "Commission de vérification"}
        title={
          ar
            ? "مسار التحقق من الترشحات والممارسين"
            : en
              ? "Practitioner Verification Pipeline"
              : "Pipeline de vérification & agréments"
        }
        description={
          ar
            ? "مراجعة الوثائق السرية، وتعيين اختبارات المعادلة، وتوثيق المقابلات، وإسناد المستويات، ومتابعة التجديد السنوي لبطاقة عدد 3."
            : en
              ? "Review private documents, assign equivalence exams, record interviews, grant levels, and track annual B3 renewals."
              : "Examen des pièces justificatives, assignation des examens d’équivalence, entretiens, attribution des niveaux et suivi des renouvellements."
        }
      />

      <AdminVerificationBoard
        locale={locale}
        initialData={serialized}
        currentAdminUserId={session.user.id}
      />

      <AdminFooter locale={locale} />
    </div>
  );
}
