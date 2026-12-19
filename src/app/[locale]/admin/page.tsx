import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight, TrendingUp, Plus } from "lucide-react";
import { sql } from "drizzle-orm";
import { db } from "@/server/db";
import { resolveAllowedAdminNavPaths } from "@/modules/admin/domain/navigation";
import { formatMillimes, isLocale } from "@/lib/i18n";
import { DirectionalIcon } from "@/components/ui/Icon";
import { requireAdminPermission } from "@/server/auth/session";
import { hasAdminPermission } from "@/modules/admin/domain/permissions";
import {
  loadAdminDashboardSnapshot,
  parseAdminPeriod,
  type AdminDashboardSectionName,
} from "@/modules/admin/queries/admin-analytics";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminSectionCard } from "@/modules/admin/components/AdminSectionCard";
import { AdminInfoBanner } from "@/modules/admin/components/AdminInfoBanner";
import { AdminFooter } from "@/modules/admin/components/AdminFooter";
import { AdminViewAsMenu } from "@/modules/admin/components/AdminViewAsMenu";
import { Distribution, TrendChart } from "@/modules/admin/components/AdminCharts";

export const dynamic = "force-dynamic";

export default async function AdminOverview({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ period?: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireAdminPermission(locale, "overview.read");
  const role = String(session.user.role);
  const staffRoles = session.adminStaffRoles;
  const canPreviewSpaces = hasAdminPermission(role, "personas.preview", staffRoles);
  const canReadCrm = hasAdminPermission(role, "crm.read", staffRoles);
  const allowed = new Set(resolveAllowedAdminNavPaths(role, staffRoles));
  const canReadUsers = allowed.has("/users");
  const canManageLive = allowed.has("/live");
  const canReadPayments = allowed.has("/payments");
  const canCreate = allowed.has("/courses/editor");
  const period = parseAdminPeriod((await searchParams).period);

  const [snapshot, operations] = await Promise.all([
    loadAdminDashboardSnapshot(period),
    loadOperations(session.user.id, allowed, locale === "ar").catch(() => null),
  ]);
  const overview = snapshot.overview.status === "ok" ? snapshot.overview.data : null;
  const growth = snapshot.growth.status === "ok" ? snapshot.growth.data : null;
  const distributions = snapshot.distributions.status === "ok" ? snapshot.distributions.data : null;
  const onboardingAnalytics = snapshot.onboarding.status === "ok" ? snapshot.onboarding.data : null;
  const ar = locale === "ar";
  const number = new Intl.NumberFormat(ar ? "ar-TN" : "fr-FR");
  const unavailableLabel = ar ? "غير متاح" : "Indisponible";
  const sectionLabels: Record<AdminDashboardSectionName, string> = {
    overview: ar ? "المؤشرات الرئيسية" : "Indicateurs clés",
    growth: ar ? "منحنى النمو" : "Évolution temporelle",
    distributions: ar ? "التوزيعات" : "Répartitions",
    onboarding: ar ? "التحليلات الديموغرافية" : "Intelligence démographique",
  };
  const degradedLabels = snapshot.degradedSections.map((section) => sectionLabels[section]).join(" • ");

  const formatMetricInt = (value: number | undefined | null) =>
    overview && typeof value === "number" ? number.format(value) : unavailableLabel;
  const formatMetricPct = (value: number | undefined | null) =>
    overview && typeof value === "number" ? `${value}%` : unavailableLabel;
  const formatMetricMillimes = (value: number | undefined | null) =>
    overview && typeof value === "number" ? formatMillimes(value, locale) : unavailableLabel;

  const metrics = [
    ["learners", "/users", ar ? "متعلّمون جدد" : "Nouveaux apprenants"],
    ["active", "/enrollments", ar ? "متعلّمون نشطون" : "Apprenants actifs"],
    ["enrolled", "/enrollments", ar ? "تسجيلات اليوم" : "Inscriptions"],
    ["orders", "/orders", ar ? "طلبات اليوم" : "Commandes"],
    ["revenue", "/orders", ar ? "قيمة الطلبات المدفوعة" : "Commandes payées"],
    ["approvals", "/approvals", ar ? "موافقات معلّقة" : "Approbations en attente"],
    ["live", "/live", ar ? "جلسات قادمة" : "Directs à venir"],
  ] as const;
  const tasks = [
    ["approvals", "/approvals", ar ? "مراجعة الموافقات" : "Examiner mes approbations"],
    ["verification", "/verification", ar ? "التحقق من الترشحات" : "Vérifier les candidatures"],
    ["contacts", "/contacts", ar ? "الرد على الرسائل الجديدة" : "Traiter les nouveaux messages"],
    ["drafts", "/courses", ar ? "إكمال مسودّات الدورات" : "Reprendre les formations en brouillon"],
  ] as const;
  const visibleMetrics = metrics.filter(([key, path]) => allowed.has(path) && Number(operations?.[key]) > 0);
  const visibleTasks = tasks.filter(([key, path]) => allowed.has(path) && Number(operations?.[key]) > 0);
  const activityLabels: Record<string, string> = {
    "/courses": ar ? "تحديث دورة" : "Formation modifiée",
    "/enrollments": ar ? "تسجيل" : "Inscription",
    "/orders": ar ? "طلب" : "Commande",
    "/contacts": ar ? "رسالة جديدة" : "Message reçu",
  };
  const dateTime = new Intl.DateTimeFormat(ar ? "ar-TN" : "fr-FR", {
    timeZone: "Africa/Tunis", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });

  return (
    <div className="space-y-6">
      <AdminPageHeader
        locale={locale}
        eyebrow={ar ? "لوحة الإدارة" : "Administration"}
        title={ar ? "نظرة عامة" : "Vue d'ensemble"}
        description={ar ? "نشاط اليوم بتوقيت تونس، والمهمّات والجلسات القادمة." : "Activité du jour, heure de Tunis, tâches en attente et directs à venir."}
        actions={
          <div className="flex items-center gap-2.5 flex-wrap">
            {canCreate && <Link href={`/${locale}/admin/courses/editor`} className="btn btn-primary min-h-11">
              <Plus size={16} aria-hidden /> {ar ? "إنشاء دورة" : "Créer une formation"}
            </Link>}
            {canPreviewSpaces ? <AdminViewAsMenu locale={locale} variant="button" /> : null}

            {canReadCrm ? (
              <Link
                href={`/${locale}/admin/marketing`}
                className="min-h-[44px] px-3.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-[13px] font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors shadow-2xs"
              >
                <TrendingUp className="h-4 w-4 text-[var(--admin-primary)]" />
                <span>{ar ? "تحليل الجمهور والتسويق" : "Marketing & Audience"}</span>
              </Link>
            ) : null}


          </div>
        }
      />

      {/* Status / Degraded Alert Banner */}
      {snapshot.degradedSections.length > 0 ? (
        <AdminInfoBanner variant="error">
          {ar
            ? `تنبيه موثوقية البيانات: تعذّر تحميل بعض مؤشرات لوحة القيادة (${degradedLabels}). لا يتم عرض أرقام تقديرية بدلاً من البيانات المفقودة.`
            : `Alerte de fiabilité des données : certaines données n'ont pas pu être chargées (${degradedLabels}). Aucune valeur estimée n'est affichée à la place des données indisponibles.`}
        </AdminInfoBanner>
      ) : (
        <AdminInfoBanner>
          {ar
            ? "لوحة الإدارة متصلة ببيانات المنصة."
            : "Tableau de bord alimenté par les données en direct de la plateforme."}
        </AdminInfoBanner>
      )}

      {!operations ? <AdminInfoBanner variant="error">
        {ar ? "تعذّر تحميل نشاط اليوم." : "Impossible de charger l’activité du jour."}
      </AdminInfoBanner> : <>
        {visibleMetrics.length > 0 && <section aria-label={ar ? "اليوم" : "Aujourd’hui"}
          className="admin-kpi-grid grid !grid-cols-2 !gap-px overflow-hidden rounded-lg border border-slate-200 bg-white sm:!grid-cols-3 xl:!grid-cols-4">
          {visibleMetrics.map(([key, path, label]) => (
            <Link key={key} href={`/${locale}/admin${path}`}
              className="flex min-w-0 flex-col justify-between gap-2 border-b border-e border-slate-100 bg-white p-4 hover:bg-blue-50 focus-visible:outline-offset-[-3px]">
              <span className="flex items-start justify-between gap-1 text-xs font-medium text-slate-600">{label}
                <DirectionalIcon icon={ArrowUpRight} className="size-4 shrink-0" />
              </span>
              <strong className="break-words text-xl tabular-nums text-slate-900">
                {key === "revenue" ? formatMillimes(Number(operations[key]), locale) : number.format(Number(operations[key]))}
              </strong>
            </Link>
          ))}
        </section>}
        <div className="admin-dashboard-grid grid gap-4 md:grid-cols-2">
          <AdminSectionCard title={ar ? "المهام" : "À traiter"} bodyClassName="!py-1">
            {visibleTasks.map(([key, path, label]) => (
              <Link key={key} href={`/${locale}/admin${path}`} className="flex min-h-12 items-center justify-between gap-3 border-b border-slate-100 py-2 text-sm hover:text-blue-700 last:border-0">
                {label}<strong className="tabular-nums text-blue-800">{number.format(Number(operations[key]))}</strong>
              </Link>
            ))}
            {!visibleTasks.length && <p className="py-4 text-sm text-slate-600">{ar ? "لا مهام معلّقة." : "Aucune tâche en attente."}</p>}
          </AdminSectionCard>
          <AdminSectionCard title={ar ? "آخر الأنشطة" : "Activité récente"} bodyClassName="!py-1">
            {operations.activity.map(event => (
              <Link key={event.path + event.id} href={`/${locale}/admin${event.path}`}
                className="flex min-h-12 items-center justify-between gap-3 border-b border-slate-100 py-2 text-sm hover:text-blue-700 last:border-0">
                <span className="min-w-0 truncate">{activityLabels[event.path]}{event.title && <> · <bdi>{event.title}</bdi></>}</span>
                <time dateTime={event.at} className="shrink-0 text-xs tabular-nums text-slate-600">{dateTime.format(new Date(event.at))}</time>
              </Link>
            ))}
            {!operations.activity.length && <p className="py-4 text-sm text-slate-600">{ar ? "لا نشاط حديث." : "Aucune activité récente."}</p>}
          </AdminSectionCard>
        </div>
      </>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{ar ? "تحليل النشاط" : "Analyse de l’activité"}</h2>
            <form className="flex items-center gap-1.5" method="get">
              <label htmlFor="period" className="sr-only">
                {ar ? "الفترة" : "Période"}
              </label>
              <select
                id="period"
                name="period"
                defaultValue={period}
                className="min-h-[44px] px-3 rounded-md border border-slate-300 bg-white text-[13px] font-medium text-[#0A192F] focus:border-[var(--brand-primary)] focus:ring-1 focus:ring-[var(--brand-primary)] outline-none shadow-2xs"
              >
                <option value="7d">{ar ? "7 أيام" : "7 derniers jours"}</option>
                <option value="30d">{ar ? "30 يوم" : "30 derniers jours"}</option>
                <option value="90d">{ar ? "90 يوم" : "90 derniers jours"}</option>
                <option value="365d">{ar ? "سنة كاملة" : "1 an"}</option>
              </select>
              <button
                type="submit"
                className="min-h-[44px] px-3.5 rounded-md bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-[13px] font-semibold transition-colors shadow-2xs cursor-pointer"
              >
                {ar ? "تطبيق" : "Appliquer"}
              </button>
            </form>
      </div>
      {/* Strategic Funnel Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* 1. Academic Promotion Pipeline Funnel */}
        <AdminSectionCard
          title={ar ? "مسار ترقية الممارسين" : "Funnel de Promotion AVS & Spécialistes"}
          infoTooltip={ar ? "مراحل الاعتماد الأكاديمي" : "Progression des candidats à l'agrément officiel"}
          headerActions={
            canReadUsers ? (
              <Link
                href={`/${locale}/admin/users`}
                className="min-h-[44px] min-w-[44px] px-2 text-[12px] font-semibold text-[var(--brand-primary)] hover:underline inline-flex items-center gap-1"
              >
                <span>{ar ? "إدارة" : "Gérer"}</span>
                <DirectionalIcon icon={ArrowUpRight} className="h-3 w-3" />
              </Link>
            ) : undefined
          }
        >
          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="bg-[#F8FAFC] p-3 rounded-md border border-slate-200">
              <span className="text-[11px] text-slate-500 block">{ar ? "قيد الدراسة" : "En revue"}</span>
              <strong className="text-lg font-bold text-amber-600 block mt-1">
                {formatMetricInt(overview?.candidatesUnderReviewCount)}
              </strong>
              <small className="text-[10px] text-slate-400">{ar ? "أكملوا التكوين" : "Validés"}</small>
            </div>
            <div className="bg-[#F8FAFC] p-3 rounded-md border border-slate-200">
              <span className="text-[11px] text-slate-500 block">{ar ? "مقابلات ناجحة" : "Entretiens OK"}</span>
              <strong className="text-lg font-bold text-[var(--admin-primary)] block mt-1">
                {formatMetricInt(overview?.passedInterviewsCount)}
              </strong>
              <small className="text-[10px] text-slate-400">{ar ? "جاهزون للاعتماد" : "Prêts"}</small>
            </div>
            <div className="bg-emerald-50/70 p-3 rounded-md border border-emerald-200/80">
              <span className="text-[11px] text-emerald-800 block">{ar ? "معتمدون رسميًا" : "Agréés"}</span>
              <strong className="text-lg font-bold text-emerald-700 block mt-1">
                {formatMetricInt(overview?.approvedPractitionersCount)}
              </strong>
              <small className="text-[10px] text-emerald-600">{ar ? "في الدليل" : "En ligne"}</small>
            </div>
          </div>
        </AdminSectionCard>

        {/* 2. Hybrid Escrow & Financial Performance */}
        <AdminSectionCard
          title={ar ? "الضمان المالي والعمولات" : "Séquestre & Ventilation Tarifs"}
          infoTooltip={ar ? "توزيع الإيرادات بين الفيديو والعيادة" : "Ventilation hybride visio sous séquestre vs cabinet 0%"}
          headerActions={
            canReadPayments ? (
              <Link
                href={`/${locale}/admin/payments`}
                className="min-h-[44px] min-w-[44px] px-2 text-[12px] font-semibold text-[var(--brand-primary)] hover:underline inline-flex items-center gap-1"
              >
                <span>{ar ? "تفاصيل" : "Paiements"}</span>
                <DirectionalIcon icon={ArrowUpRight} className="h-3 w-3" />
              </Link>
            ) : undefined
          }
        >
          <div className="grid grid-cols-2 gap-2.5">
            <div className="bg-[#EFF6FF] p-3 rounded-md border border-[#BFDBFE]">
              <span className="text-[11px] text-[#1E40AF] block truncate">
                {ar ? "استشارات فيديو (15%)" : "Consultations Visio (15%)"}
              </span>
              <strong className="text-base font-bold text-[#1D4ED8] block mt-1">
                {formatMetricMillimes(overview?.activeEscrowMillimes)}
              </strong>
              <small className="text-[10px] text-blue-600 block mt-0.5">
                {ar ? "محمية بالضمان المالي" : "Sous séquestre"}
              </small>
            </div>
            <div className="bg-[#F8FAFC] p-3 rounded-md border border-slate-200">
              <span className="text-[11px] text-slate-600 block truncate">
                {ar ? "استشارات بالعيادة (0%)" : "Séances Cabinet (0%)"}
              </span>
              <strong className="text-base font-bold text-[#0A192F] block mt-1">
                {overview ? `${number.format(overview.inPersonConsultationsCount)} ${ar ? "جلسة" : "RDV"}` : unavailableLabel}
              </strong>
              <small className="text-[10px] text-slate-500 block mt-0.5">
                {ar ? "دفع مباشر 100%" : "100% direct praticien"}
              </small>
            </div>
          </div>
        </AdminSectionCard>

        {/* 3. Webinar-to-Course Conversion Funnel */}
        <AdminSectionCard
          title={ar ? "تحويل الندوات إلى تكوينات" : "Conversion Webinaires vers Formations"}
          infoTooltip={ar ? "تحويل المسجلين بالندوات لدورات مدفوعة" : "Taux de transformation des webinaires vers les cours"}
          headerActions={
            canManageLive ? (
              <Link
                href={`/${locale}/admin/live`}
                className="min-h-[44px] min-w-[44px] px-2 text-[12px] font-semibold text-[var(--brand-primary)] hover:underline inline-flex items-center gap-1"
              >
                <span>{ar ? "الندوات" : "Webinaires"}</span>
                <DirectionalIcon icon={ArrowUpRight} className="h-3 w-3" />
              </Link>
            ) : undefined
          }
        >
          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="bg-[#F8FAFC] p-3 rounded-md border border-slate-200">
              <span className="text-[11px] text-slate-500 block">{ar ? "المسجلون" : "Inscrits"}</span>
              <strong className="text-lg font-bold text-[#0A192F] block mt-1">
                {formatMetricInt(overview?.webinarRegistrationsCount)}
              </strong>
              <small className="text-[10px] text-slate-400">{ar ? "مشاركون" : "Participants"}</small>
            </div>
            <div className="bg-[#F8FAFC] p-3 rounded-md border border-slate-200">
              <span className="text-[11px] text-slate-500 block">{ar ? "تحويل" : "Convertis"}</span>
              <strong className="text-lg font-bold text-[var(--admin-primary)] block mt-1">
                {formatMetricInt(overview?.webinarToCourseConversionsCount)}
              </strong>
              <small className="text-[10px] text-slate-400">{ar ? "في الدورات" : "Formations"}</small>
            </div>
            <div className="bg-emerald-50/70 p-3 rounded-md border border-emerald-200/80">
              <span className="text-[11px] text-emerald-800 block">{ar ? "النسبة" : "Taux"}</span>
              <strong className="text-lg font-bold text-emerald-700 block mt-1">
                {formatMetricPct(overview?.webinarConversionRate)}
              </strong>
              <small className="text-[10px] text-emerald-600">{ar ? "تحويل" : "Ratio"}</small>
            </div>
          </div>
        </AdminSectionCard>
      </div>

      {/* Onboarding & Demographic Intelligence Section */}
      <AdminSectionCard
        title={ar ? "الذكاء الديموغرافي وقنوات التسجيل والتوازن الإقليمي" : "Intelligence Démographique & Équilibrage Territorial"}
        infoTooltip={ar ? "تحليل الطلب حسب الولاية ونوع الاضطراب" : "Répartition géographique et adéquation de l'offre et de la demande"}
        headerActions={
          canReadUsers ? (
            <Link
              href={`/${locale}/admin/users`}
              className="min-h-[44px] min-w-[44px] px-2 text-[12px] font-semibold text-[var(--brand-primary)] hover:underline inline-flex items-center gap-1"
            >
              <span>{ar ? "عرض المستخدمين" : "Consulter utilisateurs"}</span>
              <DirectionalIcon icon={ArrowUpRight} className="h-3 w-3" />
            </Link>
          ) : undefined
        }
      >
        {!onboardingAnalytics ? (
          <p className="text-[13px] font-medium text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md px-3 py-2" role="alert">
            {ar
              ? "تعذّر تحميل المؤشرات الديموغرافية حالياً."
              : "Impossible de charger les indicateurs démographiques pour le moment."}
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {/* Pillar 1: Categories */}
            <div className="p-4 rounded-md border border-slate-200 bg-[#F8FAFC]/50">
              <h3 className="text-[13px] font-bold text-[#0A192F] mb-3">
                {ar ? "توزيع المستخدمين حسب الفئة" : "Répartition par Profil"}
              </h3>
              <div className="space-y-3">
                {onboardingAnalytics.categories.length === 0 ? (
                  <p className="text-[12px] text-slate-500">{ar ? "لا توجد بيانات" : "Aucune donnée"}</p>
                ) : onboardingAnalytics.categories.map((cat) => (
                  <div key={cat.label} className="text-[12px]">
                    <div className="flex justify-between mb-1">
                      <span className="font-medium text-slate-700">{cat.label}</span>
                      <span className="font-bold text-[#0A192F]">
                        {cat.count} ({cat.percentage}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0A192F] rounded-full"
                        style={{ width: `${cat.percentage > 0 ? Math.min(100, Math.max(5, cat.percentage)) : 0}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Pillar 2: Territorial Balancing */}
            <div className="p-4 rounded-md border border-slate-200 bg-[#F8FAFC]/50">
              <h3 className="text-[13px] font-bold text-[#0A192F] mb-3">
                {ar ? "التوازن الإقليمي (أسر vs ممارسون)" : "Équilibre Régional (Familles / Praticiens)"}
              </h3>
              <div className="space-y-2">
                {onboardingAnalytics.territorialBalancing.length === 0 ? (
                  <p className="text-[12px] text-slate-500">{ar ? "لا توجد بيانات" : "Aucune donnée"}</p>
                ) : onboardingAnalytics.territorialBalancing.slice(0, 5).map((row) => (
                  <div
                    key={row.governorate}
                    className="flex items-center justify-between text-[12px] py-1 border-b border-slate-200/60 last:border-0"
                  >
                    <div>
                      <strong className="text-slate-800 block leading-tight">
                        {row.governorate === "Non renseigné" && ar ? "غير محدد" : row.governorate}
                      </strong>
                      <span className="text-[10.5px] text-slate-400">
                        {row.learnersCount} {ar ? "متعلم" : "apprenants"} • {row.practitionersCount} {ar ? "ممارس" : "praticiens"}
                      </span>
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                        row.practitionersCount === 0
                          ? "bg-rose-50 text-rose-700 border-rose-200"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200"
                      }`}
                    >
                      {row.ratio}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Pillar 3: Pathologies */}
            <div className="p-4 rounded-md border border-slate-200 bg-[#F8FAFC]/50">
              <h3 className="text-[13px] font-bold text-[#0A192F] mb-3">
                {ar ? "تغطية الاحتياجات (طلب vs عرض)" : "Couverture des Besoins (Demande vs Offre)"}
              </h3>
              <div className="space-y-3">
                {onboardingAnalytics.pathologiesCoverage.slice(0, 5).map((patho) => (
                  <div key={patho.name} className="text-[12px]">
                    <div className="flex justify-between mb-1">
                      <span className="font-medium text-slate-700">{patho.name}</span>
                      <span className="text-[10.5px] text-slate-500">
                        {ar ? "طلب:" : "Demande:"} <b className="text-[#0A192F]">{patho.learnersDemand}</b> • {ar ? "عرض:" : "Offre:"} <b className="text-[var(--admin-primary)]">{patho.practitionersSupply}</b>
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-200 rounded-full flex overflow-hidden">
                      <div
                        className="h-full bg-[var(--admin-primary)]"
                        style={{ width: `${patho.learnersDemand > 0 ? Math.min(100, Math.max(10, patho.learnersDemand * 10)) : 0}%` }}
                      />
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${patho.practitionersSupply > 0 ? Math.min(100, Math.max(10, patho.practitionersSupply * 10)) : 0}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </AdminSectionCard>

      {/* Growth Trend & Distributions Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <AdminSectionCard
          title={ar ? "تطور التسجيلات والمستخدمين" : "Évolution des Inscriptions & Utilisateurs"}
          infoTooltip={ar ? "مخطط زمني للمنحنى اليومي" : "Évolution chronologique sur la période"}
        >
          {growth ? (
            <TrendChart points={growth} locale={locale} />
          ) : (
            <p className="text-[13px] font-medium text-[#991B1B]" role="alert">
              {ar ? "تعذّر تحميل منحنى النمو." : "Évolution indisponible suite à une erreur de requête."}
            </p>
          )}
        </AdminSectionCard>

        <AdminSectionCard
          title={ar ? "التخصصات المهنية والعيادات" : "Disciplines & Spécialités"}
          infoTooltip={ar ? "توزيع الممارسين حسب التخصص" : "Répartition des praticiens par discipline d'exercice"}
        >
          {distributions ? (
            <Distribution
              rows={distributions.disciplines || []}
              locale={locale}
              empty={ar ? "لا توجد بيانات" : "Aucune donnée"}
            />
          ) : (
            <p className="text-[13px] font-medium text-[#991B1B]" role="alert">
              {unavailableLabel}
            </p>
          )}
        </AdminSectionCard>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <AdminSectionCard
          title={ar ? "أكثر الدورات تسجيلاً" : "Formations les Plus Suivies"}
          infoTooltip={ar ? "ترتيب الدورات حسب الإقبال" : "Top des cours par volume d'apprenants"}
        >
          {distributions ? (
            <Distribution
              rows={distributions.topCourses}
              locale={locale}
              empty={ar ? "لا توجد تسجيلات" : "Aucune inscription"}
            />
          ) : (
            <p className="text-[13px] font-medium text-[#991B1B]" role="alert">
              {unavailableLabel}
            </p>
          )}
        </AdminSectionCard>

        <AdminSectionCard
          title={ar ? "توزيع الأدوار والصلاحيات" : "Répartition des Rôles"}
          infoTooltip={ar ? "توزيع المستخدمين حسب الرتبة" : "Statut des comptes de la plateforme"}
        >
          {distributions ? (
            <Distribution
              rows={distributions.roles}
              locale={locale}
              empty={ar ? "لا توجد بيانات" : "Aucune donnée"}
            />
          ) : (
            <p className="text-[13px] font-medium text-[#991B1B]" role="alert">
              {unavailableLabel}
            </p>
          )}
        </AdminSectionCard>

        <AdminSectionCard
          title={ar ? "طرق الدخول والمصادقة" : "Fournisseurs de Connexion"}
          infoTooltip={ar ? "Google vs البريد الإلكتروني" : "Part de Google OAuth vs authentification par e-mail"}
        >
          {distributions ? (
            <Distribution
              rows={distributions.providers}
              locale={locale}
              empty={ar ? "لا توجد حسابات" : "Aucun compte"}
            />
          ) : (
            <p className="text-[13px] font-medium text-[#991B1B]" role="alert">
              {unavailableLabel}
            </p>
          )}
        </AdminSectionCard>
      </div>

      {/* Admin Footer */}
      <AdminFooter locale={locale} />
    </div>
  );
}

type Operations = Record<"learners" | "active" | "enrolled" | "orders" | "revenue" | "live" | "approvals" | "verification" | "contacts" | "drafts", number> & {
  activity: { id: string; path: string; title: string; at: string }[];
};

async function loadOperations(actor: string, allowed: Set<string>, ar: boolean) {
  // Count activity since local midnight. Queue sizes and future sessions are current totals.
  const since = sql`date_trunc('day', now() at time zone 'Africa/Tunis') at time zone 'Africa/Tunis'`;
  const title = ar ? sql`title_ar` : sql`title_fr`;
  const result = await db.execute<Operations>(sql`
    select
      (select count(*) from "user" where created_at >= ${since} and role = 'USER'
        and profile_type = 'learner' and not is_preview_account) learners,
      (select count(distinct e.user_id) from lesson_progress p join enrollments e on e.id = p.enrollment_id
        join "user" u on u.id = e.user_id where p.updated_at >= ${since} and not u.is_preview_account) active,
      (select count(*) from enrollments where enrolled_at >= ${since}) enrolled,
      (select count(*) from orders where created_at >= ${since}) orders,
      (select sum(amount_millimes) from orders where created_at >= ${since} and status = 'paid') revenue,
      (select count(*) from live_sessions where status = 'SCHEDULED' and scheduled_start_at >= now()) live,
      (select count(*) from practitioner_application where status in ('SUBMITTED','DOCUMENTS_REVIEW','DECISION')) verification,
      (select count(*) from contact_messages where status = 'new') contacts,
      (select count(*) from courses where not published) drafts,
      (select count(*) from ai_tool_execution a
        join organization_membership m on m.organization_id = a.organization_id and m.user_id = a.user_id
        join organization o on o.id = m.organization_id
        where ${allowed.has("/approvals")} and a.user_id = ${actor} and m.role in ('MANAGER','OWNER')
          and m.status = 'ACTIVE' and o.status = 'ACTIVE' and a.status = 'PROPOSED'
          and coalesce(a.expires_at, a.requested_at + interval '10 minutes') > now()) approvals,
      coalesce((select json_agg(events order by at desc) from (
        (select id, '/courses' as path, ${title} as title, updated_at as at from courses where ${allowed.has("/courses")} order by updated_at desc limit 5)
        union all (select id, '/enrollments', '', enrolled_at from enrollments where ${allowed.has("/enrollments")} order by enrolled_at desc limit 5)
        union all (select id, '/orders', item_label, created_at from orders where ${allowed.has("/orders")} order by created_at desc limit 5)
        union all (select id, '/contacts', '', created_at from contact_messages where ${allowed.has("/contacts")} order by created_at desc limit 5)
        order by at desc limit 5
      ) events), '[]'::json) activity
  `);
  return result.rows[0];
}
