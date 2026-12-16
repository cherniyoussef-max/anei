import Link from "next/link";
import { notFound } from "next/navigation";
import { Users, BookOpen, ArrowUpRight, Building2 } from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";
import { isLocale } from "@/lib/i18n";
import { requireOrganizationAccess } from "@/server/auth/session";
import { getOrganizationMembers } from "@/server/queries/organizations";
import { listCohorts } from "@/server/queries/cohorts";
import { organizationRoleAtLeast } from "@/modules/relationships/domain/permissions";
import { LearnerEmptyState } from "@/components/student/LearnerPages";
import { PersonaMetricCard, PersonaPanel, PersonaPrimaryActionCard, PersonaRow } from "@/modules/personas/components/PersonaPages";

export default async function OrganizationPortalPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const { session, memberships, hasOrganizationPersona } = await requireOrganizationAccess(locale);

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

  const firstOrg = orgDetails[0]?.organization;
  const primaryAction = firstOrg
    ? { href: `/${locale}/organization/${firstOrg.id}`, label: ar ? "فتح فضاء المؤسسة" : "Ouvrir l'espace établissement" }
    : hasOrganizationPersona
      ? { href: `/${locale}/organization/partenariat`, label: ar ? "فتح فضاء الشراكة" : "Ouvrir l'espace partenariat" }
      : { href: `/${locale}/contact?type=school`, label: ar ? "التواصل مع الفريق" : "Contacter l'équipe ANEI" };
  const secondaryAction =
    firstOrg && hasOrganizationPersona
      ? { href: `/${locale}/organization/partenariat`, label: ar ? "فضاء الشراكة" : "Espace partenariat" }
      : undefined;

  return (
    <div className="space-y-6">
      <div>
        <span className="text-xs font-bold uppercase tracking-wider text-[#0056D2]">{ar ? "مساحة المؤسسة" : "Espace organisation"}</span>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">{ar ? `مرحبًا، ${session.user.name}` : `Bonjour, ${session.user.name}`}</h1>
        <p className="mt-1 text-sm text-[#64748B]">{ar ? "نظرة عامة على مؤسساتك وفق دورك في كل منها." : "Vue d'ensemble de vos organisations, selon votre rôle dans chacune."}</p>
      </div>

      <PersonaPrimaryActionCard
        icon={Building2}
        eyebrow={ar ? "الإجراء ذو الأولوية" : "Action prioritaire"}
        title={
          firstOrg
            ? ar
              ? "إدارة مؤسستك ومتابعة الفرق"
              : "Accéder à l'espace de votre organisation"
            : ar
              ? "إدارة شراكة مؤسستك مع ANEI"
              : "Piloter votre partenariat établissement ANEI"
        }
        description={
          firstOrg
            ? ar
              ? "تابع المجموعات، الأعضاء المصرّح لهم، وجهات الاتصال المرتبطة بدورك في المؤسسة."
              : "Consultez vos cohortes, les membres autorisés et le suivi opérationnel selon votre rôle."
            : ar
              ? "أرسل طلبات التدخل والتكوين وتابع التقييم الذاتي للشمول من فضاء الشراكة."
              : "Soumettez des demandes d'intervention, suivez vos rendez-vous et complétez l'auto-évaluation d'inclusion."
        }
        primaryAction={primaryAction}
        secondaryAction={secondaryAction}
      />

      {orgDetails.length === 0 ? (
        <PersonaPanel title={ar ? "المؤسسات" : "Organisations"}>
          <LearnerEmptyState
            icon={Users}
            title={ar ? "لا توجد مؤسسة مرتبطة بعد" : "Aucune organisation rattachée pour le moment"}
            body={
              hasOrganizationPersona
                ? ar
                  ? "يمكنك متابعة طلبات التدخل والاتفاقية من فضاء الشراكة."
                  : "Utilisez l'espace partenariat pour gérer vos demandes d'intervention et votre évaluation d'inclusion."
                : ar
                  ? "لا توجد بيانات تشغيلية متاحة بعد لهذه المؤسسة."
                  : "Aucune donnée opérationnelle n'est encore disponible pour cette organisation."
            }
            action={
              hasOrganizationPersona
                ? { href: `/${locale}/organization/partenariat`, label: ar ? "فتح فضاء الشراكة" : "Ouvrir le partenariat" }
                : { href: `/${locale}/contact?type=school`, label: ar ? "التواصل مع ANEI" : "Contacter ANEI" }
            }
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
                  <DirectionalIcon icon={ArrowUpRight} size={14} aria-hidden="true" />
                </Link>
              </div>
            }
          >
            <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {canSeeRoster && <PersonaMetricCard icon={Users} tone="navy" label={ar ? "الأعضاء" : "Membres"} value={members.length} />}
              <PersonaMetricCard icon={BookOpen} tone="gold" label={ar ? "المجموعات" : "Cohortes"} value={cohorts.length} />
            </div>

            {cohorts.length === 0 ? (
              <LearnerEmptyState
                icon={BookOpen}
                title={ar ? "لا توجد مجموعة مسجلة بعد" : "Aucune cohorte pour le moment"}
                body={ar ? "افتح مساحة المؤسسة لمتابعة الأعضاء والمستجدات." : "Ouvrez l'espace de l'organisation pour consulter les membres et le suivi."}
                action={{ href: `/${locale}/organization/${organization.id}`, label: ar ? "فتح المساحة" : "Ouvrir l'espace" }}
              />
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
