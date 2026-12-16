import { notFound } from "next/navigation";
import { z } from "zod";
import { isLocale } from "@/lib/i18n";
import { AdminFooter } from "@/modules/admin/components/AdminFooter";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminTrackBuilder } from "@/components/admin/AdminTrackBuilder";
import { requireAdminPermission } from "@/server/auth/session";
import { getAdminTrackDetail, listTrackBuilderOptions } from "@/server/tracks/service";

export const dynamic = "force-dynamic";

export default async function AdminEditTrackPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  if (!isLocale(locale) || !z.string().uuid().safeParse(id).success) notFound();
  await requireAdminPermission(locale, "tracks.manage");

  const [detail, options] = await Promise.all([
    getAdminTrackDetail(id),
    listTrackBuilderOptions(),
  ]);
  if (!detail) notFound();

  const ar = locale === "ar";

  return (
    <div className="space-y-6">
      <AdminPageHeader
        locale={locale}
        eyebrow={ar ? "إعداد المسار المهني" : "Éditeur de parcours"}
        title={ar ? detail.track.titleAr : detail.track.titleFr}
        description={
          ar
            ? "إدارة الدورات الإجبارية والاختيارية، ساعات التدريب، الامتحان النهائي وحالة النشر."
            : "Gérez les formations obligatoires et optionnelles, les heures pratiques, l’examen final et la publication."
        }
      />

      <AdminTrackBuilder
        locale={locale}
        mode="edit"
        initial={{
          id: detail.track.id,
          slug: detail.track.slug,
          field: detail.track.field === "SPECIALIST" ? "SPECIALIST" : "AVS",
          specialistCategory: detail.track.specialistCategory,
          titleFr: detail.track.titleFr,
          titleAr: detail.track.titleAr,
          summaryFr: detail.track.summaryFr,
          summaryAr: detail.track.summaryAr,
          optionalCoursesRequiredCount: detail.track.optionalCoursesRequiredCount,
          practicalHoursRequired: detail.track.practicalHoursRequired,
          status: detail.track.status as "DRAFT" | "PUBLISHED" | "ARCHIVED",
          items: detail.items.map((item) => ({
            courseId: item.courseId,
            courseTitleFr: item.courseTitleFr,
            courseTitleAr: item.courseTitleAr,
            kind: item.kind,
            minScore: item.minScore,
          })),
          exam: detail.exam
            ? {
                assessmentId: detail.exam.assessmentId,
                minScore: detail.exam.minScore,
                maxAttempts: detail.exam.maxAttempts,
                cooldownHours: detail.exam.cooldownHours,
              }
            : null,
          enrollmentCounts: detail.enrollmentCounts,
          practicalHoursLogs: detail.practicalHoursLogs.map((log) => ({
            ...log,
            confirmedAt: log.confirmedAt ? log.confirmedAt.toISOString() : null,
            createdAt: log.createdAt.toISOString(),
          })),
        }}
        courses={options.courses}
        assessments={options.assessments}
      />

      <AdminFooter locale={locale} />
    </div>
  );
}
