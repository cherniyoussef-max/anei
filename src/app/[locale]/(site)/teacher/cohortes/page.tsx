import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, BookOpen, GraduationCap, Users } from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { getAssignedCohortsWithRosterForTeacher } from "@/server/queries/teacher-assignments";
import { LearnerEmptyState } from "@/components/student/LearnerPages";
import { PersonaMetricCard, PersonaPanel, PersonaRow } from "@/modules/personas/components/PersonaPages";

export const dynamic = "force-dynamic";

const cohortStatusLabel = {
  fr: {
    DRAFT: "Brouillon",
    ACTIVE: "Active",
    CLOSED: "Clôturée",
    ARCHIVED: "Archivée",
  },
  ar: {
    DRAFT: "مسودة",
    ACTIVE: "نشطة",
    CLOSED: "مغلقة",
    ARCHIVED: "مؤرشفة",
  },
} as const;

export default async function TeacherCohortsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await requireActivePersona(locale, "TEACHER");
  const cohorts = await getAssignedCohortsWithRosterForTeacher(session.user.id);
  const totalLearners = cohorts.reduce((sum, item) => sum + item.learners.length, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-[#0056D2]">
            {ar ? "مساحة المكوّن" : "Espace formateur"}
          </span>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">
            {ar ? "المجموعات والمتعلمون" : "Mes cohortes & apprenants"}
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            {ar
              ? "عرض المجموعات وقوائم المتعلمين المرتبطة حصريًا بالدورات المسندة إليك."
              : "Groupes et apprenants rattachés exclusivement aux cours qui vous sont attribués."}
          </p>
        </div>
        <Link
          href={`/${locale}/teacher`}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#0F172A] transition-colors hover:border-[#0056D2] hover:text-[#0056D2]"
        >
          <DirectionalIcon icon={ArrowLeft} size={16} />
          <span>{ar ? "العودة إلى النظرة العامة" : "Retour à l'aperçu"}</span>
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <PersonaMetricCard
          icon={BookOpen}
          tone="navy"
          label={ar ? "المجموعات المسندة" : "Cohortes attribuées"}
          value={cohorts.length}
        />
        <PersonaMetricCard
          icon={Users}
          tone="gold"
          label={ar ? "المتعلمون في مجموعاتك" : "Apprenants dans vos cohortes"}
          value={totalLearners}
        />
      </div>

      {cohorts.length === 0 ? (
        <PersonaPanel title={ar ? "المجموعات" : "Cohortes"}>
          <LearnerEmptyState
            icon={BookOpen}
            title={ar ? "لا توجد مجموعة مسندة بعد" : "Aucune cohorte attribuée pour le moment"}
            body={ar
              ? "ستظهر هنا المجموعات وقوائم المتعلمين بمجرد ربطها بدوراتك المسندة."
              : "Les cohortes associées à vos cours attribués apparaîtront ici dès leur mise en place."}
          />
        </PersonaPanel>
      ) : (
        <div className="space-y-6">
          {cohorts.map(({ cohort, course, learners }) => {
            const statusText =
              cohortStatusLabel[ar ? "ar" : "fr"][cohort.status as keyof typeof cohortStatusLabel.fr] ?? cohort.status;
            const capacityText = cohort.capacity
              ? `${learners.length} / ${cohort.capacity}`
              : `${learners.length}`;

            return (
              <PersonaPanel
                key={cohort.id}
                title={cohort.name}
                action={
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                    <span className="rounded-full bg-[#F0F6FF] px-2.5 py-1 text-[#0056D2]">
                      {statusText}
                    </span>
                    <span className="rounded-full bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-1 text-[#475569]" dir="ltr">
                      {capacityText}
                    </span>
                  </div>
                }
              >
                <p className="mb-4 text-xs font-medium text-[#64748B]">
                  {ar ? "الدورة:" : "Cours :"}{" "}
                  <strong className="font-semibold text-[#0F172A]">{ar ? course.titleAr : course.titleFr}</strong>
                </p>

                {learners.length === 0 ? (
                  <LearnerEmptyState
                    icon={GraduationCap}
                    title={ar ? "لا يوجد متعلم مسجّل في هذه المجموعة" : "Aucun apprenant inscrit dans cette cohorte"}
                    body={ar
                      ? "لم يتم تسجيل أي متعلم في هذه المجموعة حتى الآن."
                      : "Aucun apprenant n'est encore rattaché à cette cohorte."}
                  />
                ) : (
                  <>
                    <ul className="md:hidden">
                      {learners.map((learner) => (
                        <PersonaRow
                          key={learner.membershipId}
                          icon={GraduationCap}
                          title={learner.studentName}
                          meta={learner.studentEmail}
                          trailing={
                            <span className="rounded-full bg-[#ECFDF5] px-2.5 py-1 text-[11px] font-semibold text-[#047857]">
                              {learner.enrollmentStatus}
                            </span>
                          }
                        />
                      ))}
                    </ul>

                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full border-collapse text-start text-sm">
                        <thead>
                          <tr className="border-b border-[#E2E8F0] text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                            <th className="py-2.5 pe-4 text-start">{ar ? "المتعلم" : "Apprenant"}</th>
                            <th className="py-2.5 pe-4 text-start">{ar ? "البريد الإلكتروني" : "E-mail"}</th>
                            <th className="py-2.5 text-end">{ar ? "حالة التسجيل" : "Statut"}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {learners.map((learner) => (
                            <tr key={learner.membershipId} className="border-b border-[#F1F5F9] last:border-b-0">
                              <td className="py-3 pe-4 font-semibold text-[#0F172A]">{learner.studentName}</td>
                              <td className="py-3 pe-4 text-[#475569]" dir="ltr">{learner.studentEmail}</td>
                              <td className="py-3 text-end">
                                <span className="inline-flex rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-xs font-semibold text-[#047857]">
                                  {learner.enrollmentStatus}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </PersonaPanel>
            );
          })}
        </div>
      )}
    </div>
  );
}
