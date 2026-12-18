"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { Locale } from "@/types";
import {
  analyticsPeriods,
  analyticsTimezones,
  type AnalyticsPeriod,
  type AnalyticsTimezone,
} from "@/modules/analytics/domain/filters";
import type { AuthorizedOrganizationsPage } from "@/server/services/admin-analytics-auth";
import { AdminFilterSheet } from "@/components/admin/AdminFilterSheet";

interface AdminAnalyticsFilterBarProps {
  locale: Locale;
  isSuperAdmin: boolean;
  authorizedOrganizations: AuthorizedOrganizationsPage;
  selectedOrganization: { id: string; name: string; status: string } | null;
  selectedOrganizationValue: string;
  period: AnalyticsPeriod;
  fromDate: string;
  toDate: string;
  timezone: AnalyticsTimezone;
}

const PERIOD_LABELS: Record<AnalyticsPeriod, { fr: string; ar: string }> = {
  "7d": { fr: "7 derniers jours", ar: "آخر 7 أيام" },
  "30d": { fr: "30 derniers jours", ar: "آخر 30 يومًا" },
  "90d": { fr: "90 derniers jours", ar: "آخر 90 يومًا" },
  "365d": { fr: "365 derniers jours", ar: "آخر 365 يومًا" },
  custom: { fr: "Plage personnalisée", ar: "نطاق مخصص" },
};

const TZ_LABELS: Record<AnalyticsTimezone, { fr: string; ar: string }> = {
  "Africa/Tunis": { fr: "Heure de Tunis (UTC+1)", ar: "توقيت تونس (UTC+1)" },
  UTC: { fr: "UTC", ar: "التوقيت UTC" },
};

export function AdminAnalyticsFilterBar({
  locale,
  isSuperAdmin,
  authorizedOrganizations,
  selectedOrganization,
  selectedOrganizationValue,
  period: initialPeriod,
  fromDate: initialFrom,
  toDate: initialTo,
  timezone: initialTimezone,
}: AdminAnalyticsFilterBarProps) {
  const router = useRouter();
  const ar = locale === "ar";
  const numFmt = new Intl.NumberFormat(ar ? "ar-TN" : "fr-FR");

  const [orgValue, setOrgValue] = useState(selectedOrganizationValue);
  const [orgSearch, setOrgSearch] = useState(authorizedOrganizations.search);
  const [period, setPeriod] = useState<AnalyticsPeriod>(initialPeriod);
  const [fromDate, setFromDate] = useState(initialFrom);
  const [toDate, setToDate] = useState(initialTo);
  const [timezone, setTimezone] = useState<AnalyticsTimezone>(initialTimezone);
  const [validationError, setValidationError] = useState<string | null>(null);

  const selectedMissingFromPage =
    Boolean(selectedOrganization) &&
    selectedOrganizationValue !== "all" &&
    !authorizedOrganizations.items.some((org) => org.id === selectedOrganization?.id);

  const showOrgNavigator =
    authorizedOrganizations.truncated ||
    Boolean(authorizedOrganizations.search) ||
    authorizedOrganizations.total > 10 ||
    isSuperAdmin;

  function buildParams(overrides?: { orgPage?: number; orgQ?: string }) {
    const params = new URLSearchParams();
    if (orgValue) {
      params.set("organizationId", orgValue);
    }
    params.set("period", period);
    params.set("timezone", timezone);

    if (period === "custom") {
      params.set("from", fromDate);
      params.set("to", toDate);
    }

    const q = (overrides?.orgQ ?? orgSearch).trim();
    if (q) {
      params.set("orgQ", q);
    }
    const targetOrgPage = overrides?.orgPage ?? 1;
    if (targetOrgPage > 1) {
      params.set("orgPage", String(targetOrgPage));
    }
    return params;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidationError(null);

    if (period === "custom") {
      if (!fromDate || !toDate) {
        setValidationError(
          ar ? "يرجى تحديد تاريخي البداية والنهاية." : "Veuillez renseigner les deux dates de la plage.",
        );
        return;
      }
      if (toDate < fromDate) {
        setValidationError(
          ar ? "تاريخ النهاية يجب أن يكون بعد تاريخ البداية." : "La date de fin doit suivre la date de début.",
        );
        return;
      }
    }

    const searchChanged = orgSearch.trim() !== authorizedOrganizations.search;
    const params = buildParams({
      orgPage: searchChanged ? 1 : authorizedOrganizations.page,
    });
    router.push(`/${locale}/admin/analytics?${params.toString()}`);
  }

  function navigateOrgListPage(nextOrgPage: number) {
    setValidationError(null);
    const params = buildParams({ orgPage: nextOrgPage });
    router.push(`/${locale}/admin/analytics?${params.toString()}`);
  }

  const orgStart =
    authorizedOrganizations.items.length > 0
      ? (authorizedOrganizations.page - 1) * authorizedOrganizations.pageSize + 1
      : 0;
  const orgEnd =
    authorizedOrganizations.items.length > 0
      ? orgStart + authorizedOrganizations.items.length - 1
      : 0;
  const totalOrgPages = Math.max(
    1,
    Math.ceil(authorizedOrganizations.total / authorizedOrganizations.pageSize),
  );

  const activeSummaryPeriod = PERIOD_LABELS[period] ? (ar ? PERIOD_LABELS[period].ar : PERIOD_LABELS[period].fr) : period;
  const activeCount =
    (orgValue && orgValue !== "all" ? 1 : 0) +
    (period !== "30d" ? 1 : 0) +
    (timezone !== "Africa/Tunis" ? 1 : 0) +
    (orgSearch ? 1 : 0);

  const filterForm = (
    <form
      onSubmit={handleSubmit}
      className="rounded-[10px] sm:border sm:border-[#DFE5EE] sm:bg-white sm:p-4 sm:mb-5"
      aria-label={ar ? "مرشحات التحليلات" : "Filtres d’analyse"}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
        <div className="flex flex-col gap-1.5 min-w-0">
          <label
            htmlFor="analytics-org-select"
            className="text-xs font-semibold text-[#2D3A4F]"
          >
            {ar ? "نطاق المؤسسة" : "Périmètre organisation"}
          </label>
          <select
            id="analytics-org-select"
            name="organizationId"
            value={orgValue}
            onChange={(e) => setOrgValue(e.target.value)}
            className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
          >
            {isSuperAdmin ? (
              <option value="all">
                {ar ? "جميع المؤسسات (شامل — SUPER_ADMIN)" : "Toutes les organisations (Global — SUPER_ADMIN)"}
              </option>
            ) : null}
            {selectedMissingFromPage && selectedOrganization ? (
              <option value={selectedOrganization.id}>
                {selectedOrganization.name}
                {selectedOrganization.status === "SUSPENDED" ? (ar ? " (معلّقة)" : " (Suspendue)") : ""}
              </option>
            ) : null}
            {authorizedOrganizations.items.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name}
                {org.status === "SUSPENDED" ? (ar ? " (معلّقة)" : " (Suspendue)") : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          <label
            htmlFor="analytics-period-select"
            className="text-xs font-semibold text-[#2D3A4F]"
          >
            {ar ? "الفترة الزمنية" : "Période"}
          </label>
          <select
            id="analytics-period-select"
            name="period"
            value={period}
            onChange={(e) => setPeriod(e.target.value as AnalyticsPeriod)}
            className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
          >
            {analyticsPeriods.map((p) => (
              <option key={p} value={p}>
                {ar ? PERIOD_LABELS[p].ar : PERIOD_LABELS[p].fr}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          <label
            htmlFor="analytics-timezone-select"
            className="text-xs font-semibold text-[#2D3A4F]"
          >
            {ar ? "التوقيت المرجعي" : "Fuseau horaire"}
          </label>
          <select
            id="analytics-timezone-select"
            name="timezone"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value as AnalyticsTimezone)}
            className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--admin-primary)]"
          >
            {analyticsTimezones.map((tz) => (
              <option key={tz} value={tz}>
                {ar ? TZ_LABELS[tz].ar : TZ_LABELS[tz].fr}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-end">
          <button
            type="submit"
            className="min-h-[44px] w-full rounded-[8px] bg-[var(--admin-primary)] px-4 py-2 text-sm font-semibold text-white motion-safe:transition-colors hover:bg-[var(--admin-primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--admin-primary)]"
          >
            {ar ? "تطبيق التصفية" : "Actualiser les indicateurs"}
          </button>
        </div>
      </div>

      {showOrgNavigator ? (
        <div className="mt-3 border-t border-[#DFE5EE] pt-3 space-y-2.5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-1 flex-col gap-1.5 min-w-[210px] max-w-md">
              <label htmlFor="analytics-org-search" className="text-xs font-semibold text-[#2D3A4F]">
                {ar ? "تصفية قائمة المؤسسات (بالاسم أو المعرف)" : "Rechercher dans les organisations (nom ou slug)"}
              </label>
              <div className="flex gap-2">
                <input
                  id="analytics-org-search"
                  type="search"
                  name="orgQ"
                  value={orgSearch}
                  onChange={(e) => setOrgSearch(e.target.value)}
                  placeholder={ar ? "ابحث عن مؤسسة..." : "Filtrer les organisations…"}
                  className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
                />
                {authorizedOrganizations.search ? (
                  <button
                    type="button"
                    onClick={() => {
                      setOrgSearch("");
                      const params = buildParams({ orgQ: "", orgPage: 1 });
                      router.push(`/${locale}/admin/analytics?${params.toString()}`);
                    }}
                    className="min-h-[44px] shrink-0 rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-xs font-semibold text-[#2D3A4F] hover:border-[#2559D6] hover:text-[#2559D6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
                  >
                    {ar ? "مسح" : "Effacer"}
                  </button>
                ) : null}
              </div>
            </div>

            {authorizedOrganizations.truncated || authorizedOrganizations.page > 1 ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={authorizedOrganizations.page <= 1}
                  onClick={() => navigateOrgListPage(authorizedOrganizations.page - 1)}
                  className="min-h-[44px] rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-xs font-semibold text-[#2D3A4F] disabled:opacity-45 hover:enabled:border-[#2559D6] hover:enabled:text-[#2559D6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
                >
                  {ar ? "المؤسسات السابقة" : "Orgs précédentes"}
                </button>
                <span className="text-xs font-medium text-[#2D3A4F] tabular-nums">
                  {ar
                    ? `صفحة ${numFmt.format(authorizedOrganizations.page)} / ${numFmt.format(totalOrgPages)}`
                    : `Page ${numFmt.format(authorizedOrganizations.page)} / ${numFmt.format(totalOrgPages)}`}
                </span>
                <button
                  type="button"
                  disabled={!authorizedOrganizations.hasMore}
                  onClick={() => navigateOrgListPage(authorizedOrganizations.page + 1)}
                  className="min-h-[44px] rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-xs font-semibold text-[#2D3A4F] disabled:opacity-45 hover:enabled:border-[#2559D6] hover:enabled:text-[#2559D6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
                >
                  {ar ? "المؤسسات التالية" : "Orgs suivantes"}
                </button>
              </div>
            ) : null}
          </div>

          {authorizedOrganizations.truncated ? (
            <div
              role="status"
              data-testid="analytics-org-truncation-notice"
              className="rounded-[8px] border border-[#B45309]/40 bg-amber-50 px-3 py-2 text-xs text-[#92400E]"
            >
              {ar
                ? `قائمة المؤسسات جزئية: عرض ${numFmt.format(orgStart)}–${numFmt.format(orgEnd)} من إجمالي ${numFmt.format(authorizedOrganizations.total)} مؤسسة مخوّلة (صفحة ${numFmt.format(authorizedOrganizations.page)} / ${numFmt.format(totalOrgPages)}). استخدم البحث أو أزرار التصفح للوصول إلى بقية المؤسسات.`
                : `Liste d’organisations partielle : éléments ${numFmt.format(orgStart)}–${numFmt.format(orgEnd)} sur ${numFmt.format(authorizedOrganizations.total)} au total (page ${numFmt.format(authorizedOrganizations.page)} / ${numFmt.format(totalOrgPages)}). Utilisez la recherche ou la pagination ci-dessus pour accéder aux autres organisations.`}
            </div>
          ) : authorizedOrganizations.search && authorizedOrganizations.items.length === 0 ? (
            <p role="status" className="text-xs text-[#68758A]">
              {ar
                ? "لا توجد مؤسسة تطابق عبارة البحث ضمن نطاق صلاحياتك."
                : "Aucune organisation autorisée ne correspond à cette recherche."}
            </p>
          ) : null}
        </div>
      ) : null}

      {period === "custom" ? (
        <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[#DFE5EE] pt-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="analytics-from-date" className="text-xs font-semibold text-[#2D3A4F]">
              {ar ? "من تاريخ (شامل)" : "Du (inclus)"}
            </label>
            <input
              id="analytics-from-date"
              type="date"
              name="from"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              dir="ltr"
              className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A] tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="analytics-to-date" className="text-xs font-semibold text-[#2D3A4F]">
              {ar ? "إلى تاريخ (شامل، حد أقصى 366 يومًا)" : "Au (inclus, max 366 j)"}
            </label>
            <input
              id="analytics-to-date"
              type="date"
              name="to"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              dir="ltr"
              className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A] tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
            />
          </div>
        </div>
      ) : null}

      {validationError ? (
        <p role="alert" className="mt-3 rounded-[8px] border border-[#B91C1C]/30 bg-red-50 px-3 py-2 text-xs font-medium text-[#B91C1C]">
          {validationError}
        </p>
      ) : null}
    </form>
  );

  return (
    <>
      <div className="sm:hidden mb-4 flex items-center justify-between gap-2 rounded-[10px] border border-[#DFE5EE] bg-white px-3.5 py-2.5">
        <div className="min-w-0 text-xs text-[#2D3A4F]">
          <span className="font-semibold text-[#0B172A] block truncate">
            {selectedOrganization ? selectedOrganization.name : (ar ? "جميع المؤسسات" : "Toutes les organisations")}
          </span>
          <span className="text-[#68758A]">{activeSummaryPeriod}</span>
        </div>
        <AdminFilterSheet
          locale={locale}
          activeCount={activeCount}
          resetHref={`/${locale}/admin/analytics`}
          title={ar ? "مرشحات التحليلات" : "Filtres d’analyse"}
        >
          {filterForm}
        </AdminFilterSheet>
      </div>
      <div className="hidden sm:block">{filterForm}</div>
    </>
  );
}
