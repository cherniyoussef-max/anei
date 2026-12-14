import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, Inbox, MessageSquare, User, Users } from "lucide-react";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { getAssignedStudentsForSpecialist } from "@/server/queries/relationships";
import { getSpecialistCaseload } from "@/server/queries/care-relationships";
import { getUpcomingAppointmentsForAssignee } from "@/server/queries/appointments";
import { LearnerEmptyState } from "@/components/student/LearnerPages";
import { PersonaMetricCard, PersonaPanel, PersonaRow } from "@/modules/personas/components/PersonaPages";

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
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-[#0056D2]">
            {ar ? "مساحة الأخصائي" : "Espace spécialiste"}
          </span>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">
            {ar ? "متابعة المتعلّمين المسندين" : "Patients & apprenants suivis"}
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            {ar
              ? "الملفات النشطة، طلبات المتابعة الجارية، والوصول المباشر إلى المراسلة الآمنة مع الأولياء."
              : "Dossiers actifs attribués, demandes en attente et accès direct à la messagerie sécurisée."}
          </p>
        </div>
        <Link
          href={`/${locale}/specialist/demandes`}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#0F172A] transition-colors hover:border-[#0056D2] hover:text-[#0056D2]"
        >
          <Inbox size={16} aria-hidden="true" />
          <span>{ar ? "طلبات المتابعة" : "Demandes de suivi"}</span>
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <PersonaMetricCard
          icon={Users}
          tone="navy"
          label={ar ? "المتعلّمون النشطون" : "Patients actifs"}
          value={assignedStudents.length}
        />
        <PersonaMetricCard
          icon={Inbox}
          tone="gold"
          label={ar ? "طلبات قيد المراجعة" : "Demandes en attente"}
          value={caseload.counts.pending}
        />
        <PersonaMetricCard
          icon={CalendarDays}
          tone="cream"
          label={ar ? "المواعيد القادمة" : "Rendez-vous à venir"}
          value={upcomingAppointments.length}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <PersonaPanel title={ar ? "المتعلّمون المسندون حاليًا" : "Apprenants actuellement attribués"}>
            {assignedStudents.length === 0 ? (
              <LearnerEmptyState
                icon={Users}
                title={ar ? "لا يوجد متعلم مسند حاليًا" : "Aucun patient attribué pour le moment"}
                body={ar
                  ? "بمجرد قبولك طلب متابعة أو إسناده إليك إداريًا سيظهر هنا."
                  : "Les apprenants dont le suivi est actif apparaîtront ici."}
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
                            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#F0F6FF] px-3 py-1.5 text-xs font-semibold text-[#0056D2] transition-colors hover:bg-[#DBEAFE]"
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
                  className="text-xs font-semibold text-[#0056D2] hover:underline"
                >
                  {ar ? "معالجة الطلبات" : "Traiter les demandes"}
                </Link>
              ) : null
            }
          >
            {caseload.pending.length === 0 && caseload.ended.length === 0 ? (
              <LearnerEmptyState
                icon={Inbox}
                title={ar ? "لا توجد طلبات معلّقة أو منتهية" : "Aucune demande en attente ni clôturée"}
                body={ar
                  ? "ستظهر هنا طلبات المتابعة الجديدة والملفات المنتهية."
                  : "Les nouvelles demandes des parents et les dossiers clôturés s'afficheront ici."}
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
                          className="inline-flex min-h-[36px] items-center rounded-lg border border-[#E2E8F0] px-2.5 text-xs font-semibold text-[#475569] hover:border-[#0056D2] hover:text-[#0056D2]"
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
