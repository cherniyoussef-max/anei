import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, BookOpen, Building2, Contact, GraduationCap, ShieldCheck, Users } from "lucide-react";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona, requireOrgMembership } from "@/server/auth/session";
import { organizationRoleAtLeast, type OrganizationRole } from "@/modules/relationships/domain/permissions";
import { getOrganizationMembersWithUsers } from "@/server/queries/organizations";
import { listCohorts } from "@/server/queries/cohorts";
import { listCrmPipelines, searchCrmContacts } from "@/server/queries/crm";
import { listTeacherAssignments } from "@/server/queries/teacher-assignments";
import { LearnerEmptyState } from "@/components/student/LearnerPages";
import { PersonaMetricCard, PersonaPanel, PersonaRow } from "@/modules/personas/components/PersonaPages";

export const dynamic = "force-dynamic";

export default async function OrganizationTenantPage({
  params,
}: {
  params: Promise<{ locale: string; orgId: string }>;
}) {
  const { locale, orgId } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  await requireActivePersona(locale, "ORGANIZATION");
  const { membership, organization } = await requireOrgMembership(locale, orgId, "VIEWER");

  const role = membership.role as OrganizationRole;
  const canSeeStaffViews = organizationRoleAtLeast(role, "STAFF");
  const canSeeManagerViews = organizationRoleAtLeast(role, "MANAGER");

  const [cohorts, members, crmContacts, pipelines, teacherAssignments] = await Promise.all([
    listCohorts(organization.id),
    canSeeStaffViews ? getOrganizationMembersWithUsers(organization.id) : Promise.resolve([]),
    canSeeStaffViews ? searchCrmContacts({ organizationId: organization.id, pageSize: 10 }) : Promise.resolve(null),
    canSeeStaffViews ? listCrmPipelines(organization.id) : Promise.resolve([]),
    canSeeManagerViews ? listTeacherAssignments(organization.id) : Promise.resolve([]),
  ]);

  const BackIcon = ar ? ArrowRight : ArrowLeft;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-[#0056D2]">
              {ar ? "مساحة المؤسسة" : "Espace organisation"}
            </span>
            <span className="rounded-full bg-[#F0F6FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#0056D2]">
              {ar ? "الدور:" : "Rôle :"} {membership.role}
            </span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">
            {organization.name}
          </h1>
          <p className="mt-1 text-sm text-[#64748B]" dir="ltr">
            @{organization.slug}
          </p>
        </div>

        <Link
          href={`/${locale}/organization`}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#0F172A] transition-colors hover:border-[#0056D2] hover:text-[#0056D2]"
        >
          <BackIcon size={16} aria-hidden="true" />
          <span>{ar ? "كل المؤسسات" : "Toutes mes organisations"}</span>
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <PersonaMetricCard
          icon={BookOpen}
          tone="navy"
          label={ar ? "المجموعات" : "Cohortes"}
          value={cohorts.length}
        />
        {canSeeStaffViews && (
          <>
            <PersonaMetricCard
              icon={Users}
              tone="gold"
              label={ar ? "الأعضاء النشطون" : "Membres actifs"}
              value={members.length}
            />
            <PersonaMetricCard
              icon={Contact}
              tone="cream"
              label={ar ? "جهات الاتصال CRM" : "Contacts CRM"}
              value={crmContacts?.total ?? 0}
              sub={`${pipelines.length} ${ar ? "مسارات" : "pipelines"}`}
            />
          </>
        )}
        {canSeeManagerViews && (
          <PersonaMetricCard
            icon={GraduationCap}
            tone="blue"
            label={ar ? "تكليفات المكوّنين" : "Affectations formateurs"}
            value={teacherAssignments.length}
          />
        )}
      </div>

      {!canSeeStaffViews && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-[#BFDBFE] bg-[#F0F6FF] p-4 text-sm text-[#1E3A8A]"
        >
          <ShieldCheck size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-[#0056D2]" />
          <p>
            {ar
              ? "دورك الحالي (VIEWER) يتيح الاطلاع على ملخص المجموعات فقط دون عرض بيانات الأعضاء أو جهات الاتصال."
              : "Votre rôle actuel (VIEWER) autorise uniquement la consultation des cohortes, sans accès aux membres ni aux contacts CRM."}
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className={canSeeStaffViews ? "lg:col-span-6" : "lg:col-span-12"}>
          <PersonaPanel title={ar ? "مجموعات المؤسسة" : "Cohortes de l'organisation"}>
            {cohorts.length === 0 ? (
              <LearnerEmptyState
                icon={BookOpen}
                title={ar ? "لا توجد مجموعة مسجلة" : "Aucune cohorte enregistrée"}
                body={ar
                  ? "ستظهر المجموعات المرتبطة بهذه المؤسسة هنا فور إنشائها."
                  : "Les cohortes rattachées à cette organisation apparaîtront ici."}
              />
            ) : (
              <ul>
                {cohorts.map(({ cohort, course }) => (
                  <PersonaRow
                    key={cohort.id}
                    icon={BookOpen}
                    title={cohort.name}
                    meta={ar ? course.titleAr : course.titleFr}
                    trailing={
                      <span className="rounded-full bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-0.5 text-[11px] font-semibold text-[#475569]">
                        {cohort.status}
                      </span>
                    }
                  />
                ))}
              </ul>
            )}
          </PersonaPanel>
        </div>

        {canSeeStaffViews && (
          <div className="lg:col-span-6 space-y-6">
            <PersonaPanel title={ar ? "أعضاء المؤسسة" : "Membres de l'organisation"}>
              {members.length === 0 ? (
                <LearnerEmptyState
                  icon={Users}
                  title={ar ? "لا يوجد أعضاء" : "Aucun membre actif"}
                  body={ar ? "لا يوجد أعضاء نشطون في هذه المؤسسة حاليًا." : "Aucun membre actif trouvé pour cette organisation."}
                />
              ) : (
                <ul>
                  {members.map(({ membership: m, memberUser }) => (
                    <PersonaRow
                      key={m.id}
                      icon={Building2}
                      title={memberUser.name ?? memberUser.email}
                      meta={<span dir="ltr">{memberUser.email}</span>}
                      trailing={
                        <span className="rounded-full bg-[#F0F6FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#0056D2]">
                          {m.role}
                        </span>
                      }
                    />
                  ))}
                </ul>
              )}
            </PersonaPanel>

            <PersonaPanel title={ar ? "أحدث جهات الاتصال CRM" : "Contacts CRM récents"}>
              {!crmContacts || crmContacts.items.length === 0 ? (
                <LearnerEmptyState
                  icon={Contact}
                  title={ar ? "لا توجد جهات اتصال بعد" : "Aucun contact CRM pour le moment"}
                  body={ar ? "سيتم عرض جهات الاتصال المسجلة لهذه المؤسسة هنا." : "Les contacts enregistrés pour cette organisation s'afficheront ici."}
                />
              ) : (
                <ul>
                  {crmContacts.items.map((contact) => (
                    <PersonaRow
                      key={contact.id}
                      icon={Contact}
                      title={`${contact.firstName} ${contact.lastName}`}
                      meta={<span dir="ltr">{contact.email ?? contact.phone ?? "—"}</span>}
                      trailing={
                        <span className="rounded-full bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-0.5 text-[11px] font-semibold text-[#475569]">
                          {contact.status}
                        </span>
                      }
                    />
                  ))}
                </ul>
              )}
            </PersonaPanel>

            {canSeeManagerViews && (
              <PersonaPanel title={ar ? "المدرّسون المكلّفون" : "Formateurs affectés"}>
                {teacherAssignments.length === 0 ? (
                  <LearnerEmptyState
                    icon={GraduationCap}
                    title={ar ? "لا توجد تكليفات بعد" : "Aucune affectation formateur"}
                    body={ar ? "ستظهر تكليفات الدورات للمكوّنين هنا." : "Les affectations de formateurs aux cours apparaîtront ici."}
                  />
                ) : (
                  <ul>
                    {teacherAssignments.map(({ assignment, course }) => (
                      <PersonaRow
                        key={assignment.id}
                        icon={GraduationCap}
                        title={ar ? course.titleAr : course.titleFr}
                        meta={`${ar ? "الحالة:" : "Statut :"} ${assignment.status}`}
                      />
                    ))}
                  </ul>
                )}
              </PersonaPanel>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
