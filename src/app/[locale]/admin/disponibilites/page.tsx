import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { listAdminAvailabilityRules } from "@/server/services/learner-appointments";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminAvailabilityForm } from "@/components/admin/AdminAvailabilityForm";
import { AdminAvailabilityCancelButton } from "@/components/admin/AdminAvailabilityCancelButton";
import { AdminSectionCard } from "@/modules/admin/components/AdminSectionCard";
import { AdminFooter } from "@/modules/admin/components/AdminFooter";

export const dynamic = "force-dynamic";

const WEEKDAY_LABELS: Record<number, { fr: string; ar: string }> = {
  0: { fr: "Dimanche", ar: "الأحد" },
  1: { fr: "Lundi", ar: "الإثنين" },
  2: { fr: "Mardi", ar: "الثلاثاء" },
  3: { fr: "Mercredi", ar: "الأربعاء" },
  4: { fr: "Jeudi", ar: "الخميس" },
  5: { fr: "Vendredi", ar: "الجمعة" },
  6: { fr: "Samedi", ar: "السبت" },
};

function minuteLabel(minute: number) {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

export default async function AdminAvailabilitiesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireAdminPermission(locale, "availability.manage");
  const ar = locale === "ar";
  const rules = await listAdminAvailabilityRules(session.user.id);
  const timeFormatter = new Intl.DateTimeFormat(ar ? "ar-TN" : "fr-FR", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Africa/Tunis",
  });

  return (
    <>
      <AdminPageHeader
        locale={locale}
        eyebrow={ar ? "إدارة المواعيد" : "Agendas & Rendez-vous"}
        title={ar ? "إدارة الفتحات المتاحة" : "Gestion des disponibilités"}
        description={
          ar
            ? "أنشئ فتحات فردية أو جماعية، مرة واحدة أو أسبوعيًا متكررة."
            : "Créez des créneaux individuels ou de groupe, ponctuels ou récurrents chaque semaine."
        }
      />

      <AdminSectionCard
        title={ar ? "إنشاء فتحات جديدة" : "Créer de nouveaux créneaux"}
        subtitle={ar ? "تحديد الأيام والمواعيد الفردية أو الجماعية" : "Définissez des créneaux d'accompagnement ou de mentorat"}
      >
        <AdminAvailabilityForm locale={locale} />
      </AdminSectionCard>

      <AdminSectionCard
        title={ar ? "الفتحات الحالية" : "Créneaux actifs"}
        subtitle={ar ? `${rules.length} قاعدة توقيت مسجلة` : `${rules.length} règle(s) de disponibilité active(s)`}
        bodyClassName="p-0"
      >
        {rules.length ? (
          <div className="admin-table-scroll">
            <table className="admin-data-table">
              <thead>
                <tr>
                  <th>{ar ? "التكرار" : "Récurrence"}</th>
                  <th>{ar ? "التوقيت" : "Horaire"}</th>
                  <th>{ar ? "النوع" : "Type"}</th>
                  <th>{ar ? "القادمة (14 يومًا)" : "Prochaines occurrences (14 j)"}</th>
                  <th><span className="sr-only">{ar ? "إجراءات" : "Actions"}</span></th>
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => (
                  <tr key={rule.id}>
                    <td data-label={ar ? "التكرار" : "Récurrence"}>
                      {rule.weekday !== null
                        ? (ar ? `كل ${WEEKDAY_LABELS[rule.weekday].ar}` : `Chaque ${WEEKDAY_LABELS[rule.weekday].fr}`)
                        : rule.specificDate}
                    </td>
                    <td data-label={ar ? "التوقيت" : "Horaire"} dir="ltr" className="font-mono text-xs">
                      {minuteLabel(rule.startMinute)}–{minuteLabel(rule.endMinute)} · {rule.durationMinutes} min
                    </td>
                    <td data-label={ar ? "النوع" : "Type"}>
                      <span className="text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                        {rule.sessionType === "GROUP"
                          ? (ar ? `جماعي (${rule.capacity})` : `Groupe (${rule.capacity})`)
                          : (ar ? "فردي" : "Individuel")}
                      </span>
                    </td>
                    <td data-label={ar ? "القادمة (14 يومًا)" : "Prochaines occurrences (14 j)"}>
                      {rule.instances.length ? (
                        <ul className="admin-availability-instances">
                          {rule.instances.slice(0, 6).map((instance) => (
                            <li key={instance.startAt}>
                              <span>{timeFormatter.format(new Date(instance.startAt))}</span>
                              <strong>
                                {rule.sessionType === "GROUP"
                                  ? `${instance.bookedCount}/${rule.capacity}`
                                  : instance.bookedCount
                                  ? (ar ? "محجوز" : "réservé")
                                  : (ar ? "متاح" : "libre")}
                              </strong>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <small className="text-slate-400">{ar ? "لا توجد فتحات قادمة" : "Aucune occurrence à venir"}</small>
                      )}
                    </td>
                    <td data-label={ar ? "إجراءات" : "Actions"}>
                      <AdminAvailabilityCancelButton locale={locale} id={rule.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="admin-empty-state p-8 text-center">
            <strong className="text-slate-800">{ar ? "لا توجد فتحات بعد" : "Aucun créneau pour le moment"}</strong>
          </div>
        )}
      </AdminSectionCard>

      <AdminFooter locale={locale} />
    </>
  );
}
