import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import {
  analyticsFilterQuerySchema,
  resolveAnalyticsWindow,
} from "@/modules/analytics/domain/filters";
import {
  authorizeAdminAnalyticsAccess,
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

  if (!isSuperAdmin && rawOrg === "all") {
    notFound();
  }

  let authorizedOrgs;
  try {
    authorizedOrgs = await listAuthorizedAnalyticsOrganizations({
      userId: session.user.id,
      platformRole,
    });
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
              ? "تعذر تحميل بيانات المؤسسات من قاعدة البيانات."
              : "Impossible de charger le périmètre d’analyse depuis PostgreSQL."}
          </strong>
        </div>
      </>
    );
  }

  if (!isSuperAdmin && !rawOrg && authorizedOrgs.length === 0) {
    return (
      <>
        <AdminPageHeader
          locale={locale}
          eyebrow={ar ? "تحليلات شاملة" : "Analytics inter-domaines"}
          title={ar ? "التحليلات المؤسسية" : "Analytics & Pilotage"}
          description={
            ar
              ? "مسار التحويل وإتمام المجموعات واستخدام المؤسسة من بيانات PostgreSQL."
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

  const effectiveOrgParam = rawOrg || (isSuperAdmin ? "all" : authorizedOrgs[0]?.id);
  const candidateInput = {
    organizationId: effectiveOrgParam,
    ...(rawPeriod !== undefined ? { period: rawPeriod } : {}),
    ...(rawFrom !== undefined ? { from: rawFrom } : {}),
    ...(rawTo !== undefined ? { to: rawTo } : {}),
    ...(rawTz !== undefined ? { timezone: rawTz } : {}),
  };

  const parsedFilter = analyticsFilterQuerySchema.safeParse(candidateInput);
  const fallbackFilter = analyticsFilterQuerySchema.parse({
    organizationId: isSuperAdmin ? "all" : authorizedOrgs[0]?.id,
    period: "30d",
    timezone: "Africa/Tunis",
  });

  const activeFilter = parsedFilter.success ? parsedFilter.data : fallbackFilter;
  const auth = await authorizeAdminAnalyticsAccess({
    userId: session.user.id,
    platformRole,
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
    );
  } catch {
    loadFailed = true;
  }

  const selectedOrgValue = auth.scope === "global" ? "all" : auth.organizationId;

  return (
    <>
      <AdminPageHeader
        locale={locale}
        eyebrow={
          auth.scope === "organization"
            ? auth.organizationName
            : ar
              ? "نطاق المنصة (SUPER_ADMIN)"
              : "Périmètre global (SUPER_ADMIN)"
        }
        title={ar ? "التحليلات الشاملة للمؤسسات" : "Analytics inter-domaines"}
        description={
          ar
            ? "مؤشرات حقيقية ومجمّعة في PostgreSQL لمسار القبول وإتمام المجموعات ونشاط المؤسسات بنوافذ زمنية دقيقة."
            : "Agrégats PostgreSQL strictement cloisonnés pour l’entonnoir d’admission, l’achèvement des cohortes et l’usage organisationnel."
        }
        actions={
          <Link
            href={`/${locale}/admin`}
            className="inline-flex min-h-[44px] items-center rounded-[8px] border border-[#C9D2DF] bg-white px-3.5 py-2 text-xs font-semibold text-[#2D3A4F] hover:border-[#2559D6] hover:text-[#2559D6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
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
            ? "معاملات التصفية غير صالحة؛ تم اعتماد آخر 30 يومًا بتوقيت Africa/Tunis بشكل آمن."
            : "Paramètres de filtre invalides ; repli sécurisé sur les 30 derniers jours (Africa/Tunis)."}
        </div>
      ) : null}

      <AdminAnalyticsFilterBar
        locale={locale}
        isSuperAdmin={isSuperAdmin}
        organizations={authorizedOrgs}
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
              ? "تعذر حساب التحليلات حاليًا من قاعدة البيانات."
              : "Impossible de calculer les indicateurs analytiques depuis PostgreSQL."}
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
          window={window}
          funnel={data.funnel}
          cohorts={data.cohorts}
          usage={data.usage}
        />
      )}
    </>
  );
}
