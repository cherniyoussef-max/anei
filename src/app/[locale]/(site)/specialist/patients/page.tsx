import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, Inbox, MessageSquare, User, Users } from "lucide-react";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { getAssignedStudentsForSpecialist } from "@/server/queries/relationships";
import { getSpecialistCaseload } from "@/server/queries/care-relationships";
import { getUpcomingAppointmentsForAssignee } from "@/server/queries/appointments";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/shell/PageHeader";
import { SpaceStatRow } from "@/components/spaces/SpaceStatRow";
import { PersonaPanel, PersonaRow } from "@/modules/personas/components/PersonaPages";

export const dynamic = "force-dynamic";

export default async function SpecialistPatientsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await requireActivePersona(locale, "SPECIALIST");

  const [assignedStudents, caseload, upcomingAppointments] = await Promise.all([
    getAssignedStudentsForSpecialist(session.user.id),
    getSpecialistCaseload(session.user.id),
    getUpcomingAppointmentsForAssignee(session.user.id),
  ]);

  const activeConversationByStudent = new Map<string, string>();
  for (const rel of caseload.active) {
    if (rel.conversationId) {
      activeConversationByStudent.set(rel.child.id, rel.conversationId);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        locale={locale}
        eyebrow={ar ? "مساحة الأخصائي" : "Espace spécialiste"}
        title={ar ? "متابعة المتعلّمين المسندين" : "Patients & apprenants suivis"}
        description={
          ar
            ? "الملفات النشطة، طلبات المتابعة الجارية، والوصول المباشر إلى المراسلة الآمنة مع الأولياء."
            : "Dossiers actifs attribués, demandes en attente et accès direct à la messagerie sécurisée."
        }
        secondaryAction={{
          label: ar ? "طلبات المتابعة" : "Demandes de suivi",
          href: `/${locale}/specialist/demandes`,
          icon: <Inbox size={16} aria-hidden="true" />,
        }}
      />

      <SpaceStatRow
        stats={[
          {
            key: "patients",
            icon: Users,
            label: ar ? "المتعلّمون النشطون" : "Patients actifs",
            value: assignedStudents.length,
          },
          {
            key: "pending",
            icon: Inbox,
            label: ar ? "طلبات قيد المراجعة" : "Demandes en attente",
            value: caseload.counts.pending,
            href: `/${locale}/specialist/demandes`,
          },
          {
            key: "appointments",
            icon: CalendarDays,
            label: ar ? "المواعيد القادمة" : "Rendez-vous à venir",
            value: upcomingAppointments.length,
            href: `/${locale}/specialist/consultations`,
          },
        ]}
        emptyHint={{
          text: ar
            ? "لا توجد ملفات نشطة أو طلبات قيد المراجعة حاليًا."
            : "Aucun dossier actif ni demande en attente pour le moment.",
          actionLabel: ar ? "استعراض الطلبات" : "Voir les demandes",
          actionHref: `/${locale}/specialist/demandes`,
        }}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <PersonaPanel title={ar ? "المتعلّمون المسندون حاليًا" : "Apprenants actuellement attribués"}>
            {assignedStudents.length === 0 ? (
              <EmptyState
                locale={locale}
                icon={Users}
                compact
                title={ar ? "لا يوجد متعلم مسند حاليًا" : "Aucun patient attribué pour le moment"}
                description={
                  ar
                    ? "بمجرد قبولك طلب متابعة أو إسناده إليك إداريًا سيظهر هنا."
                    : "Les apprenants dont le suivi est actif apparaîtront ici."
                }
                action={{
                  label: ar ? "عرض طلبات المتابعة" : "Voir les demandes",
                  href: `/${locale}/specialist/demandes`,
                }}
              />
            ) : (
              <ul>
                {assignedStudents.map(({ assignment, student }) => {
                  const convId = activeConversationByStudent.get(student.id);
                  return (
                    <PersonaRow
                      key={assignment.id}
                      icon={User}
                      title={student.name}
                      meta={`${ar ? "متابعة منذ" : "Suivi depuis"} ${new Date(assignment.startDate).toLocaleDateString(ar ? "ar-TN" : "fr-TN", { dateStyle: "medium" })}`}
                      trailing={
                        convId ? (
                          <Link
                            href={`/${locale}/specialist/messages/${convId}`}
                            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[8px] border border-[#2559D6]/20 bg-[#EEF4FF] px-3 py-2 text-xs font-semibold text-[#2559D6] transition-colors hover:bg-[#DBEAFE]"
                          >
                            <MessageSquare size={14} aria-hidden="true" />
                            <span>{ar ? "المحادثة" : "Messagerie"}</span>
                          </Link>
                        ) : null
                      }
                    />
                  );
                })}
              </ul>
            )}
          </PersonaPanel>
        </div>

        <div className="lg:col-span-5 space-y-6">
          <PersonaPanel
            title={ar ? "الطلبات والسجل" : "Demandes & historique"}
            action={
              caseload.counts.pending > 0 ? (
                <Link
                  href={`/${locale}/specialist/demandes`}
                  className="inline-flex min-h-[44px] items-center text-xs font-semibold text-[#2559D6] hover:underline"
                >
                  {ar ? "معالجة الطلبات" : "Traiter les demandes"}
                </Link>
              ) : null
            }
          >
            {caseload.pending.length === 0 && caseload.ended.length === 0 ? (
              <EmptyState
                locale={locale}
                icon={Inbox}
                compact
                title={ar ? "لا توجد طلبات معلّقة أو منتهية" : "Aucune demande en attente ni clôturée"}
                description={
                  ar
                    ? "ستظهر هنا طلبات المتابعة الجديدة والملفات المنتهية."
                    : "Les nouvelles demandes des parents et les dossiers clôturés s'afficheront ici."
                }
              />
            ) : (
              <ul>
                {caseload.pending.map((item) => (
                  <PersonaRow
                    key={item.id}
                    icon={Inbox}
                    title={item.child.firstName}
                    meta={ar ? "طلب قيد الانتظار" : "Demande en attente"}
                    trailing={
                      <span className="rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-semibold text-[#92400E]">
                        {ar ? "قيد الانتظار" : "En attente"}
                      </span>
                    }
                  />
                ))}
                {caseload.ended.map((item) => (
                  <PersonaRow
                    key={item.id}
                    icon={User}
                    title={item.child.firstName}
                    meta={item.endReason ?? (ar ? "متابعة منتهية" : "Suivi clôturé")}
                    trailing={
                      item.conversationId ? (
                        <Link
                          href={`/${locale}/specialist/messages/${item.conversationId}`}
                          className="inline-flex min-h-[44px] items-center rounded-[8px] border border-[#DFE5EE] px-3 text-xs font-semibold text-[#475569] hover:border-[#2559D6] hover:text-[#2559D6]"
                        >
                          {ar ? "الأرشيف" : "Archive"}
                        </Link>
                      ) : null
                    }
                  />
                ))}
              </ul>
            )}
          </PersonaPanel>
        </div>
      </div>
    </div>
  );
}
