import { z } from "zod";

export const analyticsPeriods = ["7d", "30d", "90d", "365d", "custom"] as const;
export type AnalyticsPeriod = (typeof analyticsPeriods)[number];

export const analyticsTimezones = ["Africa/Tunis", "UTC"] as const;
export type AnalyticsTimezone = (typeof analyticsTimezones)[number];

export const MAX_ANALYTICS_CUSTOM_DAYS = 366;
const MIN_CALENDAR_DATE = "2020-01-01";
const MAX_CALENDAR_DATE = "2100-01-01";

const periodDayCounts: Record<Exclude<AnalyticsPeriod, "custom">, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
  "365d": 365,
};

const ymdRegex = /^\d{4}-\d{2}-\d{2}$/;

/** Validates YYYY-MM-DD as a real Gregorian calendar date (e.g. rejects 2026-02-30). */
export function isValidCalendarDate(ymd: string): boolean {
  if (!ymdRegex.test(ymd)) return false;
  if (ymd < MIN_CALENDAR_DATE || ymd > MAX_CALENDAR_DATE) return false;
  const [yStr, mStr, dStr] = ymd.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const probe = new Date(Date.UTC(y, m - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === m - 1 &&
    probe.getUTCDate() === d
  );
}

/** Adds signed calendar days to a validated YYYY-MM-DD string in UTC calendar space. */
export function shiftCalendarDate(ymd: string, deltaDays: number): string {
  const [yStr, mStr, dStr] = ymd.split("-");
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr) + deltaDays));
  return d.toISOString().slice(0, 10);
}

/** Inclusive day count between two validated YYYY-MM-DD strings (`from <= to`). */
export function countCalendarDaysInclusive(fromYmd: string, toYmd: string): number {
  const fromMs = Date.parse(`${fromYmd}T00:00:00.000Z`);
  const toMs = Date.parse(`${toYmd}T00:00:00.000Z`);
  return Math.round((toMs - fromMs) / 86_400_000) + 1;
}

/** Formats `instant` as YYYY-MM-DD inside the documented IANA timezone. */
export function formatInstantInTimezone(instant: Date, timezone: AnalyticsTimezone): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/**
 * Resolves exact UTC instant corresponding to `YYYY-MM-DD 00:00:00.000` in
 * `timezone`. Works reliably regardless of host OS timezone.
 */
export function localMidnightToUtc(ymd: string, timezone: AnalyticsTimezone): Date {
  const [yStr, mStr, dStr] = ymd.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const desiredUtcWallMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0);

  if (timezone === "UTC") {
    return new Date(desiredUtcWallMs);
  }

  // Iterative two-step offset convergence handles fixed-offset and DST zones cleanly.
  const dtf = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  let guessMs = desiredUtcWallMs;
  for (let i = 0; i < 3; i++) {
    const parts = dtf.formatToParts(new Date(guessMs));
    const lookup = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const hour = lookup.hour === "24" ? 0 : Number(lookup.hour);
    const localAsUtcMs = Date.UTC(
      Number(lookup.year),
      Number(lookup.month) - 1,
      Number(lookup.day),
      hour,
      Number(lookup.minute),
      Number(lookup.second),
      0,
    );
    const diffMs = desiredUtcWallMs - localAsUtcMs;
    if (diffMs === 0) break;
    guessMs += diffMs;
  }
  return new Date(guessMs);
}

const organizationIdParamSchema = z.union([z.literal("all"), z.string().uuid()]);

export const analyticsOrgListQuerySchema = z
  .object({
    orgPage: z.coerce.number().int().min(1).max(10_000).default(1),
    orgQ: z.string().trim().max(100).optional(),
  })
  .strict();

export const analyticsFilterQuerySchema = z
  .object({
    organizationId: organizationIdParamSchema.optional(),
    period: z.enum(analyticsPeriods).default("30d"),
    from: z.string().optional(),
    to: z.string().optional(),
    timezone: z.enum(analyticsTimezones).default("Africa/Tunis"),
    stagePage: z.coerce.number().int().min(1).max(10_000).default(1),
    ...analyticsOrgListQuerySchema.shape,
  })
  .strict()
  .superRefine((val, ctx) => {
    const hasFrom = val.from !== undefined && val.from !== "";
    const hasTo = val.to !== undefined && val.to !== "";

    if (val.period === "custom") {
      if (!hasFrom || !hasTo) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["from"],
          message: "Both 'from' and 'to' YYYY-MM-DD dates are required for custom period",
        });
        return;
      }
      if (!isValidCalendarDate(val.from!)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["from"],
          message: "Invalid 'from' calendar date",
        });
      }
      if (!isValidCalendarDate(val.to!)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["to"],
          message: "Invalid 'to' calendar date",
        });
      }
      if (isValidCalendarDate(val.from!) && isValidCalendarDate(val.to!)) {
        if (val.to! < val.from!) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["to"],
            message: "'to' date must be on or after 'from' date",
          });
        } else if (countCalendarDaysInclusive(val.from!, val.to!) > MAX_ANALYTICS_CUSTOM_DAYS) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["to"],
            message: `Custom range cannot exceed ${MAX_ANALYTICS_CUSTOM_DAYS} days`,
          });
        }
      }
    } else if (hasFrom || hasTo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["period"],
        message: "'from' and 'to' are only valid when period=custom",
      });
    }
  });

export type AnalyticsFilterInput = z.infer<typeof analyticsFilterQuerySchema>;

export interface ResolvedAnalyticsWindow {
  period: AnalyticsPeriod;
  timezone: AnalyticsTimezone;
  fromDate: string;
  toDate: string;
  exclusiveEndDate: string;
  dayCount: number;
  startUtc: Date;
  endUtc: Date;
  startIso: string;
  endIso: string;
  intervalSemantics: "half_open_[start,end)";
}

/**
 * Resolves a validated filter into an explicit half-open UTC interval
 * `[startUtc, endUtc)` aligned to whole calendar days in `timezone`.
 */
export function resolveAnalyticsWindow(
  input: Pick<AnalyticsFilterInput, "period" | "from" | "to" | "timezone">,
  now: Date = new Date(),
): ResolvedAnalyticsWindow {
  const timezone = input.timezone;
  let fromDate: string;
  let toDate: string;

  if (input.period === "custom" && input.from && input.to) {
    fromDate = input.from;
    toDate = input.to;
  } else {
    const preset = input.period === "custom" ? "30d" : input.period;
    const days = periodDayCounts[preset];
    toDate = formatInstantInTimezone(now, timezone);
    fromDate = shiftCalendarDate(toDate, -(days - 1));
  }

  const exclusiveEndDate = shiftCalendarDate(toDate, 1);
  const startUtc = localMidnightToUtc(fromDate, timezone);
  const endUtc = localMidnightToUtc(exclusiveEndDate, timezone);

  return {
    period: input.period,
    timezone,
    fromDate,
    toDate,
    exclusiveEndDate,
    dayCount: countCalendarDaysInclusive(fromDate, toDate),
    startUtc,
    endUtc,
    startIso: startUtc.toISOString(),
    endIso: endUtc.toISOString(),
    intervalSemantics: "half_open_[start,end)",
  };
}

export interface AnalyticsMetricDefinition {
  id: string;
  domain: "funnel" | "cohorts" | "usage";
  titleFr: string;
  titleAr: string;
  formulaFr: string;
  formulaAr: string;
  sourceTables: string[];
  excludedStatesFr: string;
  excludedStatesAr: string;
}

export const ANALYTICS_METRIC_DEFINITIONS: readonly AnalyticsMetricDefinition[] = [
  {
    id: "funnel_intake_cohort",
    domain: "funnel",
    titleFr: "Entonnoir d’acquisition vers l’inscription (cohorte créée sur la fenêtre)",
    titleAr: "مسار التحويل من جهة الاتصال إلى التسجيل (مجموعة الفترة)",
    formulaFr:
      "Numérateur : contacts ACTIFS créés dans [début, fin) ayant atteint chaque jalon avant la borne de fin (< fin). Dénominateur : total des contacts ACTIFS créés dans [début, fin).",
    formulaAr:
      "البسط: جهات الاتصال النشطة المنشأة في [البداية، النهاية) التي بلغت كل مرحلة قبل حد النهاية. المقام: إجمالي جهات الاتصال النشطة المنشأة في نفس الفترة.",
    sourceTables: [
      "crm_contact",
      "appointment",
      "assessment",
      "admission",
      "account_invitation",
      "crm_contact_activity",
      "enrollments",
      "cohort_membership",
      "cohort",
    ],
    excludedStatesFr: "Contacts archivés (comptés à part), rendez-vous annulés (CANCELLED), inscriptions annulées (cancelled).",
    excludedStatesAr: "جهات الاتصال المؤرشفة (تُعرض منفصلة)، المواعيد الملغاة، والتسجيلات الملغاة.",
  },
  {
    id: "funnel_entity_rates",
    domain: "funnel",
    titleFr: "Taux de transition des entités sur la fenêtre",
    titleAr: "نسب التحوّل الفعلية للكيانات خلال الفترة",
    formulaFr:
      "Rendez-vous complétés / rendez-vous non annulés créés dans la fenêtre ; évaluations complétées / créées ; admissions acceptées / décidées (acceptées + refusées) ; invitations consommées / non révoquées.",
    formulaAr:
      "المواعيد المكتملة / غير الملغاة المنشأة في الفترة؛ التقييمات المكتملة / المنشأة؛ ملفات القبول المقبولة / المحسومة؛ الدعوات المستهلكة / غير الملغاة.",
    sourceTables: ["appointment", "assessment", "admission", "account_invitation"],
    excludedStatesFr: "Rendez-vous CANCELLED exclus du dénominateur d’achèvement ; décisions PENDING exclues du taux d’acceptation ; invitations REVOKED exclues du taux d’activation.",
    excludedStatesAr: "المواعيد الملغاة مستبعدة من مقام الإتمام؛ ملفات القبول قيد الانتظار مستبعدة من نسبة القبول؛ الدعوات المسحوبة مستبعدة من نسبة التفعيل.",
  },
  {
    id: "funnel_stage_snapshot",
    domain: "funnel",
    titleFr: "Répartition actuelle par étape pipeline (instantané)",
    titleAr: "التوزيع الحالي لجهات الاتصال حسب المرحلة (لقطة آنية)",
    formulaFr:
      "Effectif courant des contacts ACTIFS par étape dans crm_contact.current_stage_id (non interprété comme une conversion historique) + volume de transitions STAGE_CHANGED journalisées sur la fenêtre.",
    formulaAr:
      "العدد الحالي لجهات الاتصال النشطة في كل مرحلة (لا يُحتسب كتحويل تاريخي) مع عدد تحولات STAGE_CHANGED المسجلة في الفترة.",
    sourceTables: ["crm_pipeline", "crm_pipeline_stage", "crm_contact", "crm_contact_activity"],
    excludedStatesFr: "Contacts archivés exclus de la répartition active.",
    excludedStatesAr: "تُستبعد جهات الاتصال المؤرشفة من التوزيع النشط.",
  },
  {
    id: "cohort_completion",
    domain: "cohorts",
    titleFr: "Achèvement des cohortes (règle réelle de fin de formation)",
    titleAr: "إتمام المجموعات (وفق قاعدة الإتمام الفعلية للدورة)",
    formulaFr:
      "Inscriptions de cohorte au statut enrollments.status = 'completed' (< fin) divisées par les inscriptions actives + complétées de la cohorte (cohortes non archivées). Les tentatives de quiz ou vues de leçons seules ne comptent jamais comme formation terminée.",
    formulaAr:
      "التسجيلات ذات الحالة المكتملة فعليًا (status = 'completed') مقسومة على التسجيلات النشطة والمكتملة ضمن المجموعات غير المؤرشفة. لا تُحتسب محاولات الاختبار أو مشاهدة الدروس وحدها كإتمام.",
    sourceTables: ["cohort", "cohort_membership", "enrollments", "courses", "certificates"],
    excludedStatesFr: "Cohortes ARCHIVED comptées séparément ; inscriptions cancelled exclues du dénominateur ; null affiché quand l’effectif vaut 0.",
    excludedStatesAr: "تُفصل المجموعات المؤرشفة؛ وتُستبعد التسجيلات الملغاة من المقام؛ يُعرض — عند انعدام المسجلين.",
  },
  {
    id: "organization_usage",
    domain: "usage",
    titleFr: "Utilisation et adoption opérationnelle de l’organisation",
    titleAr: "استخدام المؤسسة ونشاط الفريق التشغيلي",
    formulaFr:
      "Contributeurs actifs : membres ACTIVE distincts ayant enregistré au moins une action CRM (crm_contact_activity) ou d’agenda (appointment_event) sur [début, fin), divisés par le total des membres ACTIVE ; volumes opérationnels et série quotidienne sur la même fenêtre.",
    formulaAr:
      "المساهمون النشطون: الأعضاء النشطون الذين سجلوا نشاطًا واحدًا على الأقل في إدارة العملاء أو المواعيد خلال الفترة مقسومين على إجمالي الأعضاء النشطين؛ مع أحجام العمليات والسلسلة اليومية.",
    sourceTables: [
      "organization_membership",
      "crm_contact_activity",
      "appointment_event",
      "whatsapp_message",
      "crm_broadcast",
      "crm_automation_run",
      "cohort_membership",
      "enrollments",
    ],
    excludedStatesFr: "Adhésions REVOKED exclues des membres actifs ; campagnes CANCELLED exclues des diffusions.",
    excludedStatesAr: "العضويات المسحوبة مستبعدة من الأعضاء النشطين؛ والحملات الملغاة مستبعدة من البث.",
  },
] as const;
