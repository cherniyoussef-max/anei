import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Users, User, CalendarDays, IdCard, Inbox, Stethoscope } from "lucide-react";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { getAssignedStudentsForSpecialist } from "@/server/queries/relationships";
import { getSpecialistCaseload } from "@/server/queries/care-relationships";
import { getUpcomingAppointmentsForAssignee } from "@/server/queries/appointments";
import { getSpecialistProfileForUser } from "@/server/services/persona-profiles";
import { LearnerEmptyState } from "@/components/student/LearnerPages";
import { DirectionalIcon } from "@/components/ui/Icon";
import { PersonaMetricCard, PersonaPanel, PersonaPrimaryActionCard, PersonaRow } from "@/modules/personas/components/PersonaPages";

export default async function SpecialistPortalPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await requireActivePersona(locale, "SPECIALIST");

  const [assignedStudents, caseload, upcomingAppointments, profile] = await Promise.all([
    getAssignedStudentsForSpecialist(session.user.id),
    getSpecialistCaseload(session.user.id),
    getUpcomingAppointmentsForAssignee(session.user.id),
    getSpecialistProfileForUser(session.user.id),
  ]);

  const pendingCount = caseload.counts.pending;
  const primaryAction =
    pendingCount > 0
      ? { href: `/${locale}/specialist/demandes`, label: ar ? `معالجة ${pendingCount} طلبات` : `Traiter ${pendingCount} demande(s)` }
      : assignedStudents.length > 0
        ? { href: `/${locale}/specialist/patients`, label: ar ? "فتح ملفات المتعلمين" : "Ouvrir mes patients" }
        : { href: `/${locale}/specialist/consultations`, label: ar ? "إدارة الاستشارات" : "Gérer mes consultations" };
  const secondaryAction =
    pendingCount > 0
      ? { href: `/${locale}/specialist/patients`, label: ar ? "عرض المتعلمين" : "Voir mes patients" }
      : { href: `/${locale}/specialist/interventions`, label: ar ? "التدخلات" : "Interventions" };

  return (
    <div className="space-y-6">
      <div>
        <span className="text-xs font-bold uppercase tracking-wider text-[#0056D2]">{ar ? "مساحة الأخصائي" : "Espace spécialiste"}</span>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">{ar ? `مرحبًا، ${session.user.name}` : `Bonjour, ${session.user.name}`}</h1>
        <p className="mt-1 text-sm text-[#64748B]">{ar ? "نظرة عامة على المتابَعين والمواعيد القادمة." : "Vue d'ensemble des apprenants suivis et de vos prochains rendez-vous."}</p>
      </div>

      <PersonaPrimaryActionCard
        icon={pendingCount > 0 ? Inbox : Stethoscope}
        eyebrow={ar ? "الإجراء ذو الأولوية" : "Action prioritaire"}
        title={
          pendingCount > 0
            ? ar
              ? `${pendingCount} طلب متابعة بانتظار قرارك`
              : `${pendingCount} demande(s) de suivi en attente`
            : assignedStudents.length > 0
              ? ar
                ? `متابعة ${assignedStudents.length} متعلّم في ملفاتك النشطة`
                : `Assurer le suivi de ${assignedStudents.length} patient(s) actif(s)`
              : ar
                ? "تهيئة استشاراتك وطلبات التدخل"
                : "Gérer vos consultations et interventions"
        }
        description={
          pendingCount > 0
            ? ar
              ? "راجع طلبات الأولياء الجديدة لبدء المتابعة السريرية والمراسلة الآمنة."
              : "Examinez les demandes des familles pour initier les suivis et ouvrir la messagerie sécurisée."
            : assignedStudents.length > 0
              ? ar
                ? "دوّن ملاحظات الجلسات وشارك التقارير مع الأولياء من خلال ملفات المتعلمين."
                : "Rédigez vos observations de séance et partagez les bilans avec les parents depuis vos dossiers patients."
              : ar
                ? "حدّث جدول الاستشارات وتابع طلبات المؤسسات الشريكة."
                : "Consultez vos créneaux de consultation ou les demandes d'intervention des établissements."
        }
        primaryAction={primaryAction}
        secondaryAction={secondaryAction}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <PersonaMetricCard icon={Users} tone="navy" label={ar ? "المتعلمون المسندون" : "Apprenants attribués"} value={assignedStudents.length} />
        <PersonaMetricCard icon={Inbox} tone="cream" label={ar ? "طلبات قيد الانتظار" : "Demandes en attente"} value={pendingCount} />
        <PersonaMetricCard icon={CalendarDays} tone="gold" label={ar ? "المواعيد القادمة" : "Prochains rendez-vous"} value={upcomingAppointments.length} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <PersonaPanel
            title={ar ? "المتعلمون المسندون" : "Apprenants attribués"}
            action={
              assignedStudents.length > 0 ? (
                <Link href={`/${locale}/specialist/patients`} className="inline-flex items-center gap-1 text-xs font-semibold text-[#0056D2] hover:underline">
                  <span>{ar ? "إدارة المتابعة" : "Tous les dossiers"}</span>
                  <DirectionalIcon icon={ArrowRight} size={13} aria-hidden="true" />
                </Link>
              ) : undefined
            }
          >
            {assignedStudents.length === 0 ? (
              <LearnerEmptyState
                icon={Users}
                title={ar ? "لا يوجد متعلم مسند بعد" : "Aucun apprenant attribué pour le moment"}
                body={ar ? "ستظهر هنا ملفات المتعلمين فور قبول طلبات المتابعة." : "Les dossiers des apprenants apparaîtront ici dès que vous accepterez une demande de suivi."}
                action={{ href: `/${locale}/specialist/demandes`, label: ar ? "عرض طلبات المتابعة" : "Consulter les demandes" }}
              />
            ) : (
              <ul>
                {assignedStudents.map(({ assignment, student }) => (
                  <PersonaRow
                    key={assignment.id}
                    icon={User}
                    title={student.name}
                    meta={`${ar ? "متابعة منذ" : "Suivi depuis"} ${new Date(assignment.startDate).toLocaleDateString(ar ? "ar-TN" : "fr-TN", { dateStyle: "medium" })}`}
                    trailing={
                      <Link
                        href={`/${locale}/specialist/patients`}
                        className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 text-xs font-semibold text-[#0056D2] hover:border-[#0056D2] hover:bg-[#F0F6FF]"
                      >
                        <span>{ar ? "الملف" : "Dossier"}</span>
                        <DirectionalIcon icon={ArrowRight} size={12} aria-hidden="true" />
                      </Link>
                    }
                  />
                ))}
              </ul>
            )}
          </PersonaPanel>
        </div>

        <div className="lg:col-span-5">
          <PersonaPanel title={ar ? "المواعيد القادمة" : "Prochains rendez-vous"}>
            {upcomingAppointments.length === 0 ? (
              <LearnerEmptyState
                icon={CalendarDays}
                title={ar ? "لا يوجد موعد قريب" : "Aucun rendez-vous à venir"}
                body={ar ? "لا توجد مواعيد قادمة حاليًا. راجع مساحة الاستشارات لجدولة المواعيد." : "Vos prochains rendez-vous apparaîtront ici. Gérez vos créneaux depuis l'espace consultations."}
                action={{ href: `/${locale}/specialist/consultations`, label: ar ? "إدارة الاستشارات" : "Gérer mes consultations" }}
              />
            ) : (
              <ul>
                {upcomingAppointments.map(({ appointment, contact }) => (
                  <PersonaRow
                    key={appointment.id}
                    icon={CalendarDays}
                    title={`${contact.firstName} ${contact.lastName}`}
                    meta={new Date(appointment.startAt).toLocaleString(ar ? "ar-TN" : "fr-TN", { dateStyle: "medium", timeStyle: "short" })}
                  />
                ))}
              </ul>
            )}
          </PersonaPanel>
        </div>
      </div>

      {profile && (profile.specialty || profile.qualification || profile.experienceYears != null || profile.practiceStructure) && (
        <PersonaPanel title={ar ? "ممارستي المهنية" : "Ma pratique professionnelle"}>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {profile.specialty && (
              <div className="flex items-start gap-3">
                <IdCard size={18} strokeWidth={1.75} className="mt-0.5 flex-none text-[#0056D2]" />
                <div><dt className="text-xs text-[#64748B]">{ar ? "التخصص الدقيق" : "Spécialité"}</dt><dd className="text-sm font-semibold text-[#0F172A]">{profile.specialty}</dd></div>
              </div>
            )}
            {profile.qualification && (
              <div><dt className="text-xs text-[#64748B]">{ar ? "المؤهل" : "Qualification"}</dt><dd className="text-sm font-semibold text-[#0F172A]">{profile.qualification}</dd></div>
            )}
            {profile.experienceYears != null && (
              <div><dt className="text-xs text-[#64748B]">{ar ? "سنوات الخبرة" : "Expérience"}</dt><dd className="text-sm font-semibold text-[#0F172A]">{profile.experienceYears}</dd></div>
            )}
            {profile.practiceStructure && (
              <div><dt className="text-xs text-[#64748B]">{ar ? "إطار الممارسة" : "Structure d'exercice"}</dt><dd className="text-sm font-semibold text-[#0F172A]">{profile.practiceStructure}</dd></div>
            )}
            {profile.interventionDomains && profile.interventionDomains.length > 0 && (
              <div><dt className="text-xs text-[#64748B]">{ar ? "مجالات التدخل" : "Domaines d'intervention"}</dt><dd className="text-sm font-semibold text-[#0F172A]">{profile.interventionDomains.join(", ")}</dd></div>
            )}
          </dl>
        </PersonaPanel>
      )}
    </div>
  );
}
