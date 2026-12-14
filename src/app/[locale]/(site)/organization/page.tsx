import Link from "next/link";
import { notFound } from "next/navigation";
import { Users, BookOpen, ArrowUpRight } from "lucide-react";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { getUserOrganizationMemberships, getOrganizationMembers } from "@/server/queries/organizations";
import { listCohorts } from "@/server/queries/cohorts";
import { organizationRoleAtLeast } from "@/modules/relationships/domain/permissions";
import { LearnerEmptyState } from "@/components/student/LearnerPages";
import { PersonaMetricCard, PersonaPanel, PersonaRow } from "@/modules/personas/components/PersonaPages";

export default async function OrganizationPortalPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await requireActivePersona(locale, "ORGANIZATION");
  const memberships = await getUserOrganizationMemberships(session.user.id);

  const orgDetails = await Promise.all(
    memberships.map(async ({ membership, organization }) => {
      const canSeeRoster = organizationRoleAtLeast(membership.role as "OWNER" | "MANAGER" | "STAFF" | "VIEWER", "STAFF");
      const [members, cohorts] = await Promise.all([
        canSeeRoster ? getOrganizationMembers(organization.id) : Promise.resolve([]),
        listCohorts(organization.id),
      ]);
      return { membership, organization, members, cohorts, canSeeRoster };
    }),
  );

  return (
    <div className="space-y-6">
      <div>
        <span className="text-xs font-bold uppercase tracking-wider text-[#0056D2]">{ar ? "مساحة المؤسسة" : "Espace organisation"}</span>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">{ar ? `مرحبًا، ${session.user.name}` : `Bonjour, ${session.user.name}`}</h1>
        <p className="mt-1 text-sm text-[#64748B]">{ar ? "نظرة عامة على مؤسساتك وفق دورك في كل منها." : "Vue d'ensemble de vos organisations, selon votre rôle dans chacune."}</p>
      </div>

      {orgDetails.length === 0 ? (
        <PersonaPanel title={ar ? "المؤسسات" : "Organisations"}>
          <LearnerEmptyState
            icon={Users}
            title={ar ? "لا توجد بيانات بعد" : "Aucune donnée pour le moment"}
            body={ar ? "لا توجد بيانات تشغيلية متاحة بعد لهذه المؤسسة." : "Aucune donnée opérationnelle n'est encore disponible pour cette organisation."}
          />
        </PersonaPanel>
      ) : (
        orgDetails.map(({ membership, organization, members, cohorts, canSeeRoster }) => (
          <PersonaPanel
            key={membership.id}
            title={organization.name}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-1 text-xs font-semibold text-[#475569]">
                  {ar ? "دوري" : "Mon rôle"} · {membership.role}
                </span>
                <Link
                  href={`/${locale}/organization/${organization.id}`}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#0056D2] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#00419E]"
                >
                  <span>{ar ? "فتح المساحة" : "Ouvrir l'espace"}</span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
              </div>
            }
          >
            <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {canSeeRoster && <PersonaMetricCard icon={Users} tone="navy" label={ar ? "الأعضاء" : "Membres"} value={members.length} />}
              <PersonaMetricCard icon={BookOpen} tone="gold" label={ar ? "المجموعات" : "Cohortes"} value={cohorts.length} />
            </div>

            {cohorts.length === 0 ? (
              <LearnerEmptyState icon={BookOpen} title={ar ? "لا توجد بيانات بعد" : "Aucune donnée pour le moment"} body={ar ? "لا توجد بيانات تشغيلية متاحة بعد لهذه المؤسسة." : "Aucune donnée opérationnelle n'est encore disponible pour cette organisation."} />
            ) : (
              <ul>
                {cohorts.slice(0, 5).map(({ cohort, course }) => (
                  <PersonaRow key={cohort.id} icon={BookOpen} title={cohort.name} meta={ar ? course.titleAr : course.titleFr} />
                ))}
              </ul>
            )}
          </PersonaPanel>
        ))
      )}
    </div>
  );
}
