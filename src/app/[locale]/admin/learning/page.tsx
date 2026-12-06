import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { loadLearningOperationsSnapshot } from "@/modules/admin/queries/admin-operations";
import { AdminMetricWorkspace } from "@/modules/admin/components/AdminMetricWorkspace";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireAdminPermission(locale, "learning.read");

  const snapshot = await loadLearningOperationsSnapshot();
  const a = locale === "ar";
  const unavailable = a ? "غير متاح" : "Indisponible";
  const d = snapshot.status === "ok" ? snapshot.data : null;

  return (
    <AdminMetricWorkspace
      locale={locale}
      eyebrow={a ? "تحليلات التعليم" : "Analyse pédagogique"}
      title={a ? "التعلّم" : "Apprentissage"}
      description={
        a
          ? "مؤشرات التسجيل والتقدم والإكمال والشهادات من قاعدة البيانات."
          : "Suivi réel des inscriptions, de la progression, de la complétion et des certificats."
      }
      alert={
        snapshot.status === "degraded"
          ? a
            ? "تعذّر تحميل مؤشرات التعلّم من قاعدة البيانات. لا يتم عرض أي أرقام تقديرية بدلاً من البيانات المفقودة."
            : "Impossible de charger les indicateurs pédagogiques depuis PostgreSQL. Aucune valeur fictive n’est affichée à la place des données indisponibles."
          : undefined
      }
      metrics={[
        { label: a ? "التسجيلات" : "Inscriptions", value: d ? d.total : unavailable },
        { label: a ? "مكتملة" : "Terminées", value: d ? d.secondary : unavailable },
        { label: a ? "متوسط التقدم" : "Progression moyenne", value: d ? `${d.tertiary}%` : unavailable },
        { label: a ? "الشهادات الصادرة" : "Certificats délivrés", value: d ? d.certificates : unavailable },
      ]}
      note={
        a
          ? "تعرض هذه المساحة المقاييس المتاحة فقط؛ لا يتم اختراع جلسات تعلم غير مسجلة."
          : "Cette vue n’affiche que les mesures persistées ; aucune session d’apprentissage non tracée n’est inventée."
      }
    />
  );
}
