import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Users,
  UserCheck,
  UserPlus,
  BookOpen,
  GraduationCap,
  TrendingUp,
  Award,
  Calendar,
  ArrowUpRight,
  ShieldCheck,
  CreditCard,
  Stethoscope,
  Briefcase,
  Video,
  MessageSquare,
} from "lucide-react";
import { formatMillimes, isLocale } from "@/lib/i18n";
import { DirectionalIcon } from "@/components/ui/Icon";
import { requireAdminPermission } from "@/server/auth/session";
import { hasAdminPermission, hasAnyAdminPermission } from "@/modules/admin/domain/permissions";
import {
  loadAdminDashboardSnapshot,
  parseAdminPeriod,
  type AdminDashboardSectionName,
} from "@/modules/admin/queries/admin-analytics";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminSectionCard } from "@/modules/admin/components/AdminSectionCard";
import { AdminActionCard, AdminActionGrid } from "@/modules/admin/components/AdminActionCard";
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
  const canReadCourses = hasAdminPermission(role, "courses.read", staffRoles);
  const canReadUsers = hasAdminPermission(role, "users.read", staffRoles);
  const canOpenAvs = hasAnyAdminPermission(role, ["verification.manage", "relationships.manage"], staffRoles);
  const canManageLive = hasAdminPermission(role, "live.manage", staffRoles);
  const canReadResults = hasAdminPermission(role, "results.read", staffRoles);
  const canReadPayments = hasAdminPermission(role, "payments.read", staffRoles);
  const hasQuickActions =
    canReadCourses || canReadUsers || canReadCrm || canOpenAvs || canManageLive || canReadResults || canReadPayments;
  const period = parseAdminPeriod((await searchParams).period);

  const snapshot = await loadAdminDashboardSnapshot(period);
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

  const kpis = [
    {
      label: ar ? "إجمالي المستخدمين" : "Total utilisateurs",
      value: formatMetricInt(overview?.totalUsers),
      icon: Users,
      tone: "navy" as const,
      sub: ar ? "حسابات مسجلة" : "Comptes enregistrés",
    },
    {
      label: ar ? "متعلمون نشطون" : "Apprenants actifs",
      value: formatMetricInt(overview?.activeLearners),
      icon: UserCheck,
      tone: "gold" as const,
      sub: ar ? "تسجيلات جارية" : "Inscriptions actives",
    },
    {
      label: ar ? "مستخدمون جدد" : "Nouveaux utilisateurs",
      value: formatMetricInt(overview?.newUsers),
      icon: UserPlus,
      tone: "cream" as const,
      sub: ar
        ? `خلال ${period === "7d" ? "7 أيام" : period === "90d" ? "90 يوماً" : period === "365d" ? "سنة" : "30 يوماً"}`
        : `Sur ${period}`,
    },
    {
      label: ar ? "دورات منشورة" : "Formations publiées",
      value: formatMetricInt(overview?.publishedCourses),
      icon: BookOpen,
      tone: "navy" as const,
      sub: ar ? "متاحة في الكتالوج" : "Visibles au catalogue",
    },
    {
      label: ar ? "التسجيلات" : "Inscriptions",
      value: formatMetricInt(overview?.enrollments),
      icon: GraduationCap,
      tone: "gold" as const,
      sub: ar ? "إجمالي الاشتراكات" : "Total des accès",
    },
    {
      label: ar ? "نسبة الإكمال" : "Taux de complétion",
      value: formatMetricPct(overview?.completionRate),
      icon: TrendingUp,
      tone: "navy" as const,
      sub: ar ? "دورات مكتملة" : "Formations menées à terme",
    },
    {
      label: ar ? "الضمان المالي (السيولة المحجوزة)" : "Séquestre actif (Garantie)",
      value: formatMetricMillimes(overview?.activeEscrowMillimes),
      icon: ShieldCheck,
      tone: "gold" as const,
      sub: ar ? "جلسات فيديو جارية" : "Consultations visio en attente",
    },
    {
      label: ar ? "عمولات ANEI (15% عن بعد)" : "Commissions ANEI perçues",
      value: formatMetricMillimes(overview?.platformCommissionsMillimes),
      icon: CreditCard,
      tone: "navy" as const,
      sub: ar ? "15% عن بعد + 0% حضوري" : "15% visio • 0% présentiel",
    },
    {
      label: ar ? "استشارات حضورية (0% عمولة)" : "Consultations cabinet (0%)",
      value: formatMetricInt(overview?.inPersonConsultationsCount),
      icon: Stethoscope,
      tone: "cream" as const,
      sub: ar ? "دفع مباشر بالعيادة" : "Paiement direct sur place",
    },
    {
      label: ar ? "مرشحون للاعتماد المهني" : "Candidats à l'agrément",
      value: formatMetricInt(overview?.candidatesUnderReviewCount),
      icon: Briefcase,
      tone: "gold" as const,
      sub: ar ? "بانتظار المقابلة الشفوية" : "Sous revue académique",
    },
    {
      label: ar ? "شهادات صادرة" : "Certificats délivrés",
      value: formatMetricInt(overview?.certificatesIssued),
      icon: Award,
      tone: "gold" as const,
      sub: ar ? "شهادات قابلة للتحقق" : "Attestations officielles",
    },
    {
      label: ar ? "ندوات قادمة" : "Webinaires à venir",
      value: formatMetricInt(overview?.upcomingWebinars),
      icon: Calendar,
      tone: "cream" as const,
      sub: ar ? "جلسات مبرمجة" : "Sessions programmées",
    },
  ];

  return (
    <div className="space-y-6">
      <AdminPageHeader
        locale={locale}
        eyebrow={ar ? "لوحة الإدارة" : "Administration"}
        title={ar ? "نظرة عامة" : "Vue d'ensemble"}
        description={
          ar
            ? "مؤشرات حقيقية ومحدثة تغطي مبيعات التكوين، المدفوعات في انتظار الصرف، طلبات الاعتماد المهني، وتوزيع الممارسين."
            : "Indicateurs réels : ventes de formations, paiements en attente de versement, demandes d'agrément et répartition des praticiens."
        }
        actions={
          <div className="flex items-center gap-2.5 flex-wrap">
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
            ? "وحدة تحكم الإدارة متصلة بالبيانات الحية للمنصة. جميع المؤشرات والعمليات يتم تحديثها فوريًا."
            : "Espace d'administration connecté aux données en direct de la plateforme. Toutes les métriques opérationnelles sont calculées en temps réel."}
        </AdminInfoBanner>
      )}

      {/* Quick Action Navigation Grid */}
      {hasQuickActions ? (
        <AdminSectionCard
          title={ar ? "الوصول السريع إلى الأدوات التنفيذية" : "Outils & Raccourcis Opérationnels"}
          infoTooltip={ar ? "روابط سريعة لأكثر المهام استخداماً في الإدارة" : "Accès direct aux modules les plus fréquemment sollicités"}
        >
          <AdminActionGrid>
            {canReadCourses ? (
              <AdminActionCard
                title={ar ? "إدارة التكوينات والمحتوى" : "Gestion des Formations & Modules"}
                description={ar ? "إضافة وتعديل الدورات، رفع الفيديوهات وتنظيم الوثائق." : "Créer et éditer les cours, vidéos Cloudflare Stream, chapitres et leçons."}
                icon={BookOpen}
                badge={overview ? (ar ? `${overview.publishedCourses} دورة` : `${overview.publishedCourses} cours`) : unavailableLabel}
                href={`/${locale}/admin/courses`}
              />
            ) : null}
            {canReadUsers ? (
              <AdminActionCard
                title={ar ? "إدارة الحسابات والمستخدمين" : "Utilisateurs & Profils"}
                description={ar ? "البحث، ترقية الحسابات، مراجعة الوثائق وتعيين الأدوار والصلاحيات." : "Filtrer les comptes, attribuer des rôles et instruire les agréments professionnels."}
                icon={Users}
                badge={overview ? (ar ? `${number.format(overview.totalUsers)} مستخدم` : `${number.format(overview.totalUsers)} comptes`) : unavailableLabel}
                href={`/${locale}/admin/users`}
              />
            ) : null}
            {canReadCrm ? (
              <AdminActionCard
                title={ar ? "واتساب ومركز المحادثات CRM" : "WhatsApp CRM & Messagerie"}
                description={ar ? "مراسلة المترشحين، استلام الإشعارات وتأكيد المواعيد عبر واتساب." : "Conversations en direct, relances automatiques et notifications WhatsApp Meta Cloud."}
                icon={MessageSquare}
                badge="WhatsApp API"
                href={`/${locale}/admin/crm/whatsapp`}
              />
            ) : null}
            {canOpenAvs ? (
              <AdminActionCard
                title={ar ? "دليل ومواعيد المرافقين (AVS)" : "Annuaire & Rendez-vous AVS"}
                description={ar ? "متابعة طلبات المرافقة المدرسية وتأكيد الجلسات الحضورية وعن بعد." : "Instruire les dossiers d'accompagnement scolaire et valider les réservations."}
                icon={ShieldCheck}
                badge={ar ? "دليل المرافقين" : "Annuaire /avs"}
                href={`/${locale}/admin/avs`}
              />
            ) : null}
            {canManageLive ? (
              <AdminActionCard
                title={ar ? "الندوات التفاعلية والبث المباشر" : "Directs & Webinaires"}
                description={ar ? "برمجة الندوات، إدارة قوائم الحضور وأكواد الدخول الآمنة." : "Planifier les sessions en direct, listes d'émargement et codes d'accès sécurisés."}
                icon={Video}
                badge={overview ? (ar ? `${overview.upcomingWebinars} قادمة` : `${overview.upcomingWebinars} à venir`) : unavailableLabel}
                href={`/${locale}/admin/live`}
              />
            ) : null}
            {canReadResults ? (
              <AdminActionCard
                title={ar ? "التقييمات والشهادات الرسمية" : "Évaluations & Certificats"}
                description={ar ? "مراجعة نتائج الاختبارات الأكاديمية وإصدار الشهادات المعتمدة." : "Vérifier les scores des apprenants et valider la délivrance des diplômes ANEI."}
                icon={Award}
                badge={overview ? (ar ? `${number.format(overview.certificatesIssued)} شهادة` : `${number.format(overview.certificatesIssued)} délivrés`) : unavailableLabel}
                href={`/${locale}/admin/assessments`}
              />
            ) : null}
            {canReadPayments ? (
              <AdminActionCard
                title={ar ? "المدفوعات والطلبات" : "Commandes & Paiements"}
                description={ar ? "متابعة المعاملات المالية والطلبات والمطابقة." : "Contrôler les commandes, transactions et rapprochements financiers."}
                icon={CreditCard}
                badge={ar ? "المالية" : "Finance"}
                href={`/${locale}/admin/payments`}
              />
            ) : null}
          </AdminActionGrid>
        </AdminSectionCard>
      ) : null}

      {/* Key KPI Performance Section */}
      <AdminSectionCard
        title={ar ? "المؤشرات الرئيسية للأداء" : "Indicateurs Clés & Performance"}
        infoTooltip={ar ? "إحصائيات شاملة للفترة المحددة" : "Métriques consolidées sur la période d'observation"}
      >
        <div className="admin-kpi-grid grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
          {kpis.map((kpi) => {
            const IconComponent = kpi.icon;
            const periodLabel = ar
              ? period === "7d"
                ? "7 أيام"
                : period === "90d"
                  ? "90 يوماً"
                  : period === "365d"
                    ? "سنة"
                    : "30 يوماً"
              : period;
            return (
              <div
                key={kpi.label}
                className="p-4 rounded-lg border border-slate-200 bg-white hover:border-slate-300 transition-all shadow-2xs"
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="w-8 h-8 rounded-md bg-[#F8FAFC] border border-slate-200 flex items-center justify-center text-[#0A192F]">
                    <IconComponent className="h-4 w-4 stroke-[1.7]" />
                  </div>
                  <span className="text-[11px] font-medium text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">
                    {periodLabel}
                  </span>
                </div>
                <div className="text-[12px] font-medium text-slate-500 truncate mb-1">{kpi.label}</div>
                <div className="text-xl sm:text-2xl font-bold text-[#0A192F] tracking-tight">{kpi.value}</div>
                {kpi.sub && <div className="text-[11px] text-slate-400 mt-1 truncate">{kpi.sub}</div>}
              </div>
            );
          })}
        </div>
      </AdminSectionCard>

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
