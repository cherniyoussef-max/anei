import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { getAdminCourseList } from "@/modules/admin/queries/admin-learning";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminCourseDraftForm } from "@/components/admin/AdminCourseDraftForm";

export default async function CourseEditorIndex({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params; if (!isLocale(locale)) notFound(); await requireAdminPermission(locale, "courses.create");
  const rows = await getAdminCourseList(5); const ar = locale === "ar";
  return <><AdminPageHeader locale={locale} title={ar ? "إنشاء دورة" : "Créer une formation"} description={ar ? "احفظ المسودة ثم أضف الدروس والتدريبات والتقييم النهائي." : "Enregistrez le brouillon, puis ajoutez les leçons, les exercices et l’évaluation finale."}/>
    <div className="admin-editor-layout"><section className="admin-surface"><h2>{ar ? "أساسيات الدورة" : "Informations essentielles"}</h2><AdminCourseDraftForm locale={locale}/><Link className="btn btn-ghost mt-4 inline-flex" href={`/${locale}/admin/courses/new`}>{ar ? "فتح نموذج الإنشاء الكامل" : "Ouvrir le formulaire complet"}</Link></section><aside className="admin-surface"><h2>{ar ? "الدورات الحالية" : "Formations existantes"}</h2><div className="admin-list">{rows.map((row) => <article key={row.id}><div><strong>{ar ? row.title_ar : row.title_fr}</strong><small>{row.published ? (ar ? "منشورة" : "Publiée") : (ar ? "مسودة" : "Brouillon")}</small></div><Link className="admin-row-link" href={`/${locale}/admin/courses/editor/${row.id}`}>{ar ? "فتح" : "Ouvrir"}</Link></article>)}</div><Link className="btn btn-ghost mt-2 inline-flex" href={`/${locale}/admin/courses`}>{ar ? "كل الدورات" : "Toutes les formations"}</Link></aside></div>
  </>;
}
