import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import {
  analyticsFilterQuerySchema,
  analyticsOrgListQuerySchema,
  resolveAnalyticsWindow,
} from "@/modules/analytics/domain/filters";
import {
  authorizeAdminAnalyticsAccess,
  getDefaultAuthorizedAnalyticsOrganizationId,
  listAuthorizedAnalyticsOrganizations,
} from "@/server/services/admin-analytics-auth";
import { getCrossDomainAnalyticsOverview } from "@/server/queries/admin-cross-domain-analytics";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminAnalyticsFilterBar } from "@/modules/admin/components/AdminAnalyticsFilterBar";
import { AdminCrossDomainAnalyticsView } from "@/modules/admin/components/AdminCrossDomainAnalyticsView";

export const dynamic = "force-dynamic";

function firstString(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : Array.isArray(value) ? value[0] : undefined;
}

export default async function AdminCrossDomainAnalyticsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const session = await requireAdminPermission(locale, "overview.read");
  const ar = locale === "ar";
  const platformRole = String(session.user.role);
  const isSuperAdmin = platformRole === "SUPER_ADMIN";

  const sp = await searchParams;
  const rawOrg = firstString(sp.organizationId)?.trim();
  const rawPeriod = firstString(sp.period);
  const rawFrom = firstString(sp.from);
  const rawTo = firstString(sp.to);
  const rawTz = firstString(sp.timezone);
  const rawStagePage = firstString(sp.stagePage);
  const rawOrgPage = firstString(sp.orgPage);
  const rawOrgQ = firstString(sp.orgQ);

  if (!isSuperAdmin && rawOrg === "all") {
    notFound();
  }

  const orgListQueryParse = analyticsOrgListQuerySchema.safeParse({
    ...(rawOrgPage !== undefined ? { orgPage: rawOrgPage } : {}),
    ...(rawOrgQ !== undefined ? { orgQ: rawOrgQ } : {}),
  });
  const orgPageNum = orgListQueryParse.success ? orgListQueryParse.data.orgPage : 1;
  const orgSearchQuery = orgListQueryParse.success ? (orgListQueryParse.data.orgQ ?? "") : "";

  let authorizedOrgsPage;
  let defaultOrgId: string | null = null;
  try {
    [authorizedOrgsPage, defaultOrgId] = await Promise.all([
      listAuthorizedAnalyticsOrganizations({
        userId: session.user.id,
        platformRole,
        adminStaffRoles: session.adminStaffRoles,
        search: orgSearchQuery,
        page: orgPageNum,
      }),
      !isSuperAdmin && !rawOrg
        ? getDefaultAuthorizedAnalyticsOrganizationId({
            userId: session.user.id,
            platformRole,
            adminStaffRoles: session.adminStaffRoles,
          })
        : Promise.resolve(null),
    ]);
  } catch {
    return (
      <>
        <AdminPageHeader
          locale={locale}
          eyebrow={ar ? "تحليلات شاملة" : "Analytics inter-domaines"}
          title={ar ? "التحليلات المؤسسية" : "Analytics & Pilotage"}
        />
        <div
          role="alert"
          className="rounded-[10px] border border-[#B91C1C]/30 bg-red-50 p-4 text-sm text-[#B91C1C]"
        >
          <strong>
            {ar
              ? "تعذر تحميل بيانات المؤسسات حالياً."
              : "Impossible de charger le périmètre d’analyse pour le moment."}
          </strong>
        </div>
      </>
    );
  }

  if (!isSuperAdmin && !rawOrg && !defaultOrgId) {
    return (
      <>
        <AdminPageHeader
          locale={locale}
          eyebrow={ar ? "تحليلات شاملة" : "Analytics inter-domaines"}
          title={ar ? "التحليلات المؤسسية" : "Analytics & Pilotage"}
          description={
            ar
              ? "متابعة شاملة لمسار القبول وإتمام الدورات واستخدام المؤسسة من البيانات المباشرة."
              : "Suivi consolidé de l’entonnoir, de l’achèvement des cohortes et de l’usage organisationnel."
          }
        />
        <div className="rounded-[10px] border border-[#DFE5EE] bg-white p-6 space-y-2">
          <h2 className="text-base font-bold text-[#0B172A]">
            {ar ? "لا توجد مؤسسة مخوّلة لهذا الحساب" : "Aucune organisation autorisée pour ce compte"}
          </h2>
          <p className="text-sm text-[#68758A]">
            {ar
              ? "عرض التحليلات يتطلب عضوية نشطة بدور موظف أو مدير أو مالك داخل مؤسسة نشطة."
              : "L’accès aux analyses exige une adhésion ACTIVE (STAFF, MANAGER ou OWNER) au sein d’une organisation active."}
          </p>
        </div>
      </>
    );
  }

  const effectiveOrgParam = rawOrg || (isSuperAdmin ? "all" : defaultOrgId!);
  const candidateInput = {
    organizationId: effectiveOrgParam,
    ...(rawPeriod !== undefined ? { period: rawPeriod } : {}),
    ...(rawFrom !== undefined ? { from: rawFrom } : {}),
    ...(rawTo !== undefined ? { to: rawTo } : {}),
    ...(rawTz !== undefined ? { timezone: rawTz } : {}),
    ...(rawStagePage !== undefined ? { stagePage: rawStagePage } : {}),
    ...(rawOrgPage !== undefined ? { orgPage: rawOrgPage } : {}),
    ...(rawOrgQ !== undefined ? { orgQ: rawOrgQ } : {}),
  };

  const parsedFilter = analyticsFilterQuerySchema.safeParse(candidateInput);
  const fallbackFilter = analyticsFilterQuerySchema.parse({
    organizationId: isSuperAdmin ? "all" : (rawOrg || defaultOrgId!),
    period: "30d",
    timezone: "Africa/Tunis",
  });

  const activeFilter = parsedFilter.success ? parsedFilter.data : fallbackFilter;
  const auth = await authorizeAdminAnalyticsAccess({
    userId: session.user.id,
    platformRole,
    adminStaffRoles: session.adminStaffRoles,
    requestedOrganizationId: activeFilter.organizationId,
  });

  if (!auth.allowed) {
    notFound();
  }

  const window = resolveAnalyticsWindow(activeFilter);

  let data: Awaited<ReturnType<typeof getCrossDomainAnalyticsOverview>> | null = null;
  let loadFailed = false;
  try {
    data = await getCrossDomainAnalyticsOverview(
      { scope: auth.scope, organizationId: auth.organizationId },
      window,
      { stagePage: activeFilter.stagePage },
    );
  } catch {
    loadFailed = true;
  }

  const selectedOrgValue = auth.scope === "global" ? "all" : auth.organizationId;
  const selectedOrgSummary =
    auth.scope === "organization"
      ? { id: auth.organizationId, name: auth.organizationName, status: auth.organizationStatus }
      : null;

  return (
    <>
      <AdminPageHeader
        locale={locale}
        eyebrow={
          auth.scope === "organization"
            ? auth.organizationName
            : ar
              ? "نطاق المنصة العام"
              : "Périmètre global"
        }
        title={ar ? "التحليلات الشاملة للمؤسسات" : "Analytics inter-domaines"}
        description={
          ar
            ? "مؤشرات حقيقية ومحدّثة لمسار القبول وإتمام الدورات ونشاط المؤسسات حسب الفترات الزمنية."
            : "Indicateurs consolidés par organisation pour le suivi des admissions, la réussite des cohortes et l’activité des établissements."
        }
        actions={
          <Link
            href={`/${locale}/admin`}
            className="inline-flex min-h-[44px] items-center rounded-[8px] border border-[#C9D2DF] bg-white px-3.5 py-2 text-xs font-semibold text-[#2D3A4F] hover:border-[var(--admin-primary,#082D55)] hover:text-[var(--admin-primary,#082D55)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--admin-primary,#082D55)]"
          >
            {ar ? "العودة إلى النظرة العامة" : "Retour vue d’ensemble"}
          </Link>
        }
      />

      {!parsedFilter.success ? (
        <div
          role="alert"
          className="mb-4 rounded-[10px] border border-[#B45309]/40 bg-amber-50 px-4 py-3 text-xs font-medium text-[#B45309]"
        >
          {ar
            ? "معاملات التصفية غير صالحة؛ تم اعتماد آخر 30 يومًا بتوقيت تونس بشكل آمن."
            : "Paramètres de filtre invalides ; retour automatique sur les 30 derniers jours (heure de Tunis)."}
        </div>
      ) : null}

      <AdminAnalyticsFilterBar
        locale={locale}
        isSuperAdmin={isSuperAdmin}
        authorizedOrganizations={authorizedOrgsPage}
        selectedOrganization={selectedOrgSummary}
        selectedOrganizationValue={selectedOrgValue}
        period={window.period}
        fromDate={window.fromDate}
        toDate={window.toDate}
        timezone={window.timezone}
      />

      {loadFailed || !data ? (
        <div
          role="alert"
          className="rounded-[10px] border border-[#B91C1C]/30 bg-red-50 p-5 space-y-2 text-sm text-[#B91C1C]"
        >
          <strong className="block">
            {ar
              ? "تعذر حساب التحليلات حالياً."
              : "Impossible de calculer les indicateurs analytiques pour le moment."}
          </strong>
          <p className="text-xs text-[#2D3A4F]">
            {ar
              ? "لا يتم عرض أي أرقام تقديرية. يرجى المحاولة مجددًا بعد التحقق من الاتصال."
              : "Aucune valeur estimée n’est affichée. Réessayez ultérieurement."}
          </p>
        </div>
      ) : (
        <AdminCrossDomainAnalyticsView
          locale={locale}
          scope={auth.scope}
          organizationName={auth.organizationName}
          organizationId={auth.organizationId}
          orgSearch={orgSearchQuery}
          orgPage={authorizedOrgsPage.page}
          window={window}
          funnel={data.funnel}
          cohorts={data.cohorts}
          usage={data.usage}
        />
      )}
    </>
  );
}
