import { z } from "zod";

export const PRACTITIONER_MODALITIES = ["ONLINE", "IN_PERSON", "HOME", "SCHOOL"] as const;
export type PractitionerModality = (typeof PRACTITIONER_MODALITIES)[number];

export const EXCEPTION_REASONS = ["HOLIDAY", "UNAVAILABLE", "EXTRA"] as const;
export type ExceptionReason = (typeof EXCEPTION_REASONS)[number];

export const AVAILABILITY_STATUS_LABELS = [
  "IMMEDIATE_FULL_TIME",
  "WEEKDAYS",
  "WEEKENDS_AND_EVENINGS",
  "UNAVAILABLE",
] as const;
export type AvailabilityStatusLabel = (typeof AVAILABILITY_STATUS_LABELS)[number];

export const ACCEPTED_MODALITIES_ENUM = ["BOTH", "IN_PERSON_ONLY", "ONLINE_ONLY"] as const;
export type AcceptedModalities = (typeof ACCEPTED_MODALITIES_ENUM)[number];

export const TUNIS_TIMEZONE = "Africa/Tunis";
export const BLOCKING_BOOKING_STATUSES = [
  "AWAITING_PAYMENT",
  "AWAITING_PRACTITIONER_CONFIRMATION",
  "PENDING",
  "CONFIRMED",
] as const;

export const PRACTITIONER_PENDING_BOOKING_STATUSES = [
  "AWAITING_PRACTITIONER_CONFIRMATION",
  "PENDING",
] as const;

export function isPractitionerPendingBookingStatus(status: string): boolean {
  return (PRACTITIONER_PENDING_BOOKING_STATUSES as readonly string[]).includes(status);
}

export function isBookingBlockingSlot(
  booking: { status: string; holdExpiresAt?: Date | string | null },
  now: Date = new Date(),
): boolean {
  if (booking.status === "AWAITING_PAYMENT") {
    if (!booking.holdExpiresAt) return false;
    const expiresMs =
      booking.holdExpiresAt instanceof Date
        ? booking.holdExpiresAt.getTime()
        : new Date(booking.holdExpiresAt).getTime();
    return Number.isFinite(expiresMs) && expiresMs > now.getTime();
  }
  return (BLOCKING_BOOKING_STATUSES as readonly string[]).includes(booking.status);
}

export const availabilityRuleInputSchema = z
  .object({
    weekday: z.number().int().min(0).max(6),
    startMinute: z.number().int().min(0).max(1439),
    endMinute: z.number().int().min(1).max(1440),
    slotMinutes: z.number().int().min(15).max(240).default(45),
    modality: z.enum(PRACTITIONER_MODALITIES),
    timezone: z.literal(TUNIS_TIMEZONE).default(TUNIS_TIMEZONE),
    active: z.boolean().default(true),
  })
  .strict()
  .refine((r) => r.endMinute > r.startMinute, {
    message: "endMinute_must_be_greater_than_startMinute",
    path: ["endMinute"],
  })
  .refine((r) => r.endMinute - r.startMinute >= r.slotMinutes, {
    message: "range_shorter_than_slot_minutes",
    path: ["endMinute"],
  });

export type AvailabilityRuleInput = z.infer<typeof availabilityRuleInputSchema>;

export const availabilityExceptionInputSchema = z
  .object({
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "invalid_date"),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "invalid_date"),
    allDay: z.boolean().default(true),
    startMinute: z.number().int().min(0).max(1439).nullable().optional(),
    endMinute: z.number().int().min(1).max(1440).nullable().optional(),
    reason: z.enum(EXCEPTION_REASONS).default("UNAVAILABLE"),
    modality: z.enum(PRACTITIONER_MODALITIES).nullable().optional(),
    labelFr: z.string().trim().max(160).nullable().optional(),
    labelAr: z.string().trim().max(160).nullable().optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.endDate < val.startDate) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "endDate_before_startDate", path: ["endDate"] });
    }
    if (val.allDay) {
      if (val.startMinute != null || val.endMinute != null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "allDay_cannot_have_minutes", path: ["startMinute"] });
      }
    } else {
      if (val.startMinute == null || val.endMinute == null || val.endMinute <= val.startMinute) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "invalid_time_window", path: ["endMinute"] });
      }
    }
  });

export type AvailabilityExceptionInput = z.infer<typeof availabilityExceptionInputSchema>;

export interface AvailabilityRuleRecord {
  id?: string;
  weekday: number;
  startMinute: number;
  endMinute: number;
  slotMinutes: number;
  modality: PractitionerModality;
  timezone?: string;
  active: boolean;
}

export interface AvailabilityExceptionRecord {
  id?: string;
  startDate: string;
  endDate: string;
  allDay: boolean;
  startMinute: number | null;
  endMinute: number | null;
  reason: ExceptionReason;
  modality: PractitionerModality | null;
  labelFr?: string | null;
  labelAr?: string | null;
}

export interface BookedSlotInput {
  requestedDate: string;
  requestedTimeSlot: string;
  status: string;
  holdExpiresAt?: Date | string | null;
  durationMinutes?: number;
}

export interface FreeSlot {
  date: string;
  weekday: number;
  startMinute: number;
  endMinute: number;
  startTime: string;
  endTime: string;
  slotMinutes: number;
  modality: PractitionerModality;
  startAtIso: string;
  endAtIso: string;
}

export type LegacyWeeklySchedule = Record<string, { enabled: boolean; slots: string[] }>;

export function formatMinutesHHMM(minute: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.trunc(minute)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, "0");
  const mm = String(clamped % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function parseHHMMToMinutes(value: string): number | null {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 24 || mm < 0 || mm >= 60) {
    return null;
  }
  const total = hh * 60 + mm;
  return total >= 0 && total <= 1440 ? total : null;
}

/**
 * Tunisia (`Africa/Tunis`) has no DST and stays strictly at UTC+01:00.
 * Using explicit `Africa/Tunis` formatting keeps server and test behavior identical.
 */
export function getTunisNowParts(now: Date = new Date()): {
  dateIso: string;
  minutesSinceMidnight: number;
  weekday: number;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TUNIS_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const map = new Map(parts.map((p) => [p.type, p.value]));
  const year = map.get("year") ?? "1970";
  const month = map.get("month") ?? "01";
  const day = map.get("day") ?? "01";
  const hourRaw = Number(map.get("hour") ?? "0");
  const hour = hourRaw === 24 ? 0 : hourRaw;
  const minute = Number(map.get("minute") ?? "0");
  const dateIso = `${year}-${month}-${day}`;
  return {
    dateIso,
    minutesSinceMidnight: hour * 60 + minute,
    weekday: getIsoWeekday(dateIso),
  };
}

export function getIsoWeekday(dateIso: string): number {
  const d = new Date(`${dateIso}T12:00:00Z`);
  return d.getUTCDay();
}

export function addDaysIso(dateIso: string, days: number): string {
  const d = new Date(`${dateIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Validates that no two active rules for the same `(weekday, modality)` overlap.
 * Adjacent ranges (e.g. 09:00-12:00 and 12:00-14:00) do not overlap.
 */
export function validateNoOverlappingRules(
  rules: ReadonlyArray<{
    weekday: number;
    modality: PractitionerModality;
    startMinute: number;
    endMinute: number;
    active?: boolean;
  }>,
): { valid: true } | { valid: false; weekday: number; modality: PractitionerModality } {
  const groups = new Map<string, Array<{ startMinute: number; endMinute: number }>>();
  for (const r of rules) {
    if (r.active === false) continue;
    const key = `${r.weekday}:${r.modality}`;
    const list = groups.get(key) ?? [];
    list.push({ startMinute: r.startMinute, endMinute: r.endMinute });
    groups.set(key, list);
  }
  for (const [key, intervals] of groups) {
    intervals.sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);
    for (let i = 1; i < intervals.length; i += 1) {
      if (intervals[i].startMinute < intervals[i - 1].endMinute) {
        const [w, mod] = key.split(":");
        return { valid: false, weekday: Number(w), modality: mod as PractitionerModality };
      }
    }
  }
  return { valid: true };
}

/**
 * Converts structured rules back into the legacy `weekly_schedule` jsonb map so
 * deprecated readers continue working without drift.
 */
export function rulesToLegacyWeeklySchedule(
  rules: ReadonlyArray<AvailabilityRuleRecord>,
  availabilityStatusLabel?: string | null,
): LegacyWeeklySchedule {
  const schedule: LegacyWeeklySchedule = {};
  for (let day = 0; day <= 6; day += 1) {
    schedule[String(day)] = { enabled: false, slots: [] };
  }
  if (availabilityStatusLabel === "UNAVAILABLE") {
    return schedule;
  }

  const slotsByDay = new Map<number, Set<string>>();
  for (const rule of rules) {
    if (!rule.active || rule.slotMinutes < 15) continue;
    let set = slotsByDay.get(rule.weekday);
    if (!set) {
      set = new Set<string>();
      slotsByDay.set(rule.weekday, set);
    }
    for (let m = rule.startMinute; m + rule.slotMinutes <= rule.endMinute; m += rule.slotMinutes) {
      set.add(formatMinutesHHMM(m));
    }
  }

  for (const [day, set] of slotsByDay.entries()) {
    const sorted = Array.from(set).sort();
    schedule[String(day)] = { enabled: sorted.length > 0, slots: sorted };
  }
  return schedule;
}

/**
 * Pure backfill mapping: converts legacy `weekly_schedule` + `accepted_modalities`
 * into merged, non-overlapping `AvailabilityRuleInput[]`.
 */
export function legacyWeeklyScheduleToRules(
  weeklySchedule: LegacyWeeklySchedule | null | undefined,
  acceptedModalities: string | null | undefined,
  slotMinutes: number,
): AvailabilityRuleInput[] {
  if (!weeklySchedule) return [];
  const safeSlotMinutes = Math.max(15, Math.min(240, Math.trunc(slotMinutes || 45)));
  const modalities: PractitionerModality[] =
    acceptedModalities === "ONLINE_ONLY"
      ? ["ONLINE"]
      : acceptedModalities === "IN_PERSON_ONLY"
        ? ["IN_PERSON"]
        : ["IN_PERSON", "ONLINE"];

  const out: AvailabilityRuleInput[] = [];
  for (const [dayKey, dayVal] of Object.entries(weeklySchedule)) {
    const weekday = Number(dayKey);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) continue;
    if (!dayVal?.enabled || !Array.isArray(dayVal.slots) || dayVal.slots.length === 0) continue;

    const rawIntervals: Array<{ startMinute: number; endMinute: number }> = [];
    for (const slot of dayVal.slots) {
      const startMinute = parseHHMMToMinutes(slot);
      if (startMinute === null || startMinute >= 1440) continue;
      const endMinute = Math.min(1440, startMinute + safeSlotMinutes);
      if (endMinute > startMinute) {
        rawIntervals.push({ startMinute, endMinute });
      }
    }
    if (rawIntervals.length === 0) continue;

    rawIntervals.sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);
    const merged: Array<{ startMinute: number; endMinute: number }> = [];
    for (const interval of rawIntervals) {
      const last = merged[merged.length - 1];
      if (!last || interval.startMinute > last.endMinute) {
        merged.push({ ...interval });
      } else {
        last.endMinute = Math.max(last.endMinute, interval.endMinute);
      }
    }

    for (const modality of modalities) {
      for (const range of merged) {
        if (range.endMinute - range.startMinute >= safeSlotMinutes) {
          out.push({
            weekday,
            startMinute: range.startMinute,
            endMinute: range.endMinute,
            slotMinutes: safeSlotMinutes,
            modality,
            timezone: TUNIS_TIMEZONE,
            active: true,
          });
        }
      }
    }
  }

  return out;
}

function parseBookingInterval(
  booking: BookedSlotInput,
  defaultSlotMinutes: number,
): { startMinute: number; endMinute: number } | null {
  const startMinute = parseHHMMToMinutes(booking.requestedTimeSlot);
  if (startMinute === null) return null;
  let duration = booking.durationMinutes ?? defaultSlotMinutes;
  const minMatch = booking.requestedTimeSlot.match(/\((\d+)m\)/);
  if (minMatch) {
    duration = Number(minMatch[1]);
  } else if (/-\s*1h/i.test(booking.requestedTimeSlot)) {
    duration = 60;
  }
  const safeDuration = Math.max(15, Math.min(240, duration));
  return { startMinute, endMinute: Math.min(1440, startMinute + safeDuration) };
}

/**
 * Pure free-slot calculator: (rules + EXTRA exceptions) - (HOLIDAY/UNAVAILABLE exceptions)
 * - (blocking bookings) - (past slots in Africa/Tunis).
 */
export function computeFreeSlotsFromData(params: {
  from: string;
  to: string;
  modality?: PractitionerModality;
  rules: ReadonlyArray<AvailabilityRuleRecord>;
  exceptions: ReadonlyArray<AvailabilityExceptionRecord>;
  bookings: ReadonlyArray<BookedSlotInput>;
  availabilityStatusLabel?: string | null;
  defaultSlotMinutes?: number;
  now?: Date;
}): FreeSlot[] {
  const {
    from,
    to,
    modality,
    rules,
    exceptions,
    bookings,
    availabilityStatusLabel,
    defaultSlotMinutes = 45,
    now = new Date(),
  } = params;

  if (availabilityStatusLabel === "UNAVAILABLE") return [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) {
    return [];
  }

  const tunisNow = getTunisNowParts(now);
  const effectiveFrom = from < tunisNow.dateIso ? tunisNow.dateIso : from;
  if (to < effectiveFrom) return [];

  // Index blocking bookings by date
  const bookingsByDate = new Map<string, Array<{ startMinute: number; endMinute: number }>>();
  for (const b of bookings) {
    if (!isBookingBlockingSlot(b, now)) continue;
    const interval = parseBookingInterval(b, defaultSlotMinutes);
    if (!interval) continue;
    const list = bookingsByDate.get(b.requestedDate) ?? [];
    list.push(interval);
    bookingsByDate.set(b.requestedDate, list);
  }

  const result: FreeSlot[] = [];
  const maxDays = 90;
  let current = effectiveFrom;

  for (let i = 0; i < maxDays && current <= to; i += 1, current = addDaysIso(current, 1)) {
    const weekday = getIsoWeekday(current);
    const dayExceptions = exceptions.filter((e) => e.startDate <= current && current <= e.endDate);
    const dayBookings = bookingsByDate.get(current) ?? [];

    // Candidate rules for this day
    const dayRules: Array<{
      startMinute: number;
      endMinute: number;
      slotMinutes: number;
      modality: PractitionerModality;
    }> = [];

    for (const r of rules) {
      if (!r.active || r.weekday !== weekday) continue;
      if (modality && r.modality !== modality) continue;
      dayRules.push({
        startMinute: r.startMinute,
        endMinute: r.endMinute,
        slotMinutes: r.slotMinutes,
        modality: r.modality,
      });
    }

    // Add EXTRA availability windows
    for (const exc of dayExceptions) {
      if (exc.reason !== "EXTRA") continue;
      const targetModalities: PractitionerModality[] = exc.modality
        ? [exc.modality]
        : modality
          ? [modality]
          : ["IN_PERSON"];
      for (const m of targetModalities) {
        if (modality && m !== modality) continue;
        const startMin = exc.allDay ? 9 * 60 : (exc.startMinute ?? 9 * 60);
        const endMin = exc.allDay ? 17 * 60 : (exc.endMinute ?? 17 * 60);
        if (endMin - startMin >= defaultSlotMinutes) {
          dayRules.push({
            startMinute: startMin,
            endMinute: endMin,
            slotMinutes: defaultSlotMinutes,
            modality: m,
          });
        }
      }
    }

    if (dayRules.length === 0) continue;

    // Deduplicate candidate (startMinute, endMinute, modality) slots per day
    const seen = new Set<string>();

    for (const window of dayRules) {
      // Check all-day block for this modality
      const allDayBlocked = dayExceptions.some(
        (e) =>
          (e.reason === "HOLIDAY" || e.reason === "UNAVAILABLE") &&
          e.allDay &&
          (e.modality === null || e.modality === window.modality),
      );
      if (allDayBlocked) continue;

      const blockedRanges = dayExceptions
        .filter(
          (e) =>
            (e.reason === "HOLIDAY" || e.reason === "UNAVAILABLE") &&
            !e.allDay &&
            e.startMinute !== null &&
            e.endMinute !== null &&
            (e.modality === null || e.modality === window.modality),
        )
        .map((e) => ({ startMinute: e.startMinute!, endMinute: e.endMinute! }));

      for (
        let startMinute = window.startMinute;
        startMinute + window.slotMinutes <= window.endMinute;
        startMinute += window.slotMinutes
      ) {
        const endMinute = startMinute + window.slotMinutes;

        // Past slots removed in Africa/Tunis
        if (current === tunisNow.dateIso && startMinute <= tunisNow.minutesSinceMidnight) {
          continue;
        }

        // Subtract partial-day exceptions
        const blockedByException = blockedRanges.some(
          (b) => startMinute < b.endMinute && endMinute > b.startMinute,
        );
        if (blockedByException) continue;

        // Subtract existing bookings (a practitioner cannot double-book across modalities)
        const blockedByBooking = dayBookings.some(
          (b) => startMinute < b.endMinute && endMinute > b.startMinute,
        );
        if (blockedByBooking) continue;

        const key = `${current}:${startMinute}:${endMinute}:${window.modality}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const startTime = formatMinutesHHMM(startMinute);
        const endTime = formatMinutesHHMM(endMinute);
        result.push({
          date: current,
          weekday,
          startMinute,
          endMinute,
          startTime,
          endTime,
          slotMinutes: window.slotMinutes,
          modality: window.modality,
          startAtIso: `${current}T${startTime}:00+01:00`,
          endAtIso: `${current}T${endTime}:00+01:00`,
        });
      }
    }
  }

  result.sort((a, b) =>
    a.date !== b.date
      ? a.date.localeCompare(b.date)
      : a.startMinute !== b.startMinute
        ? a.startMinute - b.startMinute
        : a.modality.localeCompare(b.modality),
  );

  return result;
}
