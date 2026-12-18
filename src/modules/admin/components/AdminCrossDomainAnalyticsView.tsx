import Link from "next/link";
import type { Locale } from "@/types";
import {
  ANALYTICS_METRIC_DEFINITIONS,
  type ResolvedAnalyticsWindow,
} from "@/modules/analytics/domain/filters";
import type {
  CrossDomainCohortAnalytics,
  CrossDomainFunnelAnalytics,
  CrossDomainUsageAnalytics,
  FunnelStepRow,
} from "@/server/queries/admin-cross-domain-analytics";

interface AdminCrossDomainAnalyticsViewProps {
  locale: Locale;
  scope: "global" | "organization";
  organizationName: string | null;
  organizationId: string | null;
  orgSearch?: string;
  orgPage?: number;
  window: ResolvedAnalyticsWindow;
  funnel: CrossDomainFunnelAnalytics;
  cohorts: CrossDomainCohortAnalytics;
  usage: CrossDomainUsageAnalytics;
}

const FUNNEL_STEP_LABELS: Record<
  FunnelStepRow["key"],
  { fr: string; ar: string; ruleFr: string; ruleAr: string }
> = {
  contacts_created: {
    fr: "Contacts actifs créés sur la fenêtre",
    ar: "جهات اتصال نشطة منشأة خلال الفترة",
    ruleFr: "Dénominateur de la cohorte d’acquisition",
    ruleAr: "المقام المرجعي لمسار الفترة",
  },
  appointment_booked: {
    fr: "Rendez-vous planifié (hors annulés)",
    ar: "تم حجز موعد (باستثناء الملغاة)",
    ruleFr: "Rendez-vous non-CANCELLED créé avant la borne de fin",
    ruleAr: "موعد غير ملغى مسجل قبل حد النهاية",
  },
  appointment_completed: {
    fr: "Rendez-vous complété",
    ar: "موعد مكتمل",
    ruleFr: "Statut COMPLETED avant la borne de fin",
    ruleAr: "حالة مكتمل قبل حد النهاية",
  },
  assessment_completed: {
    fr: "Évaluation complétée",
    ar: "تقييم مكتمل",
    ruleFr: "Statut COMPLETED dans assessment",
    ruleAr: "تقييم بحالة مكتمل",
  },
  admission_accepted: {
    fr: "Admission acceptée",
    ar: "قبول معتمد",
    ruleFr: "Décision ACCEPTED dans admission",
    ruleAr: "قرار قبول معتمد",
  },
  invitation_consumed: {
    fr: "Compte activé via invitation",
    ar: "حساب مفعّل عبر دعوة",
    ruleFr: "Invitation CONSUMED et compte lié",
    ruleAr: "دعوة مستهلكة ومربوطة بحساب",
  },
  org_enrolled: {
    fr: "Inscription effective (cohorte / CRM org)",
    ar: "تسجيل فعلي في دورة / مجموعة المؤسسة",
    ruleFr: "Activité COURSE_ENROLLED ou inscription liée à une cohorte de l’organisation",
    ruleAr: "تسجيل مرتبط بمجموعة المؤسسة أو نشاط COURSE_ENROLLED",
  },
};

const COHORT_STATUS_LABELS: Record<string, { fr: string; ar: string }> = {
  ACTIVE: { fr: "Active", ar: "نشطة" },
  DRAFT: { fr: "Brouillon", ar: "مسودة" },
  CLOSED: { fr: "Clôturée", ar: "مغلقة" },
  ARCHIVED: { fr: "Archivée", ar: "مؤرشفة" },
};

export function AdminCrossDomainAnalyticsView({
  locale,
  scope,
  organizationName,
  organizationId,
  orgSearch,
  orgPage,
  window,
  funnel,
  cohorts,
  usage,
}: AdminCrossDomainAnalyticsViewProps) {
  const ar = locale === "ar";
  const numFmt = new Intl.NumberFormat(ar ? "ar-TN" : "fr-FR");
  const fmtInt = (val: number) => numFmt.format(val);
  const fmtPct = (val: number | null) => (val === null ? "—" : `${numFmt.format(val)}%`);

  const stagePageHref = (nextStagePage: number) => {
    const params = new URLSearchParams();
    params.set("organizationId", scope === "global" ? "all" : (organizationId ?? ""));
    params.set("period", window.period);
    params.set("timezone", window.timezone);
    if (window.period === "custom") {
      params.set("from", window.fromDate);
      params.set("to", window.toDate);
    }
    if (orgSearch) params.set("orgQ", orgSearch);
    if (orgPage && orgPage > 1) params.set("orgPage", String(orgPage));
    if (nextStagePage > 1) params.set("stagePage", String(nextStagePage));
    return `/${locale}/admin/analytics?${params.toString()}`;
  };

  const maxDailyTotal = Math.max(
    1,
    ...usage.dailyTrend.map((d) => d.crmActivities + d.cohortEnrollments + d.contactsCreated),
  );

  return (
    <div className="space-y-6" dir={ar ? "rtl" : "ltr"}>
      {/* Active Window & Scope Banner */}
      <section
        className="rounded-[10px] border border-[#DFE5EE] bg-[#F1F4F8] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
        aria-label={ar ? "نطاق القياس النشط" : "Contexte de mesure actif"}
      >
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs font-semibold text-[#0B172A]">
            {scope === "global"
              ? ar
                ? `النطاق: جميع المؤسسات (${fmtInt(usage.organizations.activeInScope)} نشطة / ${fmtInt(usage.organizations.totalInScope)} إجمالاً)`
                : `Périmètre : Toutes les organisations (${fmtInt(usage.organizations.activeInScope)} actives / ${fmtInt(usage.organizations.totalInScope)} au total)`
              : ar
                ? `النطاق: مؤسسة ${organizationName ?? ""}`
                : `Périmètre : Organisation ${organizationName ?? ""}`}
          </p>
          <p className="text-xs text-[#68758A]">
            {ar ? "النافذة الزمنية (نصف مفتوحة): " : "Fenêtre active [début, fin) : "}
            <span dir="ltr" className="font-mono font-medium text-[#2D3A4F] tabular-nums">
              {window.fromDate} → {window.toDate} ({window.dayCount} {ar ? "ي" : "j"}, {window.timezone})
            </span>
          </p>
        </div>
        {scope === "organization" && organizationId ? (
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/${locale}/admin/crm/${organizationId}/reports`}
              className="inline-flex min-h-[44px] items-center rounded-[8px] border border-[#C9D2DF] bg-white px-3 py-2 text-xs font-semibold text-[#2D3A4F] hover:border-[#2559D6] hover:text-[#2559D6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
            >
              {ar ? "تقارير المسار CRM" : "Rapports pipeline CRM"}
            </Link>
            <Link
              href={`/${locale}/admin/crm/${organizationId}/cohorts`}
              className="inline-flex min-h-[44px] items-center rounded-[8px] border border-[#C9D2DF] bg-white px-3 py-2 text-xs font-semibold text-[#2D3A4F] hover:border-[#2559D6] hover:text-[#2559D6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
            >
              {ar ? "إدارة المجموعات" : "Gérer les cohortes"}
            </Link>
          </div>
        ) : null}
      </section>

      {/* Executive Summary KPIs */}
      <section aria-labelledby="analytics-kpis-heading">
        <h2 id="analytics-kpis-heading" className="sr-only">
          {ar ? "المؤشرات الرئيسية العابرة للمجالات" : "Indicateurs clés inter-domaines"}
        </h2>
        <div className="admin-kpi-grid">
          <article className="admin-kpi-card">
            <span className="admin-kpi-label">
              {ar ? "جهات الاتصال النشطة المنشأة" : "Contacts actifs créés"}
            </span>
            <strong className="admin-kpi-value tabular-nums">
              {fmtInt(funnel.intakeCohort.activeContactsCreated)}
            </strong>
            <small className="admin-kpi-sub">
              {ar
                ? `مؤرشفة مستبعدة: ${fmtInt(funnel.intakeCohort.archivedContactsCreatedExcluded)} · تسجيلات: ${fmtInt(funnel.intakeCohort.withOrgEnrollment)}`
                : `Archivés exclus : ${fmtInt(funnel.intakeCohort.archivedContactsCreatedExcluded)} · Inscrits : ${fmtInt(funnel.intakeCohort.withOrgEnrollment)}`}
            </small>
          </article>

          <article className="admin-kpi-card">
            <span className="admin-kpi-label">
              {ar ? "إتمام المجموعات (حالة مكتمل)" : "Taux d’achèvement cohortes"}
            </span>
            <strong className="admin-kpi-value tabular-nums">
              {fmtPct(cohorts.summary.overallCompletionRatePercent)}
            </strong>
            <small className="admin-kpi-sub tabular-nums">
              {ar
                ? `${fmtInt(cohorts.summary.completedEnrollments)} / ${fmtInt(cohorts.summary.activeRosterEnrollments)} تسجيل نشط (ملغى مستبعد: ${fmtInt(cohorts.summary.cancelledEnrollmentsExcluded)})`
                : `${fmtInt(cohorts.summary.completedEnrollments)} / ${fmtInt(cohorts.summary.activeRosterEnrollments)} actifs (annulés exclus : ${fmtInt(cohorts.summary.cancelledEnrollmentsExcluded)})`}
            </small>
          </article>

          <article className="admin-kpi-card">
            <span className="admin-kpi-label">
              {ar ? "نسبة تفعيل الفريق التشغيلي" : "Adoption équipe organisation"}
            </span>
            <strong className="admin-kpi-value tabular-nums">
              {fmtPct(usage.memberships.staffAdoptionRatePercent)}
            </strong>
            <small className="admin-kpi-sub tabular-nums">
              {ar
                ? `${fmtInt(usage.memberships.activeContributorsInWindow)} / ${fmtInt(usage.memberships.activeMembers)} عضو نشط خلال الفترة`
                : `${fmtInt(usage.memberships.activeContributorsInWindow)} / ${fmtInt(usage.memberships.activeMembers)} membres actifs sur la fenêtre`}
            </small>
          </article>

          <article className="admin-kpi-card">
            <span className="admin-kpi-label">
              {ar ? "حجم النشاط التشغيلي" : "Activités opérationnelles"}
            </span>
            <strong className="admin-kpi-value tabular-nums">
              {fmtInt(usage.activityInWindow.crmActivitiesTotal + usage.activityInWindow.appointmentEventsTotal)}
            </strong>
            <small className="admin-kpi-sub tabular-nums">
              {ar
                ? `CRM: ${fmtInt(usage.activityInWindow.crmActivitiesTotal)} · مواعيد: ${fmtInt(usage.activityInWindow.appointmentEventsTotal)}`
                : `CRM : ${fmtInt(usage.activityInWindow.crmActivitiesTotal)} · Agenda : ${fmtInt(usage.activityInWindow.appointmentEventsTotal)}`}
            </small>
          </article>
        </div>
      </section>

      {/* Section 1: Cross-Domain Intake Funnel */}
      <section className="rounded-[12px] border border-[#DFE5EE] bg-white p-5 space-y-4" aria-labelledby="funnel-heading">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#DFE5EE] pb-3">
          <div>
            <h2 id="funnel-heading" className="text-base font-bold text-[#0B172A]">
              {ar ? "1. مسار التحويل: من جهة الاتصال إلى التسجيل" : "1. Entonnoir de conversion : du contact à l’inscription"}
            </h2>
            <p className="text-xs text-[#68758A] mt-0.5">
              {ar
                ? "تحليل لمجموعة جهات الاتصال النشطة المنشأة في الفترة ومراحل تقدمها المسجلة فعليًا حتى نهاية الفترة."
                : "Cohorte des contacts actifs créés sur la fenêtre et jalons persistés atteints avant la borne de fin (sans extrapolation par instantané)."}
            </p>
          </div>
          <span className="inline-flex items-center rounded-full bg-[#F1F4F8] px-3 py-1 text-xs font-semibold text-[#2D3A4F] tabular-nums">
            {ar
              ? `المقام: ${fmtInt(funnel.intakeCohort.activeContactsCreated)} جهة اتصال`
              : `Base cohorte : ${fmtInt(funnel.intakeCohort.activeContactsCreated)} contacts`}
          </span>
        </div>

        {/* Accessible bar representation + full data table */}
        {funnel.intakeCohort.activeContactsCreated > 0 ? (
          <div className="space-y-3" role="region" aria-label={ar ? "تمثيل بصري لمراحل المسار" : "Visualisation de l’entonnoir"}>
            {funnel.intakeCohort.steps.map((step) => {
              const label = FUNNEL_STEP_LABELS[step.key];
              const pct = step.rateOfCreatedPercent ?? 0;
              return (
                <div key={step.key} className="space-y-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#2D3A4F]">{ar ? label.ar : label.fr}</span>
                    <span className="font-mono text-[#0B172A] tabular-nums">
                      <strong>{fmtInt(step.count)}</strong>{" "}
                      <span className="text-[#68758A]">({fmtPct(step.rateOfCreatedPercent)})</span>
                    </span>
                  </div>
                  <div
                    className="h-2.5 w-full overflow-hidden rounded-full bg-[#F1F4F8]"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(pct)}
                    aria-label={`${ar ? label.ar : label.fr}: ${fmtPct(step.rateOfCreatedPercent)}`}
                  >
                    <div
                      className="h-full rounded-full bg-[#2559D6]"
                      style={{ inlineSize: `${Math.max(step.count > 0 ? 2 : 0, Math.min(100, pct))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-4 text-sm text-[#68758A]">
            <strong className="block text-[#0B172A]">
              {ar ? "لا توجد جهات اتصال نشطة منشأة في هذه الفترة" : "Aucun contact actif créé sur cette fenêtre"}
            </strong>
            <span>
              {ar
                ? "وسّع الفترة الزمنية أو بدّل المؤسسة لعرض تقدم جهات الاتصال."
                : "Élargissez la plage temporelle ou changez de périmètre pour afficher les jalons de conversion."}
            </span>
          </div>
        )}

        <div className="admin-table-surface">
          <div className="admin-table-scroll">
            <table className="admin-data-table">
              <thead>
                <tr>
                  <th>{ar ? "المرحلة المرجعية" : "Jalon persisté"}</th>
                  <th>{ar ? "التعريف" : "Règle d’inclusion"}</th>
                  <th className="numeric">{ar ? "العدد" : "Contacts"}</th>
                  <th className="numeric">{ar ? "النسبة من المنشأين" : "% de la cohorte"}</th>
                </tr>
              </thead>
              <tbody>
                {funnel.intakeCohort.steps.map((step) => {
                  const meta = FUNNEL_STEP_LABELS[step.key];
                  return (
                    <tr key={step.key}>
                      <td data-label={ar ? "المرحلة المرجعية" : "Jalon persisté"}><strong>{ar ? meta.ar : meta.fr}</strong></td>
                      <td data-label={ar ? "التعريف" : "Règle d’inclusion"} className="text-xs text-[#68758A] whitespace-normal max-w-md">{ar ? meta.ruleAr : meta.ruleFr}</td>
                      <td data-label={ar ? "العدد" : "Contacts"} className="numeric tabular-nums">{fmtInt(step.count)}</td>
                      <td data-label={ar ? "النسبة من المنشأين" : "% de la cohorte"} className="numeric tabular-nums">{fmtPct(step.rateOfCreatedPercent)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Entity Transition Breakdowns in Window */}
        <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-3.5">
            <div className="text-xs font-semibold text-[#68758A]">
              {ar ? "إتمام المواعيد (منشأة)" : "Rendez-vous complétés"}
            </div>
            <div className="mt-1 text-xl font-bold text-[#0B172A] tabular-nums">
              {fmtPct(funnel.lifecycleInWindow.appointments.completionRatePercent)}
            </div>
            <p className="mt-1 text-[11px] text-[#68758A] tabular-nums">
              {ar
                ? `مكتمل: ${fmtInt(funnel.lifecycleInWindow.appointments.completed)} · غير ملغى: ${fmtInt(funnel.lifecycleInWindow.appointments.totalCreated - funnel.lifecycleInWindow.appointments.cancelled)} · ملغى: ${fmtInt(funnel.lifecycleInWindow.appointments.cancelled)}`
                : `Complétés : ${fmtInt(funnel.lifecycleInWindow.appointments.completed)} / ${fmtInt(funnel.lifecycleInWindow.appointments.totalCreated - funnel.lifecycleInWindow.appointments.cancelled)} actifs · Annulés : ${fmtInt(funnel.lifecycleInWindow.appointments.cancelled)}`}
            </p>
          </div>

          <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-3.5">
            <div className="text-xs font-semibold text-[#68758A]">
              {ar ? "إتمام التقييمات" : "Évaluations complétées"}
            </div>
            <div className="mt-1 text-xl font-bold text-[#0B172A] tabular-nums">
              {fmtPct(funnel.lifecycleInWindow.assessments.completionRatePercent)}
            </div>
            <p className="mt-1 text-[11px] text-[#68758A] tabular-nums">
              {ar
                ? `مكتمل: ${fmtInt(funnel.lifecycleInWindow.assessments.completed)} / ${fmtInt(funnel.lifecycleInWindow.assessments.totalCreated)} (مسودة: ${fmtInt(funnel.lifecycleInWindow.assessments.draft)})`
                : `Complétées : ${fmtInt(funnel.lifecycleInWindow.assessments.completed)} / ${fmtInt(funnel.lifecycleInWindow.assessments.totalCreated)} (brouillons : ${fmtInt(funnel.lifecycleInWindow.assessments.draft)})`}
            </p>
          </div>

          <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-3.5">
            <div className="text-xs font-semibold text-[#68758A]">
              {ar ? "قبول ملفات القبول (محسومة)" : "Taux d’acceptation admissions"}
            </div>
            <div className="mt-1 text-xl font-bold text-[#0B172A] tabular-nums">
              {fmtPct(funnel.lifecycleInWindow.admissions.acceptanceRatePercent)}
            </div>
            <p className="mt-1 text-[11px] text-[#68758A] tabular-nums">
              {ar
                ? `مقبولة: ${fmtInt(funnel.lifecycleInWindow.admissions.accepted)} · مرفوضة: ${fmtInt(funnel.lifecycleInWindow.admissions.rejected)} · قيد الانتظار: ${fmtInt(funnel.lifecycleInWindow.admissions.pendingCreated)}`
                : `Acceptées : ${fmtInt(funnel.lifecycleInWindow.admissions.accepted)} / ${fmtInt(funnel.lifecycleInWindow.admissions.decidedTotal)} décidées · En attente : ${fmtInt(funnel.lifecycleInWindow.admissions.pendingCreated)}`}
            </p>
          </div>

          <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-3.5">
            <div className="text-xs font-semibold text-[#68758A]">
              {ar ? "تفعيل الدعوات (غير المسحوبة)" : "Activation des invitations"}
            </div>
            <div className="mt-1 text-xl font-bold text-[#0B172A] tabular-nums">
              {fmtPct(funnel.lifecycleInWindow.invitations.claimRatePercent)}
            </div>
            <p className="mt-1 text-[11px] text-[#68758A] tabular-nums">
              {ar
                ? `مستهلكة: ${fmtInt(funnel.lifecycleInWindow.invitations.consumed)} · مسحوبة مستبعدة: ${fmtInt(funnel.lifecycleInWindow.invitations.revoked)}`
                : `Consommées : ${fmtInt(funnel.lifecycleInWindow.invitations.consumed)} / ${fmtInt(funnel.lifecycleInWindow.invitations.totalCreated - funnel.lifecycleInWindow.invitations.revoked)} · Révoquées : ${fmtInt(funnel.lifecycleInWindow.invitations.revoked)}`}
            </p>
          </div>
        </div>

        {/* Current Pipeline Snapshot (explicitly marked as snapshot, NOT historical conversion) */}
        <div className="pt-2 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#0B172A]">
              {ar ? "التوزيع الحالي لجهات الاتصال حسب المرحلة (لقطة آنية)" : "Répartition actuelle par étape pipeline (instantané)"}
            </h3>
            <span className="text-xs text-[#68758A] tabular-nums">
              {ar
                ? `تحولات مراحل مسجلة في الفترة: ${fmtInt(funnel.lifecycleInWindow.stageTransitionsInWindow.eventCount)} (${fmtInt(funnel.lifecycleInWindow.stageTransitionsInWindow.distinctContactsMoved)} جهة اتصال) · بدون مرحلة: ${fmtInt(funnel.currentStageSnapshot.activeContactsWithoutStage)}`
                : `Transitions journalisées : ${fmtInt(funnel.lifecycleInWindow.stageTransitionsInWindow.eventCount)} (${fmtInt(funnel.lifecycleInWindow.stageTransitionsInWindow.distinctContactsMoved)} contacts) · Sans étape : ${fmtInt(funnel.currentStageSnapshot.activeContactsWithoutStage)}`}
            </span>
          </div>

          {funnel.currentStageSnapshot.stagesTruncated ? (
            <div
              role="status"
              data-testid="analytics-stage-truncation-notice"
              className="rounded-[8px] border border-[#B45309]/40 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-[#92400E]"
            >
              <span>
                {(() => {
                  const snap = funnel.currentStageSnapshot;
                  const totalPages = Math.max(1, Math.ceil(snap.totalStages / snap.stagePageSize));
                  const startIdx = snap.stages.length > 0 ? (snap.stagePage - 1) * snap.stagePageSize + 1 : 0;
                  const endIdx = snap.stages.length > 0 ? startIdx + snap.stages.length - 1 : 0;
                  return ar
                    ? `عرض جزئي لجدول المراحل: الصفوف ${fmtInt(startIdx)}–${fmtInt(endIdx)} من إجمالي ${fmtInt(snap.totalStages)} مرحلة (صفحة ${fmtInt(snap.stagePage)} / ${fmtInt(totalPages)}). تبقى المؤشرات والمجاميع أعلاه محسوبة على كامل النطاق المخوّل.`
                    : `Affichage partiel du tableau des étapes : lignes ${fmtInt(startIdx)}–${fmtInt(endIdx)} sur ${fmtInt(snap.totalStages)} au total (page ${fmtInt(snap.stagePage)} / ${fmtInt(totalPages)}). Les totaux agrégés ci-dessus portent sur l’ensemble du périmètre autorisé.`;
                })()}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {funnel.currentStageSnapshot.stagePage > 1 ? (
                  <Link
                    href={stagePageHref(funnel.currentStageSnapshot.stagePage - 1)}
                    className="inline-flex min-h-[44px] items-center rounded-[8px] border border-[#C9D2DF] bg-white px-3 py-1.5 text-xs font-semibold text-[#2D3A4F] hover:border-[#2559D6] hover:text-[#2559D6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
                  >
                    {ar ? "المراحل السابقة" : "Étapes précédentes"}
                  </Link>
                ) : null}
                {funnel.currentStageSnapshot.hasMoreStages ? (
                  <Link
                    href={stagePageHref(funnel.currentStageSnapshot.stagePage + 1)}
                    className="inline-flex min-h-[44px] items-center rounded-[8px] border border-[#C9D2DF] bg-white px-3 py-1.5 text-xs font-semibold text-[#2D3A4F] hover:border-[#2559D6] hover:text-[#2559D6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
                  >
                    {ar ? "المراحل التالية" : "Étapes suivantes"}
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}

          {funnel.currentStageSnapshot.stages.length > 0 ? (
            <div className="admin-table-surface">
              <div className="admin-table-scroll">
                <table className="admin-data-table">
                  <thead>
                    <tr>
                      {scope === "global" ? <th>{ar ? "المؤسسة" : "Organisation"}</th> : null}
                      <th>{ar ? "المسار" : "Pipeline"}</th>
                      <th>{ar ? "المرحلة" : "Étape"}</th>
                      <th className="numeric">{ar ? "الترتيب" : "Position"}</th>
                      <th className="numeric">{ar ? "جهات الاتصال النشطة حاليًا" : "Contacts actifs actuels"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {funnel.currentStageSnapshot.stages.map((stage) => (
                      <tr key={stage.stageId}>
                        {scope === "global" ? <td data-label={ar ? "المؤسسة" : "Organisation"}>{stage.organizationName}</td> : null}
                        <td data-label={ar ? "المسار" : "Pipeline"}>{stage.pipelineName}</td>
                        <td data-label={ar ? "المرحلة" : "Étape"}><strong>{stage.stageName}</strong></td>
                        <td data-label={ar ? "الترتيب" : "Position"} className="numeric tabular-nums">{fmtInt(stage.position)}</td>
                        <td data-label={ar ? "جهات الاتصال النشطة حاليًا" : "Contacts actifs actuels"} className="numeric tabular-nums">{fmtInt(stage.activeContactCount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#68758A]">
              {funnel.currentStageSnapshot.stagePage > 1 && funnel.currentStageSnapshot.totalStages > 0
                ? ar
                  ? `لا توجد مراحل في الصفحة ${fmtInt(funnel.currentStageSnapshot.stagePage)} (الإجمالي: ${fmtInt(funnel.currentStageSnapshot.totalStages)}).`
                  : `Aucune étape sur la page ${fmtInt(funnel.currentStageSnapshot.stagePage)} (total : ${fmtInt(funnel.currentStageSnapshot.totalStages)}).`
                : ar
                  ? "لا توجد مراحل مسار مهيأة ضمن هذا النطاق."
                  : "Aucune étape de pipeline configurée dans ce périmètre."}
            </p>
          )}
        </div>
      </section>

      {/* Section 2: Cohort Completion */}
      <section className="rounded-[12px] border border-[#DFE5EE] bg-white p-5 space-y-4" aria-labelledby="cohorts-heading">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#DFE5EE] pb-3">
          <div>
            <h2 id="cohorts-heading" className="text-base font-bold text-[#0B172A]">
              {ar ? "2. إتمام المجموعات التكوينية والشهادات" : "2. Achèvement des cohortes et certifications"}
            </h2>
            <p className="text-xs text-[#68758A] mt-0.5">
              {ar
                ? "مبني حصرًا على التسجيلات الفعلية المكتملة (status = completed) ضمن المجموعات غير المؤرشفة. التسجيلات الملغاة مستبعدة."
                : "Calculé uniquement à partir des inscriptions effectivement terminées (enrollments.status = 'completed') sur les cohortes non archivées."}
            </p>
          </div>
          <span className="inline-flex items-center rounded-full bg-[#EAF6F1] px-3 py-1 text-xs font-semibold text-[#14765A] tabular-nums">
            {ar
              ? `${fmtInt(cohorts.summary.cohortsTotalNonArchived)} مجموعة غير مؤرشفة (${fmtInt(cohorts.summary.cohortsArchivedExcluded)} مؤرشفة مستبعدة)`
              : `${fmtInt(cohorts.summary.cohortsTotalNonArchived)} cohortes actives/brouillons/closes (${fmtInt(cohorts.summary.cohortsArchivedExcluded)} archivées exclues)`}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-3.5">
            <div className="text-xs font-semibold text-[#68758A]">{ar ? "إجمالي المنتسبين النشطين" : "Effectif actif des cohortes"}</div>
            <div className="mt-1 text-xl font-bold text-[#0B172A] tabular-nums">{fmtInt(cohorts.summary.activeRosterEnrollments)}</div>
            <p className="mt-1 text-[11px] text-[#68758A] tabular-nums">
              {ar ? `تسجيلات الفترة: ${fmtInt(cohorts.summary.enrollmentsInWindow)}` : `Inscriptions sur fenêtre : ${fmtInt(cohorts.summary.enrollmentsInWindow)}`}
            </p>
          </div>
          <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-3.5">
            <div className="text-xs font-semibold text-[#68758A]">{ar ? "دورات مكتملة فعليًا" : "Formations terminées"}</div>
            <div className="mt-1 text-xl font-bold text-[#0B172A] tabular-nums">{fmtInt(cohorts.summary.completedEnrollments)}</div>
            <p className="mt-1 text-[11px] text-[#68758A] tabular-nums">
              {ar ? `مكتملة خلال الفترة: ${fmtInt(cohorts.summary.completionsInWindow)}` : `Terminées sur fenêtre : ${fmtInt(cohorts.summary.completionsInWindow)}`}
            </p>
          </div>
          <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-3.5">
            <div className="text-xs font-semibold text-[#68758A]">{ar ? "متوسط التقدم الفعلي" : "Progression moyenne"}</div>
            <div className="mt-1 text-xl font-bold text-[#0B172A] tabular-nums">{fmtPct(cohorts.summary.avgProgressPercent)}</div>
            <p className="mt-1 text-[11px] text-[#68758A] tabular-nums">
              {ar ? "محسوب على التسجيلات غير الملغاة" : "Sur inscriptions non annulées"}
            </p>
          </div>
          <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-3.5">
            <div className="text-xs font-semibold text-[#68758A]">{ar ? "الشهادات الصادرة للمجموعات" : "Certificats délivrés"}</div>
            <div className="mt-1 text-xl font-bold text-[#0B172A] tabular-nums">{fmtInt(cohorts.summary.certificatesIssued)}</div>
            <p className="mt-1 text-[11px] text-[#68758A] tabular-nums">
              {ar ? `السعة المعلنة: ${cohorts.summary.cohortsWithCapacity ? fmtInt(cohorts.summary.totalCapacity) : "—"}` : `Capacité déclarée : ${cohorts.summary.cohortsWithCapacity ? fmtInt(cohorts.summary.totalCapacity) : "—"}`}
            </p>
          </div>
        </div>

        {cohorts.cohorts.length > 0 ? (
          <div className="admin-table-surface">
            <div className="admin-table-scroll">
              <table className="admin-data-table">
                <thead>
                  <tr>
                    <th>{ar ? "المجموعة" : "Cohorte"}</th>
                    {scope === "global" ? <th>{ar ? "المؤسسة" : "Organisation"}</th> : null}
                    <th>{ar ? "الدورة" : "Formation"}</th>
                    <th>{ar ? "الحالة" : "Statut"}</th>
                    <th className="numeric">{ar ? "المنتسبون" : "Actifs"}</th>
                    <th className="numeric">{ar ? "مكتمل" : "Terminés"}</th>
                    <th className="numeric">{ar ? "نسبة الإتمام" : "Taux"}</th>
                    <th className="numeric">{ar ? "التقدم" : "Prog. moy."}</th>
                    <th className="numeric">{ar ? "الشهادات" : "Certificats"}</th>
                  </tr>
                </thead>
                <tbody>
                  {cohorts.cohorts.map((row) => {
                    const statusLabel = COHORT_STATUS_LABELS[row.status];
                    return (
                      <tr key={row.cohortId}>
                        <td data-label={ar ? "المجموعة" : "Cohorte"}><strong>{row.cohortName}</strong></td>
                        {scope === "global" ? <td data-label={ar ? "المؤسسة" : "Organisation"}>{row.organizationName ?? "—"}</td> : null}
                        <td data-label={ar ? "الدورة" : "Formation"}>{ar ? row.courseTitleAr : row.courseTitleFr}</td>
                        <td data-label={ar ? "الحالة" : "Statut"}>
                          <span className="inline-flex rounded-full bg-[#F1F4F8] px-2.5 py-0.5 text-[11px] font-semibold text-[#2D3A4F]">
                            {statusLabel ? (ar ? statusLabel.ar : statusLabel.fr) : row.status}
                          </span>
                        </td>
                        <td data-label={ar ? "المنتسبون" : "Actifs"} className="numeric tabular-nums">
                          {fmtInt(row.activeMembers)}
                          {row.capacity ? ` / ${fmtInt(row.capacity)}` : ""}
                        </td>
                        <td data-label={ar ? "مكتمل" : "Terminés"} className="numeric tabular-nums">{fmtInt(row.completedMembers)}</td>
                        <td data-label={ar ? "نسبة الإتمام" : "Taux"} className="numeric tabular-nums">{fmtPct(row.completionRatePercent)}</td>
                        <td data-label={ar ? "التقدم" : "Prog. moy."} className="numeric tabular-nums">{fmtPct(row.avgProgressPercent)}</td>
                        <td data-label={ar ? "الشهادات" : "Certificats"} className="numeric tabular-nums">{fmtInt(row.certificatesIssued)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {cohorts.cohortsTruncated ? (
              <p className="px-4 py-2 text-xs text-[#68758A]">
                {ar
                  ? "يعرض الجدول أحدث 50 مجموعة غير مؤرشفة، بينما تشمل المؤشرات الإجمالية أعلاه جميع المجموعات."
                  : "Affichage limité aux 50 cohortes non archivées les plus récentes ; les totaux ci-dessus agrègent toutes les cohortes du périmètre."}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-4 text-sm text-[#68758A]">
            <strong className="block text-[#0B172A]">
              {ar ? "لا توجد مجموعات مسجلة لهذا النطاق" : "Aucune cohorte enregistrée sur ce périmètre"}
            </strong>
          </div>
        )}
      </section>

      {/* Section 3: Organization Usage & Daily Trend */}
      <section className="rounded-[12px] border border-[#DFE5EE] bg-white p-5 space-y-4" aria-labelledby="usage-heading">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#DFE5EE] pb-3">
          <div>
            <h2 id="usage-heading" className="text-base font-bold text-[#0B172A]">
              {ar ? "3. استخدام المؤسسة والنشاط اليومي" : "3. Utilisation de l’organisation et tendance quotidienne"}
            </h2>
            <p className="text-xs text-[#68758A] mt-0.5">
              {ar
                ? "قياسات مجمّعة للأعضاء والعمليات اليومية دون عرض أي بيانات شخصية للمتعلمين."
                : "Compteurs agrégés d’adoption équipe et de volume opérationnel, sans exposition de données personnelles d’apprenants."}
            </p>
          </div>
          <span className="inline-flex items-center rounded-full bg-[#F1F4F8] px-3 py-1 text-xs font-semibold text-[#2D3A4F] tabular-nums">
            {ar
              ? `أعضاء مسحوبون مستبعدون: ${fmtInt(usage.memberships.revokedMembersExcluded)}`
              : `Adhésions révoquées exclues : ${fmtInt(usage.memberships.revokedMembersExcluded)}`}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-3.5">
            <div className="text-xs font-semibold text-[#68758A]">{ar ? "توزيع الأعضاء النشطين" : "Membres actifs par rôle"}</div>
            <div className="mt-1 text-xl font-bold text-[#0B172A] tabular-nums">{fmtInt(usage.memberships.activeMembers)}</div>
            <p className="mt-1 text-[11px] text-[#68758A] tabular-nums">
              OWNER {fmtInt(usage.memberships.owners)} · MANAGER {fmtInt(usage.memberships.managers)} · STAFF {fmtInt(usage.memberships.staff)} · VIEWER {fmtInt(usage.memberships.viewers)}
            </p>
          </div>

          <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-3.5">
            <div className="text-xs font-semibold text-[#68758A]">{ar ? "تفاعلات CRM المسجلة" : "Actions CRM journalisées"}</div>
            <div className="mt-1 text-xl font-bold text-[#0B172A] tabular-nums">{fmtInt(usage.activityInWindow.crmActivitiesTotal)}</div>
            <p className="mt-1 text-[11px] text-[#68758A] tabular-nums">
              {ar
                ? `مراحل: ${fmtInt(usage.activityInWindow.stageChanges)} · ملاحظات: ${fmtInt(usage.activityInWindow.notesAdded)} · وسوم: ${fmtInt(usage.activityInWindow.tagsAttached)}`
                : `Étapes : ${fmtInt(usage.activityInWindow.stageChanges)} · Notes : ${fmtInt(usage.activityInWindow.notesAdded)} · Tags : ${fmtInt(usage.activityInWindow.tagsAttached)}`}
            </p>
          </div>

          <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-3.5">
            <div className="text-xs font-semibold text-[#68758A]">{ar ? "نسبة نجاح رسائل واتساب الصادرة" : "Succès d’envoi WhatsApp sortant"}</div>
            <div className="mt-1 text-xl font-bold text-[#0B172A] tabular-nums">
              {fmtPct(usage.activityInWindow.whatsappOutboundSuccessRatePercent)}
            </div>
            <p className="mt-1 text-[11px] text-[#68758A] tabular-nums">
              {ar
                ? `مرسل/مسلّم: ${fmtInt(usage.activityInWindow.whatsappOutboundSent + usage.activityInWindow.whatsappOutboundDelivered + usage.activityInWindow.whatsappOutboundRead)} · فشل: ${fmtInt(usage.activityInWindow.whatsappOutboundFailed)} · وارد: ${fmtInt(usage.activityInWindow.whatsappInboundReceived)}`
                : `Expédiés : ${fmtInt(usage.activityInWindow.whatsappOutboundSent + usage.activityInWindow.whatsappOutboundDelivered + usage.activityInWindow.whatsappOutboundRead)} · Échecs : ${fmtInt(usage.activityInWindow.whatsappOutboundFailed)} · Entrants : ${fmtInt(usage.activityInWindow.whatsappInboundReceived)}`}
            </p>
          </div>

          <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-3.5">
            <div className="text-xs font-semibold text-[#68758A]">{ar ? "الحملات والأتمتة" : "Diffusions & automatisations"}</div>
            <div className="mt-1 text-xl font-bold text-[#0B172A] tabular-nums">
              {fmtInt(usage.activityInWindow.broadcastsCreated + usage.activityInWindow.automationRunsSucceeded)}
            </div>
            <p className="mt-1 text-[11px] text-[#68758A] tabular-nums">
              {ar
                ? `حملات: ${fmtInt(usage.activityInWindow.broadcastsCreated)} · أتمتة ناجحة: ${fmtInt(usage.activityInWindow.automationRunsSucceeded)} · متجاوزة: ${fmtInt(usage.activityInWindow.automationRunsSkipped)}`
                : `Campagnes : ${fmtInt(usage.activityInWindow.broadcastsCreated)} · Auto OK : ${fmtInt(usage.activityInWindow.automationRunsSucceeded)} · Ignorées : ${fmtInt(usage.activityInWindow.automationRunsSkipped)}`}
            </p>
          </div>
        </div>

        {/* Accessible Daily Trend Chart + Screen-Reader / Keyboard Table */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#0B172A]">
              {ar ? "النشاط اليومي خلال الفترة" : "Activité quotidienne sur la fenêtre"}
            </h3>
            <span className="text-xs text-[#68758A]" dir="ltr">
              {window.timezone}
            </span>
          </div>

          <div
            className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-4"
            role="img"
            aria-label={
              ar
                ? `مخطط النشاط اليومي من ${window.fromDate} إلى ${window.toDate}`
                : `Graphique d’activité quotidienne du ${window.fromDate} au ${window.toDate}`
            }
          >
            <div className="flex h-28 items-end gap-1 overflow-x-auto pb-1" dir="ltr">
              {usage.dailyTrend.map((point) => {
                const combined = point.crmActivities + point.cohortEnrollments + point.contactsCreated;
                const pct = combined > 0 ? Math.max(8, Math.round((combined / maxDailyTotal) * 100)) : 4;
                return (
                  <div
                    key={point.date}
                    className="flex min-w-[6px] flex-1 flex-col items-center justify-end h-full"
                    title={`${point.date} — CRM: ${point.crmActivities}, Contacts: ${point.contactsCreated}, Cohortes: ${point.cohortEnrollments}, Terminées: ${point.courseCompletions}`}
                  >
                    <span
                      className={`w-full rounded-t-[3px] ${combined > 0 ? "bg-[#2559D6]" : "bg-[#DFE5EE]"}`}
                      style={{ blockSize: `${pct}%` }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-[#68758A] font-mono tabular-nums" dir="ltr">
              <span>{usage.dailyTrend[0]?.date ?? window.fromDate}</span>
              <span>{usage.dailyTrend[usage.dailyTrend.length - 1]?.date ?? window.toDate}</span>
            </div>
          </div>

          <details className="rounded-[10px] border border-[#DFE5EE] bg-white">
            <summary className="min-h-[44px] cursor-pointer px-4 py-3 text-xs font-semibold text-[#2559D6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]">
              {ar ? "عرض جدول الأرقام اليومية الكامل (إتاحة الوصول)" : "Afficher le tableau numérique détaillé par jour (accessibilité)"}
            </summary>
            <div className="admin-table-surface border-t border-[#DFE5EE] rounded-none shadow-none">
              <div className="admin-table-scroll max-h-72 overflow-y-auto">
                <table className="admin-data-table">
                  <thead>
                    <tr>
                      <th>{ar ? "التاريخ" : "Date"}</th>
                      <th className="numeric">{ar ? "جهات اتصال جديدة" : "Nouveaux contacts"}</th>
                      <th className="numeric">{ar ? "أنشطة CRM" : "Activités CRM"}</th>
                      <th className="numeric">{ar ? "تسجيلات المجموعات" : "Inscriptions cohortes"}</th>
                      <th className="numeric">{ar ? "دورات مكتملة" : "Formations terminées"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage.dailyTrend.map((point) => (
                      <tr key={point.date}>
                        <td data-label={ar ? "التاريخ" : "Date"} dir="ltr" className="font-mono tabular-nums">{point.date}</td>
                        <td data-label={ar ? "جهات اتصال جديدة" : "Nouveaux contacts"} className="numeric tabular-nums">{fmtInt(point.contactsCreated)}</td>
                        <td data-label={ar ? "أنشطة CRM" : "Activités CRM"} className="numeric tabular-nums">{fmtInt(point.crmActivities)}</td>
                        <td data-label={ar ? "تسجيلات المجموعات" : "Inscriptions cohortes"} className="numeric tabular-nums">{fmtInt(point.cohortEnrollments)}</td>
                        <td data-label={ar ? "دورات مكتملة" : "Formations terminées"} className="numeric tabular-nums">{fmtInt(point.courseCompletions)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </details>
        </div>
      </section>

      {/* Section 4: Transparent Metric Definitions Dictionary */}
      <section className="rounded-[12px] border border-[#DFE5EE] bg-white p-5 space-y-3" aria-labelledby="definitions-heading">
        <h2 id="definitions-heading" className="text-base font-bold text-[#0B172A]">
          {ar ? "4. قاموس المؤشرات وقواعد الاحتساب" : "4. Dictionnaire des métriques et règles de calcul"}
        </h2>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {ANALYTICS_METRIC_DEFINITIONS.map((def) => (
            <article key={def.id} className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-4 space-y-1.5">
              <h3 className="text-sm font-bold text-[#0B172A]">
                {ar ? def.titleAr : def.titleFr}
              </h3>
              <p className="text-xs text-[#2D3A4F] leading-relaxed">
                {ar ? def.formulaAr : def.formulaFr}
              </p>
              <p className="text-[11px] text-[#68758A]">
                <strong>{ar ? "حالات مستبعدة:" : "Exclusions :"}</strong>{" "}
                {ar ? def.excludedStatesAr : def.excludedStatesFr}
              </p>
              <p className="text-[11px] text-[#68758A] font-mono" dir="ltr">
                {def.sourceTables.join(" · ")}
              </p>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
