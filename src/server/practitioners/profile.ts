import "server-only";
import { and, asc, count, desc, eq, gte, ilike, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db";
import {
  auditLogs,
  avsBookingRequests,
  avsProfile,
  personaMembership,
  practitionerAvailabilityException,
  practitionerAvailabilityRule,
  practitionerProfiles,
  specialistProfile,
  type PractitionerAvailabilityExceptionRow,
  type PractitionerAvailabilityRuleRow,
  type PractitionerProfileRow,
} from "@/server/db/schema";
import type { DbClient } from "@/server/services/personas";
import { avsNameMap } from "@/lib/arabic-locale";
import {
  ACCEPTED_MODALITIES_ENUM,
  AVAILABILITY_STATUS_LABELS,
  BLOCKING_BOOKING_STATUSES,
  TUNIS_TIMEZONE,
  addDaysIso,
  availabilityExceptionInputSchema,
  availabilityRuleInputSchema,
  computeFreeSlotsFromData,
  getTunisNowParts,
  legacyWeeklyScheduleToRules,
  rulesToLegacyWeeklySchedule,
  validateNoOverlappingRules,
  type AvailabilityExceptionInput,
  type AvailabilityRuleInput,
  type AvailabilityRuleRecord,
  type FreeSlot,
  type LegacyWeeklySchedule,
  type PractitionerModality,
} from "@/server/practitioners/availability-math";
import { expireBookingHolds } from "@/server/practitioners/booking-holds";

export {
  ACCEPTED_MODALITIES_ENUM,
  AVAILABILITY_STATUS_LABELS,
  PRACTITIONER_MODALITIES,
  EXCEPTION_REASONS,
  TUNIS_TIMEZONE,
  computeFreeSlotsFromData,
  legacyWeeklyScheduleToRules,
  rulesToLegacyWeeklySchedule,
  validateNoOverlappingRules,
  type FreeSlot,
  type PractitionerModality,
} from "@/server/practitioners/availability-math";

export type PractitionerDirectoryType = "AVS" | "SPECIALIST";

export const practitionerSelfUpdateSchema = z
  .object({
    displayName: z.string().trim().min(2).max(160).optional(),
    cityFr: z.string().trim().min(1).max(120).optional(),
    cityAr: z.string().trim().min(1).max(120).optional(),
    governorateFr: z.string().trim().min(1).max(100).optional(),
    governorateAr: z.string().trim().min(1).max(100).optional(),
    specialtyFr: z.string().trim().min(1).max(180).optional(),
    specialtyAr: z.string().trim().min(1).max(180).optional(),
    availabilityFr: z.string().trim().min(1).max(180).optional(),
    availabilityAr: z.string().trim().min(1).max(180).optional(),
    interventionDomains: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    pedagogicalMethods: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    subSpecialties: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    languages: z.array(z.string().trim().min(1).max(20)).max(10).optional(),
    schoolsCoveredFr: z.string().trim().max(300).optional(),
    schoolsCoveredAr: z.string().trim().max(300).optional(),
    addressFr: z.string().trim().max(200).optional(),
    addressAr: z.string().trim().max(200).optional(),
    hourlyRateMillimes: z.number().int().min(0).max(500000).optional(),
    inPersonPriceMillimes: z.number().int().min(0).max(500000).optional(),
    onlineVisioPriceMillimes: z.number().int().min(0).max(500000).optional(),
    consultationDurationMinutes: z.number().int().min(15).max(240).optional(),
    experienceYears: z.number().int().min(0).max(80).optional(),
    phone: z.string().trim().max(30).nullable().optional(),
    email: z.string().trim().email().max(200).nullable().optional(),
    contactPhone: z.string().trim().max(30).nullable().optional(),
    whatsappPhone: z.string().trim().max(30).nullable().optional(),
    showPhonePublicly: z.boolean().optional(),
    workplaceName: z.string().trim().max(160).nullable().optional(),
    workplaceAddress: z.string().trim().max(255).nullable().optional(),
    practiceStructure: z.string().trim().max(160).nullable().optional(),
    qualification: z.string().trim().max(180).nullable().optional(),
    universityDegree: z.string().trim().max(180).nullable().optional(),
    licenseOrOrderNumber: z.string().trim().max(100).nullable().optional(),
    bioFr: z.string().trim().max(3000).optional(),
    bioAr: z.string().trim().max(3000).optional(),
    availabilityStatusLabel: z.enum(AVAILABILITY_STATUS_LABELS).optional(),
    acceptedModalities: z.enum(ACCEPTED_MODALITIES_ENUM).optional(),
    availableLocationsText: z.string().trim().max(500).optional(),
  })
  .strict();

export const practitionerAdminUpdateSchema = practitionerSelfUpdateSchema
  .extend({
    certified: z.boolean().optional(),
    visible: z.boolean().optional(),
    verificationStatus: z.enum(["PENDING_TRAINING", "CERTIFIED_ACTIVE", "SUSPENDED"]).optional(),
    directoryType: z.enum(["AVS", "SPECIALIST"]).optional(),
    category: z.string().trim().max(100).nullable().optional(),
    image: z.string().url().nullable().optional(),
  })
  .strict();

export const practitionerCreateSchema = z
  .object({
    userId: z.string().uuid().nullable().optional(),
    personaMembershipId: z.string().min(1).nullable().optional(),
    displayName: z.string().trim().min(2).max(160),
    cityFr: z.string().trim().min(2).max(120),
    cityAr: z.string().trim().min(2).max(120),
    governorateFr: z.string().trim().min(2).max(100).default("Tunis"),
    governorateAr: z.string().trim().min(2).max(100).default("تونس"),
    specialtyFr: z.string().trim().min(2).max(180),
    specialtyAr: z.string().trim().min(2).max(180),
    availabilityFr: z.string().trim().min(2).max(180),
    availabilityAr: z.string().trim().min(2).max(180),
    interventionDomains: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    pedagogicalMethods: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    subSpecialties: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    languages: z.array(z.string().trim().min(1).max(20)).max(10).optional(),
    schoolsCoveredFr: z.string().trim().max(300).optional().default(""),
    schoolsCoveredAr: z.string().trim().max(300).optional().default(""),
    hourlyRateMillimes: z.coerce.number().int().min(0).max(500000).default(25000),
    inPersonPriceMillimes: z.coerce.number().int().min(0).max(500000).default(40000),
    onlineVisioPriceMillimes: z.coerce.number().int().min(0).max(500000).default(35000),
    consultationDurationMinutes: z.coerce.number().int().min(15).max(240).default(45),
    experienceYears: z.coerce.number().int().min(0).max(80).default(3),
    phone: z.string().trim().max(30).nullable().optional(),
    email: z.string().trim().max(200).nullable().optional(),
    bioFr: z.string().trim().max(3000).default(""),
    bioAr: z.string().trim().max(3000).default(""),
    qualification: z.string().trim().max(180).nullable().optional(),
    practiceStructure: z.string().trim().max(160).nullable().optional(),
    certified: z.boolean().default(false),
    visible: z.boolean().default(true),
    directoryType: z.enum(["AVS", "SPECIALIST"]).default("AVS"),
    category: z.string().trim().max(100).nullable().optional(),
    image: z.string().url().nullable().optional(),
  })
  .strict();

export const availabilityUpdateSchema = z
  .object({
    availabilityStatusLabel: z.enum(AVAILABILITY_STATUS_LABELS).default("IMMEDIATE_FULL_TIME"),
    acceptedModalities: z.enum(ACCEPTED_MODALITIES_ENUM).default("BOTH"),
    availableLocationsText: z.string().trim().max(500).default(""),
    consultationDurationMinutes: z.number().int().min(15).max(240).optional(),
    rules: z.array(availabilityRuleInputSchema).max(70).optional(),
    weeklySchedule: z
      .record(
        z.string(),
        z.object({
          enabled: z.boolean(),
          slots: z.array(z.string().trim().regex(/^\d{1,2}:\d{2}$/)).max(24),
        }),
      )
      .optional(),
    contactPhone: z.string().trim().max(30).nullable().optional(),
    whatsappPhone: z.string().trim().max(30).nullable().optional(),
  })
  .strict()
  .refine((v) => v.rules !== undefined || v.weeklySchedule !== undefined, {
    message: "rules_or_weekly_schedule_required",
    path: ["rules"],
  });

export const publicPractitionerProjection = {
  id: practitionerProfiles.id,
  userId: practitionerProfiles.userId,
  slug: practitionerProfiles.slug,
  displayName: practitionerProfiles.displayName,
  cityFr: practitionerProfiles.cityFr,
  cityAr: practitionerProfiles.cityAr,
  governorateFr: practitionerProfiles.governorateFr,
  governorateAr: practitionerProfiles.governorateAr,
  specialtyFr: practitionerProfiles.specialtyFr,
  specialtyAr: practitionerProfiles.specialtyAr,
  interventionDomains: practitionerProfiles.interventionDomains,
  pedagogicalMethods: practitionerProfiles.pedagogicalMethods,
  subSpecialties: practitionerProfiles.subSpecialties,
  languages: practitionerProfiles.languages,
  qualification: practitionerProfiles.qualification,
  practiceStructure: practitionerProfiles.practiceStructure,
  schoolsCoveredFr: practitionerProfiles.schoolsCoveredFr,
  schoolsCoveredAr: practitionerProfiles.schoolsCoveredAr,
  hourlyRateMillimes: practitionerProfiles.hourlyRateMillimes,
  experienceYears: practitionerProfiles.experienceYears,
  availabilityFr: practitionerProfiles.availabilityFr,
  availabilityAr: practitionerProfiles.availabilityAr,
  addressFr: practitionerProfiles.addressFr,
  addressAr: practitionerProfiles.addressAr,
  phone: sql<string | null>`CASE WHEN ${practitionerProfiles.showPhonePublicly} = true THEN COALESCE(${practitionerProfiles.contactPhone}, ${practitionerProfiles.phone}) ELSE NULL END`,
  email: sql<string | null>`NULL`,
  rating: practitionerProfiles.rating,
  reviewCount: practitionerProfiles.reviewCount,
  bioFr: practitionerProfiles.bioFr,
  bioAr: practitionerProfiles.bioAr,
  certified: practitionerProfiles.certified,
  visible: practitionerProfiles.visible,
  image: practitionerProfiles.image,
  directoryType: practitionerProfiles.directoryType,
  category: practitionerProfiles.category,
  showPhonePublicly: practitionerProfiles.showPhonePublicly,
  contactPhone: sql<string | null>`CASE WHEN ${practitionerProfiles.showPhonePublicly} = true THEN ${practitionerProfiles.contactPhone} ELSE NULL END`,
  whatsappPhone: sql<string | null>`CASE WHEN ${practitionerProfiles.showPhonePublicly} = true THEN ${practitionerProfiles.whatsappPhone} ELSE NULL END`,
  workplaceName: practitionerProfiles.workplaceName,
  workplaceAddress: practitionerProfiles.workplaceAddress,
  licenseOrOrderNumber: practitionerProfiles.licenseOrOrderNumber,
  universityDegree: practitionerProfiles.universityDegree,
  consultationDurationMinutes: practitionerProfiles.consultationDurationMinutes,
  inPersonPriceMillimes: practitionerProfiles.inPersonPriceMillimes,
  onlineVisioPriceMillimes: practitionerProfiles.onlineVisioPriceMillimes,
  availabilityRegime: practitionerProfiles.availabilityRegime,
  availabilityStatusLabel: practitionerProfiles.availabilityStatusLabel,
  acceptedModalities: practitionerProfiles.acceptedModalities,
  availableLocationsText: practitionerProfiles.availableLocationsText,
  weeklySchedule: practitionerProfiles.weeklySchedule,
  categoryDetails: practitionerProfiles.categoryDetails,
  uniqueIdentifier: practitionerProfiles.uniqueIdentifier,
  educationLevel: practitionerProfiles.educationLevel,
  specialtiesJson: practitionerProfiles.specialtiesJson,
  methodsJson: practitionerProfiles.methodsJson,
  coveredSchoolsOrZones: practitionerProfiles.coveredSchoolsOrZones,
  verificationStatus: practitionerProfiles.verificationStatus,
  verifiedAt: practitionerProfiles.verifiedAt,
  createdAt: practitionerProfiles.createdAt,
  updatedAt: practitionerProfiles.updatedAt,
};

export type PublicPractitionerProfile = Omit<PractitionerProfileRow, "verifiedByAdminId" | "personaMembershipId">;

export type PractitionerLookup =
  | { id: string }
  | { userId: string; directoryType?: PractitionerDirectoryType }
  | { slugOrId: string; directoryType?: PractitionerDirectoryType; visibleOnly?: boolean };

export async function getPractitionerProfile(lookup: PractitionerLookup): Promise<PractitionerProfileRow | null> {
  if ("id" in lookup) {
    const [row] = await db
      .select()
      .from(practitionerProfiles)
      .where(eq(practitionerProfiles.id, lookup.id))
      .limit(1);
    return row ?? null;
  }

  if ("userId" in lookup) {
    const conditions: SQL[] = [eq(practitionerProfiles.userId, lookup.userId)];
    if (lookup.directoryType === "AVS") {
      conditions.push(or(eq(practitionerProfiles.directoryType, "AVS"), isNull(practitionerProfiles.directoryType))!);
    } else if (lookup.directoryType === "SPECIALIST") {
      conditions.push(eq(practitionerProfiles.directoryType, "SPECIALIST"));
    }
    const [row] = await db
      .select()
      .from(practitionerProfiles)
      .where(and(...conditions))
      .orderBy(desc(practitionerProfiles.updatedAt))
      .limit(1);
    return row ?? null;
  }

  const conditions: SQL[] = [
    or(
      eq(practitionerProfiles.id, lookup.slugOrId),
      eq(practitionerProfiles.slug, lookup.slugOrId),
      eq(practitionerProfiles.uniqueIdentifier, lookup.slugOrId),
    )!,
  ];
  if (lookup.visibleOnly) {
    conditions.push(eq(practitionerProfiles.visible, true));
  }
  if (lookup.directoryType === "AVS") {
    conditions.push(or(eq(practitionerProfiles.directoryType, "AVS"), isNull(practitionerProfiles.directoryType))!);
  } else if (lookup.directoryType === "SPECIALIST") {
    conditions.push(eq(practitionerProfiles.directoryType, "SPECIALIST"));
  }
  const [row] = await db
    .select()
    .from(practitionerProfiles)
    .where(and(...conditions))
    .limit(1);
  return row ?? null;
}

export async function getPublicPractitioner(
  slugOrId: string,
  directoryType?: PractitionerDirectoryType,
) {
  const conditions: SQL[] = [
    eq(practitionerProfiles.visible, true),
    or(
      eq(practitionerProfiles.id, slugOrId),
      eq(practitionerProfiles.slug, slugOrId),
      eq(practitionerProfiles.uniqueIdentifier, slugOrId),
    )!,
  ];
  if (directoryType === "AVS") {
    conditions.push(or(eq(practitionerProfiles.directoryType, "AVS"), isNull(practitionerProfiles.directoryType))!);
  } else if (directoryType === "SPECIALIST") {
    conditions.push(eq(practitionerProfiles.directoryType, "SPECIALIST"));
  }
  const [row] = await db
    .select(publicPractitionerProjection)
    .from(practitionerProfiles)
    .where(and(...conditions))
    .limit(1);
  return row ?? null;
}

export async function listAllPractitionersAdmin(): Promise<PractitionerProfileRow[]> {
  return db.select().from(practitionerProfiles).orderBy(asc(practitionerProfiles.displayName));
}

export async function countPractitionersAdmin(): Promise<number> {
  const [row] = await db.select({ value: count() }).from(practitionerProfiles);
  return row?.value ?? 0;
}

export type ListPublicPractitionersInput = {
  directoryType?: PractitionerDirectoryType;
  q?: string;
  governorate?: string;
  city?: string;
  category?: string;
  specialty?: string;
  availability?: string;
  mode?: "IN_PERSON" | "ONLINE_VISIO";
  /** Defaults to true (only visible + certified). Set false only for legacy unfiltered directory routes. */
  certifiedOnly?: boolean;
  requireCertifiedActiveStatus?: boolean;
  page?: number;
  pageSize?: number;
};

function escapeLike(value: string) {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

export async function listPublicPractitioners(input: ListPublicPractitionersInput = {}) {
  const safePage = Number.isSafeInteger(input.page) && (input.page ?? 0) > 0 ? input.page! : 1;
  const safeSize = Number.isSafeInteger(input.pageSize) ? Math.min(48, Math.max(1, input.pageSize!)) : 12;
  const offset = (safePage - 1) * safeSize;
  const certifiedOnly = input.certifiedOnly ?? true;

  const filters: SQL[] = [eq(practitionerProfiles.visible, true)];
  if (certifiedOnly) {
    filters.push(eq(practitionerProfiles.certified, true));
    if (input.requireCertifiedActiveStatus) {
      filters.push(eq(practitionerProfiles.verificationStatus, "CERTIFIED_ACTIVE"));
    }
  }

  if (input.directoryType === "AVS") {
    filters.push(or(eq(practitionerProfiles.directoryType, "AVS"), isNull(practitionerProfiles.directoryType))!);
  } else if (input.directoryType === "SPECIALIST") {
    filters.push(eq(practitionerProfiles.directoryType, "SPECIALIST"));
  }

  const q = input.q?.normalize("NFKC").trim().replace(/\s+/g, " ").slice(0, 100);
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    const nameConditions: SQL[] = [ilike(practitionerProfiles.displayName, pattern)];
    for (const [frName, { ar }] of Object.entries(avsNameMap)) {
      if (ar.includes(q) || q.includes(ar)) {
        nameConditions.push(ilike(practitionerProfiles.displayName, `%${escapeLike(frName)}%`));
      }
    }
    filters.push(
      or(
        ...nameConditions,
        ilike(practitionerProfiles.cityFr, pattern),
        ilike(practitionerProfiles.cityAr, pattern),
        ilike(practitionerProfiles.governorateFr, pattern),
        ilike(practitionerProfiles.governorateAr, pattern),
        ilike(practitionerProfiles.specialtyFr, pattern),
        ilike(practitionerProfiles.specialtyAr, pattern),
        ilike(practitionerProfiles.workplaceName, pattern),
        ilike(practitionerProfiles.workplaceAddress, pattern),
        ilike(practitionerProfiles.bioFr, pattern),
        ilike(practitionerProfiles.bioAr, pattern),
      )!,
    );
  }

  if (input.category) {
    filters.push(eq(practitionerProfiles.category, input.category));
  }
  if (input.governorate) {
    const gov = input.governorate.slice(0, 100);
    filters.push(or(eq(practitionerProfiles.governorateFr, gov), eq(practitionerProfiles.governorateAr, gov))!);
  }
  if (input.city) {
    const city = input.city.slice(0, 100);
    const pattern = `%${escapeLike(city)}%`;
    filters.push(or(ilike(practitionerProfiles.cityFr, pattern), ilike(practitionerProfiles.cityAr, pattern))!);
  }
  if (input.specialty) {
    const spec = input.specialty.slice(0, 100);
    const pattern = `%${escapeLike(spec)}%`;
    filters.push(
      or(
        ilike(practitionerProfiles.specialtyFr, pattern),
        ilike(practitionerProfiles.specialtyAr, pattern),
        sql`${practitionerProfiles.interventionDomains}::text ILIKE ${pattern}`,
      )!,
    );
  }
  if (input.availability) {
    const avail = input.availability.slice(0, 100);
    const pattern = `%${escapeLike(avail)}%`;
    filters.push(
      or(ilike(practitionerProfiles.availabilityFr, pattern), ilike(practitionerProfiles.availabilityAr, pattern))!,
    );
  }
  if (input.mode) {
    filters.push(
      or(
        isNull(practitionerProfiles.acceptedModalities),
        eq(practitionerProfiles.acceptedModalities, "BOTH"),
        eq(practitionerProfiles.acceptedModalities, input.mode === "IN_PERSON" ? "IN_PERSON_ONLY" : "ONLINE_ONLY"),
      )!,
    );
  }

  const where = and(...filters)!;
  const [[{ value: total }], rawItems] = await Promise.all([
    db.select({ value: count() }).from(practitionerProfiles).where(where),
    db
      .select(publicPractitionerProjection)
      .from(practitionerProfiles)
      .where(where)
      .orderBy(desc(practitionerProfiles.certified), desc(practitionerProfiles.rating), asc(practitionerProfiles.displayName))
      .limit(safeSize)
      .offset(offset),
  ]);

  const { dateIso: todayIso } = getTunisNowParts();
  const windowFrom = addDaysIso(todayIso, 1);
  const windowTo = addDaysIso(todayIso, 14);
  const candidateItems = rawItems.filter((item) => item.userId && item.availabilityStatusLabel !== "UNAVAILABLE");
  const candidateProfileIds = candidateItems.map((item) => item.id);
  const candidateUserIds = Array.from(new Set(candidateItems.map((item) => item.userId!)));

  const activePersonaSet = new Set<string>();
  const rulesByProfile = new Map<string, AvailabilityRuleRecord[]>();
  const exceptionsByProfile = new Map<string, PractitionerAvailabilityExceptionRow[]>();
  const bookingsByProfile = new Map<string, Array<{ requestedDate: string; requestedTimeSlot: string; status: string; holdExpiresAt: Date | null }>>();

  if (candidateProfileIds.length > 0 && candidateUserIds.length > 0) {
    await expireBookingHolds();
    const [memberships, rules, exceptions, bookings] = await Promise.all([
      db
        .select({ userId: personaMembership.userId, persona: personaMembership.persona })
        .from(personaMembership)
        .where(and(inArray(personaMembership.userId, candidateUserIds), eq(personaMembership.status, "ACTIVE"))),
      db
        .select()
        .from(practitionerAvailabilityRule)
        .where(inArray(practitionerAvailabilityRule.practitionerProfileId, candidateProfileIds)),
      db
        .select()
        .from(practitionerAvailabilityException)
        .where(
          and(
            inArray(practitionerAvailabilityException.practitionerProfileId, candidateProfileIds),
            lte(practitionerAvailabilityException.startDate, windowTo),
            gte(practitionerAvailabilityException.endDate, windowFrom),
          ),
        ),
      db
        .select({
          avsProfileId: avsBookingRequests.avsProfileId,
          requestedDate: avsBookingRequests.requestedDate,
          requestedTimeSlot: avsBookingRequests.requestedTimeSlot,
          status: avsBookingRequests.status,
          holdExpiresAt: avsBookingRequests.holdExpiresAt,
        })
        .from(avsBookingRequests)
        .where(
          and(
            inArray(avsBookingRequests.avsProfileId, candidateProfileIds),
            gte(avsBookingRequests.requestedDate, windowFrom),
            lte(avsBookingRequests.requestedDate, windowTo),
            inArray(avsBookingRequests.status, [...BLOCKING_BOOKING_STATUSES]),
          ),
        ),
    ]);

    for (const m of memberships) activePersonaSet.add(`${m.userId}:${m.persona}`);
    for (const r of rules) {
      const list = rulesByProfile.get(r.practitionerProfileId) ?? [];
      list.push(dbRuleToRecord(r));
      rulesByProfile.set(r.practitionerProfileId, list);
    }
    for (const e of exceptions) {
      const list = exceptionsByProfile.get(e.practitionerProfileId) ?? [];
      list.push(e);
      exceptionsByProfile.set(e.practitionerProfileId, list);
    }
    for (const b of bookings) {
      const list = bookingsByProfile.get(b.avsProfileId) ?? [];
      list.push(b);
      bookingsByProfile.set(b.avsProfileId, list);
    }
  }

  const items = rawItems.map((item) => {
    const requiredPersona = item.directoryType === "SPECIALIST" ? "SPECIALIST" : "AVS";
    if (!item.userId || item.availabilityStatusLabel === "UNAVAILABLE" || !activePersonaSet.has(`${item.userId}:${requiredPersona}`)) {
      return { ...item, hasBookableSlots: false };
    }
    const defaultSlotMinutes =
      item.directoryType === "SPECIALIST" ? item.consultationDurationMinutes || 45 : 60;
    const itemRules = rulesByProfile.get(item.id) ?? [];
    const effectiveRules: AvailabilityRuleRecord[] =
      itemRules.length > 0
        ? itemRules
        : legacyWeeklyScheduleToRules(
            item.weeklySchedule as LegacyWeeklySchedule,
            item.acceptedModalities,
            defaultSlotMinutes,
          ).map((r) => ({ ...r, active: true }));
    const free = computeFreeSlotsFromData({
      from: windowFrom,
      to: windowTo,
      rules: effectiveRules,
      exceptions: (exceptionsByProfile.get(item.id) ?? []).map((e) => ({
        id: e.id,
        startDate: e.startDate,
        endDate: e.endDate,
        allDay: e.allDay,
        startMinute: e.startMinute,
        endMinute: e.endMinute,
        reason: e.reason as "HOLIDAY" | "UNAVAILABLE" | "EXTRA",
        modality: (e.modality as PractitionerModality | null) ?? null,
        labelFr: e.labelFr,
        labelAr: e.labelAr,
      })),
      bookings: bookingsByProfile.get(item.id) ?? [],
      availabilityStatusLabel: item.availabilityStatusLabel,
      defaultSlotMinutes,
    });
    return { ...item, hasBookableSlots: free.length > 0 };
  });

  return {
    items,
    total,
    page: safePage,
    pageSize: safeSize,
    totalPages: Math.max(1, Math.ceil(total / safeSize)),
  };
}

/**
 * Syncs relevant profile metadata back into deprecated persona tables ONLY when
 * a persona_membership exists, so legacy readers stay consistent without
 * making deprecated tables authoritative.
 */
async function syncLegacyPersonaTablesTx(
  tx: DbClient,
  profile: PractitionerProfileRow,
  now: Date,
): Promise<void> {
  if (!profile.userId) return;
  const persona = profile.directoryType === "SPECIALIST" ? "SPECIALIST" : "AVS";
  const membershipId =
    profile.personaMembershipId ??
    (
      await tx
        .select({ id: personaMembership.id })
        .from(personaMembership)
        .where(and(eq(personaMembership.userId, profile.userId), eq(personaMembership.persona, persona)))
        .limit(1)
    )[0]?.id;

  if (!membershipId) return;

  if (persona === "AVS") {
    await tx
      .insert(avsProfile)
      .values({
        personaMembershipId: membershipId,
        qualification: profile.qualification ?? profile.universityDegree ?? null,
        experienceYears: profile.experienceYears,
        interventionDomains: profile.interventionDomains ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: avsProfile.personaMembershipId,
        set: {
          qualification: profile.qualification ?? profile.universityDegree ?? null,
          experienceYears: profile.experienceYears,
          interventionDomains: profile.interventionDomains ?? null,
          updatedAt: now,
        },
      });
  } else {
    const consultationModes =
      profile.acceptedModalities === "ONLINE_ONLY"
        ? ["ONLINE"]
        : profile.acceptedModalities === "IN_PERSON_ONLY"
          ? ["IN_PERSON"]
          : ["IN_PERSON", "ONLINE"];
    await tx
      .insert(specialistProfile)
      .values({
        personaMembershipId: membershipId,
        specialty: profile.specialtyFr,
        subSpecialties: profile.subSpecialties ?? null,
        licenseNumber: profile.licenseOrOrderNumber ?? null,
        languages: profile.languages ?? ["fr", "ar"],
        governorate: profile.governorateFr,
        city: profile.cityFr,
        consultationModes,
        bioFr: profile.bioFr,
        bioAr: profile.bioAr,
        avatarUrl: profile.image ?? null,
        address: profile.workplaceAddress ?? profile.addressFr ?? null,
        qualification: profile.qualification ?? profile.universityDegree ?? null,
        experienceYears: profile.experienceYears,
        practiceStructure: profile.practiceStructure ?? profile.workplaceName ?? null,
        interventionDomains: profile.interventionDomains ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: specialistProfile.personaMembershipId,
        set: {
          specialty: profile.specialtyFr,
          subSpecialties: profile.subSpecialties ?? null,
          licenseNumber: profile.licenseOrOrderNumber ?? null,
          languages: profile.languages ?? ["fr", "ar"],
          governorate: profile.governorateFr,
          city: profile.cityFr,
          consultationModes,
          bioFr: profile.bioFr,
          bioAr: profile.bioAr,
          avatarUrl: profile.image ?? null,
          address: profile.workplaceAddress ?? profile.addressFr ?? null,
          qualification: profile.qualification ?? profile.universityDegree ?? null,
          experienceYears: profile.experienceYears,
          practiceStructure: profile.practiceStructure ?? profile.workplaceName ?? null,
          interventionDomains: profile.interventionDomains ?? null,
          updatedAt: now,
        },
      });
  }
}

export type UpdatePractitionerProfileResult =
  | { ok: true; profile: PractitionerProfileRow }
  | { ok: false; error: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN"; issues?: unknown };

export async function updatePractitionerProfile(params: {
  profileId: string;
  actor: { mode: "self"; userId: string } | { mode: "admin"; adminUserId: string };
  input: unknown;
}): Promise<UpdatePractitionerProfileResult> {
  const schema = params.actor.mode === "admin" ? practitionerAdminUpdateSchema : practitionerSelfUpdateSchema;
  const parsed = schema.safeParse(params.input);
  if (!parsed.success) {
    return { ok: false, error: "INVALID_INPUT", issues: parsed.error.flatten() };
  }

  const now = new Date();
  const data = parsed.data;
  const actorUserId = params.actor.mode === "admin" ? params.actor.adminUserId : params.actor.userId;

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(practitionerProfiles)
      .where(eq(practitionerProfiles.id, params.profileId))
      .limit(1);

    if (!existing) {
      return { ok: false as const, error: "NOT_FOUND" as const };
    }

    if (params.actor.mode === "self" && existing.userId !== params.actor.userId) {
      return { ok: false as const, error: "FORBIDDEN" as const };
    }

    const updateValues: Partial<typeof practitionerProfiles.$inferInsert> = {
      ...data,
      updatedAt: now,
    };

    const [updated] = await tx
      .update(practitionerProfiles)
      .set(updateValues)
      .where(eq(practitionerProfiles.id, existing.id))
      .returning();

    await syncLegacyPersonaTablesTx(tx, updated, now);

    await tx.insert(auditLogs).values({
      actorUserId,
      action: params.actor.mode === "admin" ? "admin.practitioner.profile.update" : "practitioner.profile.update",
      entityType: "avs_profiles",
      entityId: updated.id,
      metadata: {
        updatedFields: Object.keys(data),
        directoryType: updated.directoryType,
      },
    });

    return { ok: true as const, profile: updated };
  });
}

export async function createPractitionerProfileAdmin(params: {
  adminUserId: string;
  input: unknown;
}) {
  const parsed = practitionerCreateSchema.safeParse(params.input);
  if (!parsed.success) {
    return { ok: false as const, error: "INVALID_INPUT" as const, issues: parsed.error.flatten() };
  }

  const data = parsed.data;
  const slugBase = data.displayName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const slug = `${slugBase || "practitioner"}-${crypto.randomUUID().slice(0, 6)}`;
  const now = new Date();

  const created = await db.transaction(async (tx) => {
    const [profile] = await tx
      .insert(practitionerProfiles)
      .values({
        ...data,
        slug,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await syncLegacyPersonaTablesTx(tx, profile, now);

    await tx.insert(auditLogs).values({
      actorUserId: params.adminUserId,
      action: "admin.practitioner.profile.create",
      entityType: "avs_profiles",
      entityId: profile.id,
      metadata: { directoryType: profile.directoryType, displayName: profile.displayName },
    });

    return profile;
  });

  return { ok: true as const, profile: created };
}

export async function deletePractitionerProfileAdmin(params: {
  adminUserId: string;
  profileId: string;
}) {
  const deleted = await db.transaction(async (tx) => {
    const [row] = await tx
      .delete(practitionerProfiles)
      .where(eq(practitionerProfiles.id, params.profileId))
      .returning();
    if (!row) return null;
    await tx.insert(auditLogs).values({
      actorUserId: params.adminUserId,
      action: "admin.practitioner.profile.delete",
      entityType: "avs_profiles",
      entityId: params.profileId,
      metadata: { displayName: row.displayName, directoryType: row.directoryType },
    });
    return row;
  });

  return deleted ? { ok: true as const, profile: deleted } : { ok: false as const, error: "NOT_FOUND" as const };
}

export async function syncPractitionerPhoneTx(
  tx: DbClient,
  userId: string,
  contactPhone: string | null,
  now = new Date(),
): Promise<void> {
  await tx
    .update(practitionerProfiles)
    .set({ contactPhone, updatedAt: now })
    .where(eq(practitionerProfiles.userId, userId));
}

export async function upsertPractitionerProfileForUserTx(
  tx: DbClient,
  params: {
    userId: string;
    directoryType: PractitionerDirectoryType;
    personaMembershipId?: string | null;
    values: Partial<typeof practitionerProfiles.$inferInsert>;
    slugBase?: string;
    now?: Date;
  },
): Promise<PractitionerProfileRow> {
  const now = params.now ?? new Date();
  const dirConditions =
    params.directoryType === "AVS"
      ? or(eq(practitionerProfiles.directoryType, "AVS"), isNull(practitionerProfiles.directoryType))!
      : eq(practitionerProfiles.directoryType, "SPECIALIST");

  const [existing] = await tx
    .select()
    .from(practitionerProfiles)
    .where(and(eq(practitionerProfiles.userId, params.userId), dirConditions))
    .limit(1);

  if (existing) {
    const [updated] = await tx
      .update(practitionerProfiles)
      .set({
        ...params.values,
        directoryType: params.directoryType,
        personaMembershipId: params.personaMembershipId ?? existing.personaMembershipId,
        updatedAt: now,
      })
      .where(eq(practitionerProfiles.id, existing.id))
      .returning();
    return updated;
  }

  const slugPrefix = (params.slugBase || params.values.displayName || params.directoryType.toLowerCase())
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const slug = `${slugPrefix || "practitioner"}-${params.userId.slice(0, 6)}`;

  const [created] = await tx
    .insert(practitionerProfiles)
    .values({
      displayName: params.values.displayName ?? "Praticien ANEI",
      cityFr: params.values.cityFr ?? "Tunis",
      cityAr: params.values.cityAr ?? "تونس",
      specialtyFr: params.values.specialtyFr ?? (params.directoryType === "AVS" ? "Accompagnant de Vie Scolaire (AVS)" : "Spécialiste"),
      specialtyAr: params.values.specialtyAr ?? (params.directoryType === "AVS" ? "مرافق حياة مدرسية" : "أخصائي"),
      availabilityFr: params.values.availabilityFr ?? "Disponible (Sur rendez-vous)",
      availabilityAr: params.values.availabilityAr ?? "متاح (بموعد مسبق)",
      ...params.values,
      userId: params.userId,
      directoryType: params.directoryType,
      personaMembershipId: params.personaMembershipId ?? null,
      slug: params.values.slug ?? slug,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  return created;
}

function dbRuleToRecord(row: PractitionerAvailabilityRuleRow): AvailabilityRuleRecord {
  return {
    id: row.id,
    weekday: row.weekday,
    startMinute: row.startMinute,
    endMinute: row.endMinute,
    slotMinutes: row.slotMinutes,
    modality: row.modality as PractitionerModality,
    timezone: row.timezone,
    active: row.active,
  };
}

export async function getPractitionerAvailability(profileId: string): Promise<{
  profile: PractitionerProfileRow;
  rules: PractitionerAvailabilityRuleRow[];
  effectiveRules: AvailabilityRuleRecord[];
  exceptions: PractitionerAvailabilityExceptionRow[];
} | null> {
  const profile = await getPractitionerProfile({ id: profileId });
  if (!profile) return null;

  const [rules, exceptions] = await Promise.all([
    db
      .select()
      .from(practitionerAvailabilityRule)
      .where(eq(practitionerAvailabilityRule.practitionerProfileId, profile.id))
      .orderBy(asc(practitionerAvailabilityRule.weekday), asc(practitionerAvailabilityRule.startMinute)),
    db
      .select()
      .from(practitionerAvailabilityException)
      .where(eq(practitionerAvailabilityException.practitionerProfileId, profile.id))
      .orderBy(asc(practitionerAvailabilityException.startDate), asc(practitionerAvailabilityException.startMinute)),
  ]);

  const defaultSlotMinutes =
    profile.directoryType === "SPECIALIST" ? profile.consultationDurationMinutes || 45 : 60;

  const effectiveRules: AvailabilityRuleRecord[] =
    rules.length > 0
      ? rules.map(dbRuleToRecord)
      : legacyWeeklyScheduleToRules(
          profile.weeklySchedule as LegacyWeeklySchedule,
          profile.acceptedModalities,
          defaultSlotMinutes,
        ).map((r) => ({ ...r, active: true }));

  return { profile, rules, effectiveRules, exceptions };
}

export async function replacePractitionerAvailabilityRules(params: {
  profileId: string;
  actor: { mode: "self"; userId: string } | { mode: "admin"; adminUserId: string };
  input: unknown;
}) {
  const parsed = availabilityUpdateSchema.safeParse(params.input);
  if (!parsed.success) {
    return { ok: false as const, error: "INVALID_INPUT" as const, issues: parsed.error.flatten() };
  }

  const data = parsed.data;
  const actorUserId = params.actor.mode === "admin" ? params.actor.adminUserId : params.actor.userId;
  const now = new Date();

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`avail:${params.profileId}`}, 0))`);
    const [existing] = await tx
      .select()
      .from(practitionerProfiles)
      .where(eq(practitionerProfiles.id, params.profileId))
      .limit(1);

    if (!existing) {
      return { ok: false as const, error: "NOT_FOUND" as const };
    }
    if (params.actor.mode === "self" && existing.userId !== params.actor.userId) {
      return { ok: false as const, error: "FORBIDDEN" as const };
    }

    const slotMinutes =
      data.consultationDurationMinutes ??
      (existing.directoryType === "SPECIALIST" ? existing.consultationDurationMinutes || 45 : 60);

    const nextRules: AvailabilityRuleInput[] = data.rules
      ? data.rules
      : legacyWeeklyScheduleToRules(data.weeklySchedule, data.acceptedModalities, slotMinutes);

    const overlapCheck = validateNoOverlappingRules(nextRules);
    if (!overlapCheck.valid) {
      return {
        ok: false as const,
        error: "OVERLAPPING_AVAILABILITY_RULES" as const,
        conflict: { weekday: overlapCheck.weekday, modality: overlapCheck.modality },
      };
    }

    await tx
      .delete(practitionerAvailabilityRule)
      .where(eq(practitionerAvailabilityRule.practitionerProfileId, existing.id));

    let insertedRules: PractitionerAvailabilityRuleRow[] = [];
    if (nextRules.length > 0) {
      insertedRules = await tx
        .insert(practitionerAvailabilityRule)
        .values(
          nextRules.map((r) => ({
            practitionerProfileId: existing.id,
            weekday: r.weekday,
            startMinute: r.startMinute,
            endMinute: r.endMinute,
            slotMinutes: r.slotMinutes,
            modality: r.modality,
            timezone: TUNIS_TIMEZONE,
            active: r.active,
            createdAt: now,
            updatedAt: now,
          })),
        )
        .returning();
    }

    const syncedWeeklySchedule = rulesToLegacyWeeklySchedule(
      insertedRules.map(dbRuleToRecord),
      data.availabilityStatusLabel,
    );

    const [updatedProfile] = await tx
      .update(practitionerProfiles)
      .set({
        availabilityStatusLabel: data.availabilityStatusLabel,
        acceptedModalities: data.acceptedModalities,
        availableLocationsText: data.availableLocationsText,
        consultationDurationMinutes: data.consultationDurationMinutes ?? existing.consultationDurationMinutes,
        weeklySchedule: syncedWeeklySchedule,
        contactPhone: data.contactPhone !== undefined ? data.contactPhone : existing.contactPhone,
        whatsappPhone: data.whatsappPhone !== undefined ? data.whatsappPhone : existing.whatsappPhone,
        updatedAt: now,
      })
      .where(eq(practitionerProfiles.id, existing.id))
      .returning();

    await syncLegacyPersonaTablesTx(tx, updatedProfile, now);

    await tx.insert(auditLogs).values({
      actorUserId,
      action:
        params.actor.mode === "admin" ? "admin.practitioner.availability.update" : "practitioner.availability.update",
      entityType: "avs_profiles",
      entityId: existing.id,
      metadata: {
        availabilityStatusLabel: data.availabilityStatusLabel,
        acceptedModalities: data.acceptedModalities,
        rulesCount: insertedRules.length,
      },
    });

    return {
      ok: true as const,
      profile: updatedProfile,
      rules: insertedRules,
    };
  });
}

export async function createPractitionerAvailabilityException(params: {
  profileId: string;
  actor: { mode: "self"; userId: string } | { mode: "admin"; adminUserId: string };
  input: unknown;
}) {
  const parsed = availabilityExceptionInputSchema.safeParse(params.input);
  if (!parsed.success) {
    return { ok: false as const, error: "INVALID_INPUT" as const, issues: parsed.error.flatten() };
  }

  const data: AvailabilityExceptionInput = parsed.data;
  const actorUserId = params.actor.mode === "admin" ? params.actor.adminUserId : params.actor.userId;
  const now = new Date();

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(practitionerProfiles)
      .where(eq(practitionerProfiles.id, params.profileId))
      .limit(1);

    if (!existing) {
      return { ok: false as const, error: "NOT_FOUND" as const };
    }
    if (params.actor.mode === "self" && existing.userId !== params.actor.userId) {
      return { ok: false as const, error: "FORBIDDEN" as const };
    }

    const [created] = await tx
      .insert(practitionerAvailabilityException)
      .values({
        practitionerProfileId: existing.id,
        startDate: data.startDate,
        endDate: data.endDate,
        allDay: data.allDay,
        startMinute: data.allDay ? null : (data.startMinute ?? null),
        endMinute: data.allDay ? null : (data.endMinute ?? null),
        reason: data.reason,
        modality: data.modality ?? null,
        labelFr: data.labelFr ?? null,
        labelAr: data.labelAr ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "practitioner.availability.exception.create",
      entityType: "practitioner_availability_exception",
      entityId: created.id,
      metadata: {
        practitionerProfileId: existing.id,
        startDate: data.startDate,
        endDate: data.endDate,
        reason: data.reason,
      },
    });

    return { ok: true as const, exception: created, profile: existing };
  });
}

export async function deletePractitionerAvailabilityException(params: {
  profileId: string;
  exceptionId: string;
  actor: { mode: "self"; userId: string } | { mode: "admin"; adminUserId: string };
}) {
  const actorUserId = params.actor.mode === "admin" ? params.actor.adminUserId : params.actor.userId;

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(practitionerProfiles)
      .where(eq(practitionerProfiles.id, params.profileId))
      .limit(1);

    if (!existing) {
      return { ok: false as const, error: "NOT_FOUND" as const };
    }
    if (params.actor.mode === "self" && existing.userId !== params.actor.userId) {
      return { ok: false as const, error: "FORBIDDEN" as const };
    }

    const [deleted] = await tx
      .delete(practitionerAvailabilityException)
      .where(
        and(
          eq(practitionerAvailabilityException.id, params.exceptionId),
          eq(practitionerAvailabilityException.practitionerProfileId, existing.id),
        ),
      )
      .returning();

    if (!deleted) {
      return { ok: false as const, error: "EXCEPTION_NOT_FOUND" as const };
    }

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "practitioner.availability.exception.delete",
      entityType: "practitioner_availability_exception",
      entityId: params.exceptionId,
      metadata: { practitionerProfileId: existing.id },
    });

    return { ok: true as const, profile: existing };
  });
}

/**
 * Computes free booking slots for a practitioner profile over `[from, to]`
 * (YYYY-MM-DD in Africa/Tunis) by subtracting exceptions and blocking bookings
 * from active availability rules.
 */
export async function computeFreeSlots(
  profileId: string,
  from: string,
  to: string,
  modality?: PractitionerModality,
  options?: { now?: Date },
): Promise<FreeSlot[]> {
  const [profile] = await db
    .select({
      id: practitionerProfiles.id,
      directoryType: practitionerProfiles.directoryType,
      consultationDurationMinutes: practitionerProfiles.consultationDurationMinutes,
      acceptedModalities: practitionerProfiles.acceptedModalities,
      availabilityStatusLabel: practitionerProfiles.availabilityStatusLabel,
      weeklySchedule: practitionerProfiles.weeklySchedule,
    })
    .from(practitionerProfiles)
    .where(eq(practitionerProfiles.id, profileId))
    .limit(1);

  if (!profile || profile.availabilityStatusLabel === "UNAVAILABLE") {
    return [];
  }

  await expireBookingHolds({ avsProfileId: profile.id });

  const [rules, exceptions, bookings] = await Promise.all([
    db
      .select()
      .from(practitionerAvailabilityRule)
      .where(eq(practitionerAvailabilityRule.practitionerProfileId, profile.id)),
    db
      .select()
      .from(practitionerAvailabilityException)
      .where(
        and(
          eq(practitionerAvailabilityException.practitionerProfileId, profile.id),
          lte(practitionerAvailabilityException.startDate, to),
          gte(practitionerAvailabilityException.endDate, from),
        ),
      ),
    db
      .select({
        requestedDate: avsBookingRequests.requestedDate,
        requestedTimeSlot: avsBookingRequests.requestedTimeSlot,
        status: avsBookingRequests.status,
        holdExpiresAt: avsBookingRequests.holdExpiresAt,
      })
      .from(avsBookingRequests)
      .where(
        and(
          eq(avsBookingRequests.avsProfileId, profile.id),
          gte(avsBookingRequests.requestedDate, from),
          lte(avsBookingRequests.requestedDate, to),
          inArray(avsBookingRequests.status, [...BLOCKING_BOOKING_STATUSES]),
        ),
      ),
  ]);

  const defaultSlotMinutes =
    profile.directoryType === "SPECIALIST" ? profile.consultationDurationMinutes || 45 : 60;

  const effectiveRules: AvailabilityRuleRecord[] =
    rules.length > 0
      ? rules.map(dbRuleToRecord)
      : legacyWeeklyScheduleToRules(
          profile.weeklySchedule as LegacyWeeklySchedule,
          profile.acceptedModalities,
          defaultSlotMinutes,
        ).map((r) => ({ ...r, active: true }));

  return computeFreeSlotsFromData({
    from,
    to,
    modality,
    rules: effectiveRules,
    exceptions: exceptions.map((e) => ({
      id: e.id,
      startDate: e.startDate,
      endDate: e.endDate,
      allDay: e.allDay,
      startMinute: e.startMinute,
      endMinute: e.endMinute,
      reason: e.reason as "HOLIDAY" | "UNAVAILABLE" | "EXTRA",
      modality: (e.modality as PractitionerModality | null) ?? null,
      labelFr: e.labelFr,
      labelAr: e.labelAr,
    })),
    bookings,
    availabilityStatusLabel: profile.availabilityStatusLabel,
    defaultSlotMinutes,
    now: options?.now,
  });
}

export async function getNextAvailableSlot(
  profileId: string,
  modality?: PractitionerModality,
  now: Date = new Date(),
): Promise<FreeSlot | null> {
  const { dateIso: today } = getTunisNowParts(now);
  const to = addDaysIso(today, 14);
  const slots = await computeFreeSlots(profileId, today, to, modality, { now });
  return slots[0] ?? null;
}
