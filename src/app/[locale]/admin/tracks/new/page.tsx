import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { AdminFooter } from "@/modules/admin/components/AdminFooter";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminTrackBuilder } from "@/components/admin/AdminTrackBuilder";
import { requireAdminPermission } from "@/server/auth/session";
import { listTrackBuilderOptions } from "@/server/tracks/service";

export const dynamic = "force-dynamic";

export default async function AdminNewTrackPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireAdminPermission(locale, "tracks.manage");
  const options = await listTrackBuilderOptions();
  const ar = locale === "ar";

  return (
    <div className="space-y-6">
      <AdminPageHeader
        locale={locale}
        eyebrow={ar ? "المسارات المهنية" : "Parcours métiers"}
        title={ar ? "إنشاء مسار مهني جديد" : "Nouveau parcours métier"}
        description={
          ar
            ? "حدّد البيانات الأساسية باللغتين ثم أضف الدورات والامتحان النهائي."
            : "Définissez les informations bilingues puis configurez les formations et l’examen final."
        }
      />

      <AdminTrackBuilder
        locale={locale}
        mode="create"
        courses={options.courses}
        assessments={options.assessments}
      />

      <AdminFooter locale={locale} />
    </div>
  );
}
