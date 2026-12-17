import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, BookOpen, Users, GraduationCap, CalendarDays, IdCard } from "lucide-react";
import { isLocale } from "@/lib/i18n";
import { selectArabicNounForm } from "@/lib/arabic-locale";
import { getFirstName } from "@/lib/formatters";
import { requireActivePersona } from "@/server/auth/session";
import { getAssignedCoursesForTeacher, getAssignedLearnerCountForTeacher, getCohortCountForTeacher } from "@/server/queries/teacher-assignments";
import { getUpcomingAppointmentsForAssignee } from "@/server/queries/appointments";
import { getTeacherProfileForUser } from "@/server/services/persona-profiles";
import { EmptyState } from "@/components/ui/EmptyState";
import { DirectionalIcon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/shell/PageHeader";
import { SpaceStatRow } from "@/components/spaces/SpaceStatRow";
import { PersonaPanel, PersonaPrimaryActionCard, PersonaRow } from "@/modules/personas/components/PersonaPages";

export default async function TeacherPortalPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await requireActivePersona(locale, "TEACHER");

  const [assignedCourses, learnerCount, cohortCount, upcomingAppointments, profile] = await Promise.all([
    getAssignedCoursesForTeacher(session.user.id),
    getAssignedLearnerCountForTeacher(session.user.id),
    getCohortCountForTeacher(session.user.id),
    getUpcomingAppointmentsForAssignee(session.user.id),
    getTeacherProfileForUser(session.user.id),
  ]);

  const cohortLabelAr = selectArabicNounForm(cohortCount, {
    singular: "مجموعة واحدة",
    dual: "مجموعتين",
    plural: `${cohortCount} مجموعات`,
    many: `${cohortCount} مجموعة`,
  });
  const learnerLabelAr = selectArabicNounForm(learnerCount, {
    singular: "متعلم واحد",
    dual: "متعلمَين",
    plural: `${learnerCount} متعلّمين`,
    many: `${learnerCount} متعلّم`,
  });

  const primaryAction = cohortCount > 0
    ? { href: `/${locale}/teacher/cohortes`, label: ar ? "عرض المجموعات" : "Voir mes cohortes" }
    : { href: `/${locale}/teacher/classe-inclusive`, label: ar ? "فتح قسمي الدامج" : "Ouvrir ma classe inclusive" };
  const secondaryAction = cohortCount > 0
    ? { href: `/${locale}/teacher/classe-inclusive`, label: ar ? "القسم الدامج" : "Ma classe inclusive" }
    : { href: `/${locale}/teacher/assistant`, label: ar ? "المستشار البيداغوجي" : "Conseiller IA" };

  const firstName = getFirstName(session.user.name, "ANEI");

  return (
    <div className="space-y-6">
      <PageHeader
        locale={locale}
        eyebrow={ar ? "مساحة المكوّن" : "Espace formateur"}
        title={ar ? `مرحبًا، ${firstName}` : `Bonjour, ${firstName}`}
        description={
          ar
            ? "نظرة عامة على دوراتك والمتعلمين الموكلين إليك."
            : "Vue d'ensemble de vos cours attribués et des apprenants dans votre périmètre."
        }
      />

      <PersonaPrimaryActionCard
        icon={cohortCount > 0 ? Users : BookOpen}
        eyebrow={ar ? "الإجراء ذو الأولوية" : "Action prioritaire"}
        title={
          cohortCount > 0
            ? ar
              ? `متابعة ${cohortLabelAr} و${learnerLabelAr}`
              : `Suivre ${cohortCount} ${cohortCount === 1 ? "cohorte" : "cohortes"} et ${learnerCount} ${learnerCount === 1 ? "apprenant" : "apprenants"}`
            : ar
              ? "إعداد التكييفات البيداغوجية لقسمك الدامج"
              : "Préparer les adaptations de votre classe inclusive"
        }
        description={
          cohortCount > 0
            ? ar
              ? "راجع قوائم المتعلمين وحالة تقدمهم أو أنجز وثائق تقييم مكيّفة لقسمك."
              : "Consultez les listes d'apprenants de vos cohortes ou adaptez vos supports d'évaluation."
            : ar
              ? "أنشئ تقييمات مكيّفة واستعن بالمستشار البيداغوجي في انتظار إسناد مجموعات جديدة."
              : "Adaptez des évaluations accessibles et appuyez-vous sur le conseiller pédagogique en attendant vos affectations."
        }
        primaryAction={primaryAction}
        secondaryAction={secondaryAction}
      />

      <SpaceStatRow
        heading={ar ? "مؤشرات التدريس" : "Indicateurs clés"}
        stats={[
          {
            key: "courses",
            icon: BookOpen,
            label: ar ? "الدورات المسندة" : "Cours attribués",
            value: assignedCourses.length,
            href: `/${locale}/teacher/cohortes`,
          },
          {
            key: "cohorts",
            icon: Users,
            label: ar ? "المجموعات" : "Cohortes",
            value: cohortCount,
            href: `/${locale}/teacher/cohortes`,
          },
          {
            key: "learners",
            icon: GraduationCap,
            label: ar ? "المتعلمون المصرَّح بهم" : "Apprenants autorisés",
            value: learnerCount,
            href: `/${locale}/teacher/cohortes`,
          },
        ]}
        emptyHint={{
          text: ar
            ? "ستظهر هنا إحصاءات دوراتك ومجموعاتك فور إسناد أول مجموعة إليك."
            : "Vos statistiques de cours et cohortes apparaîtront ici dès votre première affectation.",
          actionLabel: ar ? "فتح القسم الدامج" : "Ma classe inclusive",
          actionHref: `/${locale}/teacher/classe-inclusive`,
        }}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <PersonaPanel
            title={ar ? "دوراتي" : "Mes cours"}
            action={
              assignedCourses.length > 0 ? (
                <Link
                  href={`/${locale}/teacher/cohortes`}
                  className="inline-flex min-h-[44px] items-center gap-1 text-xs font-semibold text-[#2559D6] hover:text-[#1745B8]"
                >
                  <span>{ar ? "عرض المجموعات" : "Voir les cohortes"}</span>
                  <DirectionalIcon icon={ArrowRight} size={13} aria-hidden="true" />
                </Link>
              ) : undefined
            }
          >
            {assignedCourses.length === 0 ? (
              <EmptyState
                locale={locale}
                icon={BookOpen}
                compact
                title={ar ? "لا توجد دورة مسندة بعد" : "Aucun cours attribué pour le moment"}
                description={
                  ar
                    ? "لا توجد دورة مسندة إليك بعد. يمكنك البدء بتجهيز قسمك الدامج أو استشارة المساعد البيداغوجي."
                    : "Vos cours et groupes apparaîtront ici dès qu'une affectation sera effectuée. Préparez déjà vos supports dans Ma classe inclusive."
                }
                action={{
                  href: `/${locale}/teacher/classe-inclusive`,
                  label: ar ? "فتح قسمي الدامج" : "Ouvrir ma classe inclusive",
                }}
              />
            ) : (
              <ul>
                {assignedCourses.map(({ assignment, course }) => (
                  <PersonaRow
                    key={assignment.id}
                    icon={BookOpen}
                    title={ar ? course.titleAr : course.titleFr}
                    trailing={
                      <Link
                        href={`/${locale}/teacher/cohortes`}
                        className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[8px] border border-[#DFE5EE] px-3 text-xs font-semibold text-[#2559D6] hover:border-[#2559D6] hover:bg-[#EEF4FF]"
                      >
                        <span>{ar ? "المجموعات" : "Cohortes"}</span>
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
                  ar ? "ستظهر هنا مواعيد المتابعة المبرمجة مع المتعلمين." : "Vos prochains rendez-vous de suivi apparaîtront ici."
                }
                action={{
                  href: `/${locale}/teacher/assistant`,
                  label: ar ? "استشارة المساعد البيداغوجي" : "Consulter le conseiller IA",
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

      {profile && (profile.discipline || profile.qualification || profile.experienceYears != null || profile.professionalInstitution || (profile.levelsTaught?.length ?? 0) > 0) && (
        <PersonaPanel title={ar ? "ملفي المهني" : "Profil professionnel"}>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {profile.discipline && (
              <div className="flex items-start gap-3">
                <IdCard size={18} strokeWidth={1.75} className="mt-0.5 flex-none text-[#2559D6]" aria-hidden="true" />
                <div>
                  <dt className="text-xs text-[#68758A]">{ar ? "التخصص" : "Discipline"}</dt>
                  <dd className="text-sm font-semibold text-[#0B172A]">{profile.discipline}</dd>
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
            {profile.levelsTaught && profile.levelsTaught.length > 0 && (
              <div>
                <dt className="text-xs text-[#68758A]">{ar ? "المستويات المُدرَّسة" : "Niveaux enseignés"}</dt>
                <dd className="text-sm font-semibold text-[#0B172A]">{profile.levelsTaught.join(", ")}</dd>
              </div>
            )}
            {profile.professionalInstitution && (
              <div>
                <dt className="text-xs text-[#68758A]">{ar ? "المؤسسة أو الهيئة الموظِّفة" : "Établissement / Employeur"}</dt>
                <dd className="text-sm font-semibold text-[#0B172A]">{profile.professionalInstitution}</dd>
              </div>
            )}
          </dl>
        </PersonaPanel>
      )}
    </div>
  );
}
