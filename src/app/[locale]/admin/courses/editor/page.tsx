import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminCourseDraftForm } from "@/components/admin/AdminCourseDraftForm";
import { studioLabels, studioSections } from "@/components/admin/AdminCourseStudioUtils";
import "@/components/admin/AdminCourseStudio.css";

export default async function CourseEditorIndex({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireAdminPermission(locale, "courses.create");
  const ar = locale === "ar";
  const labels = studioLabels(locale);
  return <div className="admin-editor-workspace">
    <AdminPageHeader locale={locale} title={ar ? "إنشاء دورة" : "Créer une formation"}
      description={ar ? "احفظ المسودة أولًا لفتح البرنامج والوسائط والتقييمات." : "Enregistrez la fiche pour ouvrir le programme, les médias et les évaluations."}
      actions={<Link className="btn btn-secondary min-h-11" href={`/${locale}/admin/courses`}>{ar ? "كل الدورات" : "Toutes les formations"}</Link>}
    />
    <div className="studio-layout">
      <ol className="studio-step-rail studio-creation-steps" aria-label={ar ? "مراحل إنشاء الدورة" : "Étapes de création du cours"}>
        {studioSections.map((key, index) => <li key={key} aria-current={index ? undefined : "step"}
          className={`studio-step-item ${index ? "" : "is-current"}`}>
          <span className="studio-step-badge">{index + 1}</span>
          <span className="studio-step-meta">{labels[key]}
            <span className="studio-step-status">{index ? ar ? "بعد الحفظ" : "Après enregistrement" : ar ? "قيد الإعداد" : "En cours"}</span>
          </span>
        </li>)}
      </ol>
      <section className="admin-surface admin-editor-section">
        <h2>{ar ? "المعلومات الأساسية" : "Informations essentielles"}</h2>
        <AdminCourseDraftForm locale={locale} actor={session.user.id} />
      </section>
    </div>
  </div>;
}
