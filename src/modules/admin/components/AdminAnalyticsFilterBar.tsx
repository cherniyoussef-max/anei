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
import type { AuthorizedAnalyticsOrganizationOption } from "@/server/services/admin-analytics-auth";

interface AdminAnalyticsFilterBarProps {
  locale: Locale;
  isSuperAdmin: boolean;
  organizations: AuthorizedAnalyticsOrganizationOption[];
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
  "Africa/Tunis": { fr: "Africa/Tunis (UTC+1)", ar: "توقيت تونس (UTC+1)" },
  UTC: { fr: "UTC", ar: "التوقيت UTC" },
};

export function AdminAnalyticsFilterBar({
  locale,
  isSuperAdmin,
  organizations,
  selectedOrganizationValue,
  period: initialPeriod,
  fromDate: initialFrom,
  toDate: initialTo,
  timezone: initialTimezone,
}: AdminAnalyticsFilterBarProps) {
  const router = useRouter();
  const ar = locale === "ar";
  const [orgValue, setOrgValue] = useState(selectedOrganizationValue);
  const [period, setPeriod] = useState<AnalyticsPeriod>(initialPeriod);
  const [fromDate, setFromDate] = useState(initialFrom);
  const [toDate, setToDate] = useState(initialTo);
  const [timezone, setTimezone] = useState<AnalyticsTimezone>(initialTimezone);
  const [validationError, setValidationError] = useState<string | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidationError(null);

    const params = new URLSearchParams();
    if (orgValue) {
      params.set("organizationId", orgValue);
    }
    params.set("period", period);
    params.set("timezone", timezone);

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
      params.set("from", fromDate);
      params.set("to", toDate);
    }

    router.push(`/${locale}/admin/analytics?${params.toString()}`);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-[10px] border border-[#DFE5EE] bg-white p-4 mb-5"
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
            {organizations.map((org) => (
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
            {ar ? "المنطقة الزمنية المرجعية" : "Fuseau horaire de référence"}
          </label>
          <select
            id="analytics-timezone-select"
            name="timezone"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value as AnalyticsTimezone)}
            className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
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
            className="min-h-[44px] w-full rounded-[8px] bg-[#2559D6] px-4 py-2 text-sm font-semibold text-white motion-safe:transition-colors hover:bg-[#1745B8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
          >
            {ar ? "تطبيق التصفية" : "Actualiser les indicateurs"}
          </button>
        </div>
      </div>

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
}
