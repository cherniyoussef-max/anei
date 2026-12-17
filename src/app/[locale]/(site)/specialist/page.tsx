import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Users, User, CalendarDays, IdCard, Inbox, Stethoscope } from "lucide-react";
import { isLocale } from "@/lib/i18n";
import { selectArabicNounForm } from "@/lib/arabic-locale";
import { getFirstName } from "@/lib/formatters";
import { requireActivePersona } from "@/server/auth/session";
import { getAssignedStudentsForSpecialist } from "@/server/queries/relationships";
import { getSpecialistCaseload } from "@/server/queries/care-relationships";
import { getUpcomingAppointmentsForAssignee } from "@/server/queries/appointments";
import { getSpecialistProfileForUser } from "@/server/services/persona-profiles";
import { EmptyState } from "@/components/ui/EmptyState";
import { DirectionalIcon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/shell/PageHeader";
import { SpaceStatRow } from "@/components/spaces/SpaceStatRow";
import { PersonaPanel, PersonaPrimaryActionCard, PersonaRow } from "@/modules/personas/components/PersonaPages";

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
  const pendingLabelAr = selectArabicNounForm(pendingCount, {
    singular: "طلب متابعة واحد",
    dual: "طلبي متابعة",
    plural: `${pendingCount} طلبات متابعة`,
    many: `${pendingCount} طلب متابعة`,
  });
  const assignedLabelAr = selectArabicNounForm(assignedStudents.length, {
    singular: "متعلم واحد",
    dual: "متعلمَين",
    plural: `${assignedStudents.length} متعلّمين`,
    many: `${assignedStudents.length} متعلّم`,
  });

  const primaryAction =
    pendingCount > 0
      ? { href: `/${locale}/specialist/demandes`, label: ar ? `معالجة ${pendingLabelAr}` : pendingCount === 1 ? "Traiter 1 demande" : `Traiter ${pendingCount} demandes` }
      : assignedStudents.length > 0
        ? { href: `/${locale}/specialist/patients`, label: ar ? "فتح ملفات المتعلمين" : "Ouvrir mes patients" }
        : { href: `/${locale}/specialist/consultations`, label: ar ? "إدارة الاستشارات" : "Gérer mes consultations" };
  const secondaryAction =
    pendingCount > 0
      ? { href: `/${locale}/specialist/patients`, label: ar ? "عرض المتعلمين" : "Voir mes patients" }
      : { href: `/${locale}/specialist/interventions`, label: ar ? "التدخلات" : "Interventions" };

  const firstName = getFirstName(session.user.name, "ANEI");

  return (
    <div className="space-y-6">
      <PageHeader
        locale={locale}
        eyebrow={ar ? "مساحة الأخصائي" : "Espace spécialiste"}
        title={ar ? `مرحبًا، ${firstName}` : `Bonjour, ${firstName}`}
        description={
          ar
            ? "نظرة عامة على المتابَعين والمواعيد القادمة."
            : "Vue d'ensemble des apprenants suivis et de vos prochains rendez-vous."
        }
      />

      <PersonaPrimaryActionCard
        icon={pendingCount > 0 ? Inbox : Stethoscope}
        eyebrow={ar ? "الإجراء ذو الأولوية" : "Action prioritaire"}
        title={
          pendingCount > 0
            ? ar
              ? `${pendingLabelAr} بانتظار قرارك`
              : pendingCount === 1
                ? "1 demande de suivi en attente"
                : `${pendingCount} demandes de suivi en attente`
            : assignedStudents.length > 0
              ? ar
                ? `متابعة ${assignedLabelAr} في ملفاتك النشطة`
                : assignedStudents.length === 1
                  ? "Assurer le suivi d'1 patient actif"
                  : `Assurer le suivi de ${assignedStudents.length} patients actifs`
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

      <SpaceStatRow
        heading={ar ? "مؤشرات المتابعة" : "Indicateurs clés"}
        stats={[
          {
            key: "patients",
            icon: Users,
            label: ar ? "المتعلمون المسندون" : "Apprenants attribués",
            value: assignedStudents.length,
            href: `/${locale}/specialist/patients`,
          },
          {
            key: "pending",
            icon: Inbox,
            label: ar ? "طلبات قيد الانتظار" : "Demandes en attente",
            value: pendingCount,
            href: `/${locale}/specialist/demandes`,
          },
          {
            key: "appointments",
            icon: CalendarDays,
            label: ar ? "المواعيد القادمة" : "Prochains rendez-vous",
            value: upcomingAppointments.length,
            href: `/${locale}/specialist/consultations`,
          },
        ]}
        emptyHint={{
          text: ar
            ? "ستظهر هنا مؤشرات المتعلمين والطلبات بمجرد استقبال أول طلب متابعة."
            : "Vos indicateurs apparaîtront ici dès votre premier patient suivi ou rendez-vous planifié.",
          actionLabel: ar ? "ضبط التوافر" : "Configurer mes disponibilités",
          actionHref: `/${locale}/specialist/disponibilites`,
        }}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <PersonaPanel
            title={ar ? "المتعلمون المسندون" : "Apprenants attribués"}
            action={
              assignedStudents.length > 0 ? (
                <Link
                  href={`/${locale}/specialist/patients`}
                  className="inline-flex min-h-[44px] items-center gap-1 text-xs font-semibold text-[#2559D6] hover:text-[#1745B8]"
                >
                  <span>{ar ? "إدارة المتابعة" : "Tous les dossiers"}</span>
                  <DirectionalIcon icon={ArrowRight} size={13} aria-hidden="true" />
                </Link>
              ) : undefined
            }
          >
            {assignedStudents.length === 0 ? (
              <EmptyState
                locale={locale}
                icon={Users}
                compact
                title={ar ? "لا يوجد متعلم مسند بعد" : "Aucun apprenant attribué pour le moment"}
                description={
                  ar
                    ? "ستظهر هنا ملفات المتعلمين فور قبول طلبات المتابعة."
                    : "Les dossiers des apprenants apparaîtront ici dès que vous accepterez une demande de suivi."
                }
                action={{
                  href: `/${locale}/specialist/demandes`,
                  label: ar ? "عرض طلبات المتابعة" : "Consulter les demandes",
                }}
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
                        className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[8px] border border-[#DFE5EE] px-3 text-xs font-semibold text-[#2559D6] hover:border-[#2559D6] hover:bg-[#EEF4FF]"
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
              <EmptyState
                locale={locale}
                icon={CalendarDays}
                compact
                title={ar ? "لا يوجد موعد قريب" : "Aucun rendez-vous à venir"}
                description={
                  ar
                    ? "لا توجد مواعيد قادمة حاليًا. راجع مساحة الاستشارات لجدولة المواعيد."
                    : "Vos prochains rendez-vous apparaîtront ici. Gérez vos créneaux depuis l'espace consultations."
                }
                action={{
                  href: `/${locale}/specialist/consultations`,
                  label: ar ? "إدارة الاستشارات" : "Gérer mes consultations",
                }}
              />
            ) : (
              <ul>
                {upcomingAppointments.map(({ appointment, contact }) => (
                  <PersonaRow
                    key={appointment.id}
                    icon={CalendarDays}
                    title={`${contact.firstName} ${contact.lastName}`}
                    meta={new Date(appointment.startAt).toLocaleString(ar ? "ar-TN" : "fr-TN", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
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
                <IdCard size={18} strokeWidth={1.75} className="mt-0.5 flex-none text-[#2559D6]" aria-hidden="true" />
                <div>
                  <dt className="text-xs text-[#68758A]">{ar ? "التخصص الدقيق" : "Spécialité"}</dt>
                  <dd className="text-sm font-semibold text-[#0B172A]">{profile.specialty}</dd>
                </div>
              </div>
            )}
            {profile.qualification && (
              <div>
                <dt className="text-xs text-[#68758A]">{ar ? "المؤهل" : "Qualification"}</dt>
                <dd className="text-sm font-semibold text-[#0B172A]">{profile.qualification}</dd>
              </div>
            )}
            {profile.experienceYears != null && (
              <div>
                <dt className="text-xs text-[#68758A]">{ar ? "سنوات الخبرة" : "Expérience"}</dt>
                <dd className="text-sm font-semibold text-[#0B172A] tabular-nums" dir="ltr">
                  {profile.experienceYears}
                </dd>
              </div>
            )}
            {profile.practiceStructure && (
              <div>
                <dt className="text-xs text-[#68758A]">{ar ? "إطار الممارسة" : "Structure d'exercice"}</dt>
                <dd className="text-sm font-semibold text-[#0B172A]">{profile.practiceStructure}</dd>
              </div>
            )}
            {profile.interventionDomains && profile.interventionDomains.length > 0 && (
              <div>
                <dt className="text-xs text-[#68758A]">{ar ? "مجالات التدخل" : "Domaines d'intervention"}</dt>
                <dd className="text-sm font-semibold text-[#0B172A]">{profile.interventionDomains.join(", ")}</dd>
              </div>
            )}
          </dl>
        </PersonaPanel>
      )}
    </div>
  );
}
