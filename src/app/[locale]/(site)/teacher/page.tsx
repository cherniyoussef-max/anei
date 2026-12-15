import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, BookOpen, Users, GraduationCap, CalendarDays, IdCard } from "lucide-react";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { getAssignedCoursesForTeacher, getAssignedLearnerCountForTeacher, getCohortCountForTeacher } from "@/server/queries/teacher-assignments";
import { getUpcomingAppointmentsForAssignee } from "@/server/queries/appointments";
import { getTeacherProfileForUser } from "@/server/services/persona-profiles";
import { LearnerEmptyState } from "@/components/student/LearnerPages";
import { DirectionalIcon } from "@/components/ui/Icon";
import { PersonaMetricCard, PersonaPanel, PersonaPrimaryActionCard, PersonaRow } from "@/modules/personas/components/PersonaPages";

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

  const primaryAction = cohortCount > 0
    ? { href: `/${locale}/teacher/cohortes`, label: ar ? "عرض المجموعات" : "Voir mes cohortes" }
    : { href: `/${locale}/teacher/classe-inclusive`, label: ar ? "فتح قسمي الدامج" : "Ouvrir ma classe inclusive" };
  const secondaryAction = cohortCount > 0
    ? { href: `/${locale}/teacher/classe-inclusive`, label: ar ? "القسم الدامج" : "Ma classe inclusive" }
    : { href: `/${locale}/teacher/assistant`, label: ar ? "المستشار البيداغوجي" : "Conseiller IA" };

  return (
    <div className="space-y-6">
      <div>
        <span className="text-xs font-bold uppercase tracking-wider text-[#0056D2]">{ar ? "مساحة المكوّن" : "Espace formateur"}</span>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">{ar ? `مرحبًا، ${session.user.name}` : `Bonjour, ${session.user.name}`}</h1>
        <p className="mt-1 text-sm text-[#64748B]">{ar ? "نظرة عامة على دوراتك والمتعلمين الموكلين إليك." : "Vue d'ensemble de vos cours attribués et des apprenants dans votre périmètre."}</p>
      </div>

      <PersonaPrimaryActionCard
        icon={cohortCount > 0 ? Users : BookOpen}
        eyebrow={ar ? "الإجراء ذو الأولوية" : "Action prioritaire"}
        title={
          cohortCount > 0
            ? ar
              ? `متابعة ${cohortCount} مجموعة و${learnerCount} متعلّم`
              : `Suivre ${cohortCount} cohorte(s) et ${learnerCount} apprenant(s)`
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

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <PersonaMetricCard icon={BookOpen} tone="navy" label={ar ? "الدورات المسندة" : "Cours attribués"} value={assignedCourses.length} />
        <PersonaMetricCard icon={Users} tone="gold" label={ar ? "المجموعات" : "Cohortes"} value={cohortCount} />
        <PersonaMetricCard icon={GraduationCap} tone="cream" label={ar ? "المتعلمون المصرَّح بهم" : "Apprenants autorisés"} value={learnerCount} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <PersonaPanel
            title={ar ? "دوراتي" : "Mes cours"}
            action={
              assignedCourses.length > 0 ? (
                <Link href={`/${locale}/teacher/cohortes`} className="inline-flex items-center gap-1 text-xs font-semibold text-[#0056D2] hover:underline">
                  <span>{ar ? "عرض المجموعات" : "Voir les cohortes"}</span>
                  <DirectionalIcon icon={ArrowRight} size={13} aria-hidden="true" />
                </Link>
              ) : undefined
            }
          >
            {assignedCourses.length === 0 ? (
              <LearnerEmptyState
                icon={BookOpen}
                title={ar ? "لا توجد دورة مسندة بعد" : "Aucun cours attribué pour le moment"}
                body={ar
                  ? "لا توجد دورة مسندة إليك بعد. يمكنك البدء بتجهيز قسمك الدامج أو استشارة المساعد البيداغوجي."
                  : "Vos cours et groupes apparaîtront ici dès qu'une affectation sera effectuée. Préparez déjà vos supports dans Ma classe inclusive."}
                action={{ href: `/${locale}/teacher/classe-inclusive`, label: ar ? "فتح قسمي الدامج" : "Ouvrir ma classe inclusive" }}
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
                        className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 text-xs font-semibold text-[#0056D2] hover:border-[#0056D2] hover:bg-[#F0F6FF]"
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
              <LearnerEmptyState
                icon={CalendarDays}
                title={ar ? "لا يوجد موعد قريب" : "Aucun rendez-vous à venir"}
                body={ar ? "ستظهر هنا مواعيد المتابعة المبرمجة مع المتعلمين." : "Vos prochains rendez-vous de suivi apparaîtront ici."}
                action={{ href: `/${locale}/teacher/assistant`, label: ar ? "استشارة المساعد البيداغوجي" : "Consulter le conseiller IA" }}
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

      {profile && (profile.discipline || profile.qualification || profile.experienceYears != null || profile.professionalInstitution || (profile.levelsTaught?.length ?? 0) > 0) && (
        <PersonaPanel title={ar ? "ملفي المهني" : "Profil professionnel"}>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {profile.discipline && (
              <div className="flex items-start gap-3">
                <IdCard size={18} strokeWidth={1.75} className="mt-0.5 flex-none text-[#0056D2]" />
                <div><dt className="text-xs text-[#64748B]">{ar ? "التخصص" : "Discipline"}</dt><dd className="text-sm font-semibold text-[#0F172A]">{profile.discipline}</dd></div>
              </div>
            )}
            {profile.qualification && (
              <div><dt className="text-xs text-[#64748B]">{ar ? "المؤهل" : "Qualification"}</dt><dd className="text-sm font-semibold text-[#0F172A]">{profile.qualification}</dd></div>
            )}
            {profile.experienceYears != null && (
              <div><dt className="text-xs text-[#64748B]">{ar ? "سنوات الخبرة" : "Expérience"}</dt><dd className="text-sm font-semibold text-[#0F172A]">{profile.experienceYears}</dd></div>
            )}
            {profile.levelsTaught && profile.levelsTaught.length > 0 && (
              <div><dt className="text-xs text-[#64748B]">{ar ? "المستويات المُدرَّسة" : "Niveaux enseignés"}</dt><dd className="text-sm font-semibold text-[#0F172A]">{profile.levelsTaught.join(", ")}</dd></div>
            )}
            {profile.professionalInstitution && (
              <div><dt className="text-xs text-[#64748B]">{ar ? "المؤسسة أو الهيئة الموظِّفة" : "Établissement / Employeur"}</dt><dd className="text-sm font-semibold text-[#0F172A]">{profile.professionalInstitution}</dd></div>
            )}
          </dl>
        </PersonaPanel>
      )}
    </div>
  );
}
