import Link from "next/link";
import { notFound } from "next/navigation";
import { Plus } from "lucide-react";
import { formatDate, isLocale } from "@/lib/i18n";
import { AdminFooter } from "@/modules/admin/components/AdminFooter";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminSectionCard } from "@/modules/admin/components/AdminSectionCard";
import { requireAdminPermission } from "@/server/auth/session";
import { listAdminTracks } from "@/server/tracks/service";

export const dynamic = "force-dynamic";

export default async function AdminTracksPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireAdminPermission(locale, "tracks.manage");
  const rows = await listAdminTracks();
  const ar = locale === "ar";

  const publishedCount = rows.filter((r) => r.status === "PUBLISHED").length;
  const totalEnrollments = rows.reduce((sum, r) => sum + r.totalEnrollments, 0);
  const completedEnrollments = rows.reduce((sum, r) => sum + r.completedEnrollments, 0);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        locale={locale}
        eyebrow={ar ? "التعلّم والمحتوى" : "Apprentissage & Contenu"}
        title={ar ? "المسارات المهنية" : "Parcours métiers"}
        description={
          ar
            ? "إنشاء وإدارة مسارات التأهيل المهني (AVS والمختصون)، الدورات الإجبارية والاختيارية، الساعات العملية والامتحان النهائي."
            : "Construisez et publiez les parcours certifiants (AVS et spécialistes), leurs cours, heures pratiques et examen final."
        }
        actions={
          <Link
            href={`/${locale}/admin/tracks/new`}
            className="min-h-[44px] px-4 rounded-md bg-[#2559D6] hover:bg-[#1745B8] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors shadow-2xs"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{ar ? "إنشاء مسار جديد" : "Créer un parcours"}</span>
          </Link>
        }
      />

      <section className="admin-kpi-grid" aria-label={ar ? "إحصائيات المسارات" : "Statistiques des parcours"}>
        <article>
          <span>{ar ? "إجمالي المسارات" : "Parcours créés"}</span>
          <strong dir="ltr">{rows.length}</strong>
          <small>{ar ? `${publishedCount} منشورة` : `${publishedCount} publié(s)`}</small>
        </article>
        <article>
          <span>{ar ? "المتعلمون المسجلون" : "Inscriptions actives"}</span>
          <strong dir="ltr">{totalEnrollments}</strong>
          <small>{ar ? "نشط + مكتمل" : "actifs et terminés"}</small>
        </article>
        <article>
          <span>{ar ? "المسارات المكتملة" : "Parcours validés"}</span>
          <strong dir="ltr">{completedEnrollments}</strong>
          <small>{ar ? "مؤهلون للتقديم" : "éligibles à la candidature"}</small>
        </article>
      </section>

      <AdminSectionCard
        title={ar ? "قائمة المسارات" : "Répertoire des parcours"}
        headerActions={
          <span className="text-[12px] font-semibold text-slate-500" dir="ltr">
            {rows.length}
          </span>
        }
        bodyClassName="!p-0"
      >
        <div className="admin-table-surface !border-0 !rounded-none !shadow-none">
          <div className="admin-table-scroll">
            <table className="admin-data-table">
              <thead>
                <tr>
                  <th>{ar ? "المسار" : "Parcours"}</th>
                  <th>{ar ? "المجال" : "Domaine"}</th>
                  <th>{ar ? "الحالة" : "Statut"}</th>
                  <th>{ar ? "الدورات" : "Cours"}</th>
                  <th>{ar ? "ساعات عملية" : "Heures"}</th>
                  <th>{ar ? "الامتحان" : "Examen"}</th>
                  <th>{ar ? "المسجلون" : "Inscrits"}</th>
                  <th>{ar ? "التحديث" : "Mise à jour"}</th>
                  <th>
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td data-label={ar ? "المسار" : "Parcours"}>
                      <strong className="text-slate-900 block">
                        {ar ? row.titleAr : row.titleFr}
                      </strong>
                      <small className="admin-cell-subtitle text-slate-400" dir="ltr">
                        /{row.slug}
                      </small>
                    </td>
                    <td data-label={ar ? "المجال" : "Domaine"}>
                      <span className="text-xs font-semibold text-slate-700">
                        {row.field}
                        {row.specialistCategory ? ` · ${row.specialistCategory}` : ""}
                      </span>
                    </td>
                    <td data-label={ar ? "الحالة" : "Statut"}>
                      <span
                        className={`admin-status ${
                          row.status === "PUBLISHED"
                            ? "is-success"
                            : row.status === "ARCHIVED"
                              ? "is-warning"
                              : "is-neutral"
                        }`}
                      >
                        {row.status === "PUBLISHED"
                          ? ar
                            ? "منشور"
                            : "Publié"
                          : row.status === "ARCHIVED"
                            ? ar
                              ? "مؤرشف"
                              : "Archivé"
                            : ar
                              ? "مسودة"
                              : "Brouillon"}
                      </span>
                    </td>
                    <td data-label={ar ? "الدورات" : "Cours"} className="numeric" dir="ltr">
                      {row.requiredCount} req / {row.optionalCount} opt
                    </td>
                    <td data-label={ar ? "ساعات عملية" : "Heures"} className="numeric" dir="ltr">
                      {row.practicalHoursRequired} h
                    </td>
                    <td data-label={ar ? "الامتحان" : "Examen"}>
                      <span className="text-xs text-slate-600">
                        {row.hasExam ? (ar ? "مُعدّ" : "Configuré") : "—"}
                      </span>
                    </td>
                    <td data-label={ar ? "المسجلون" : "Inscrits"} className="numeric" dir="ltr">
                      {row.totalEnrollments} ({row.completedEnrollments} ✓)
                    </td>
                    <td data-label={ar ? "التحديث" : "Mise à jour"}>{formatDate(row.updatedAt, locale)}</td>
                    <td data-label={ar ? "إجراءات" : "Action"}>
                      <div className="admin-row-actions">
                        <Link
                          className="admin-row-link"
                          href={`/${locale}/admin/tracks/${row.id}`}
                        >
                          {ar ? "تحرير" : "Configurer"}
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length ? (
            <div className="admin-empty-state">
              <strong>{ar ? "لا توجد مسارات" : "Aucun parcours"}</strong>
              <p>
                {ar
                  ? "أنشئ أول مسار مهني للبدء."
                  : "Créez le premier parcours métier pour commencer."}
              </p>
            </div>
          ) : null}
        </div>
      </AdminSectionCard>

      <AdminFooter locale={locale} />
    </div>
  );
}
