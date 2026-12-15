import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { user, userOnboardingAnalytics, userProfile } from "@/server/db/schema";
import type { DbClient } from "@/server/services/personas";

export interface OnboardingAnalyticsInput {
  userId: string;
  category: string;
  subRole?: string | null;
  specialty?: string | null;
  governorate: string;
  city: string;
  acquisitionSource?: string | null;
  ageGroup?: string | null;
  pathologies?: string[];
  userAgent?: string | null;
  locale: "fr" | "ar";
  now?: Date;
  metadata?: Record<string, unknown>;
}

export function categoryFromProfileType(profileType: string | null | undefined): string {
  switch (profileType) {
    case "avs":
      return "AVS";
    case "specialist":
      return "SPECIALIST";
    case "teacher":
      return "TEACHER";
    case "parent":
      return "PARENT";
    case "institution":
      return "ORGANIZATION";
    default:
      return "STUDENT";
  }
}

/**
 * Inserts or updates the structured onboarding analytics row atomically inside
 * the caller's database transaction so credential and Google OAuth registrations
 * produce identical analytical records.
 */
export async function upsertOnboardingAnalyticsTx(
  tx: DbClient,
  input: OnboardingAnalyticsInput,
): Promise<void> {
  const now = input.now ?? new Date();
  const device = input.userAgent?.slice(0, 255) || null;
  const source = input.acquisitionSource?.trim() || "DIRECT";

  await tx
    .insert(userOnboardingAnalytics)
    .values({
      userId: input.userId,
      category: input.category,
      subRole: input.subRole ?? null,
      specialty: input.specialty ?? null,
      governorate: input.governorate,
      city: input.city,
      acquisitionSource: source,
      ageGroup: input.ageGroup?.trim() || null,
      pathologies: input.pathologies ?? [],
      lastLoginAt: now,
      lastLoginDevice: device,
      lastLoginLocale: input.locale,
      loginCount: 1,
      metadata: input.metadata ?? {},
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: userOnboardingAnalytics.userId,
      set: {
        category: input.category,
        subRole: input.subRole ?? null,
        specialty: input.specialty ?? null,
        governorate: input.governorate,
        city: input.city,
        acquisitionSource: source,
        ageGroup: input.ageGroup?.trim() || null,
        pathologies: input.pathologies ?? [],
        lastLoginAt: now,
        lastLoginDevice: device,
        lastLoginLocale: input.locale,
        updatedAt: now,
      },
    });
}

/**
 * Records a login event against `user_onboarding_analytics` for both credential
 * and OAuth logins. Backfills a baseline analytics row if the user predates
 * the analytics table or has not yet completed onboarding.
 */
export async function recordUserLoginAnalytics(input: {
  userId: string;
  locale: "fr" | "ar";
  userAgent: string | null;
  acquisitionSource?: string | null;
  now?: Date;
}): Promise<void> {
  const now = input.now ?? new Date();
  const userAgent = input.userAgent?.slice(0, 255) || null;

  const [existingAnalytics] = await db
    .select({ id: userOnboardingAnalytics.id })
    .from(userOnboardingAnalytics)
    .where(eq(userOnboardingAnalytics.userId, input.userId))
    .limit(1);

  if (existingAnalytics) {
    await db
      .update(userOnboardingAnalytics)
      .set({
        lastLoginAt: now,
        lastLoginDevice: userAgent,
        lastLoginLocale: input.locale,
        loginCount: sql`${userOnboardingAnalytics.loginCount} + 1`,
        updatedAt: now,
      })
      .where(eq(userOnboardingAnalytics.id, existingAnalytics.id));
    return;
  }

  const [profile] = await db
    .select({
      requestedPersona: userProfile.requestedPersona,
      governorate: userProfile.governorate,
      city: userProfile.city,
    })
    .from(userProfile)
    .where(eq(userProfile.userId, input.userId))
    .limit(1);

  const [u] = await db
    .select({ profileType: user.profileType })
    .from(user)
    .where(eq(user.id, input.userId))
    .limit(1);

  const category = profile?.requestedPersona || categoryFromProfileType(u?.profileType);

  await db
    .insert(userOnboardingAnalytics)
    .values({
      userId: input.userId,
      category,
      governorate: profile?.governorate || "Tunis",
      city: profile?.city || "Tunis",
      acquisitionSource: input.acquisitionSource || "ORGANIC",
      lastLoginAt: now,
      lastLoginDevice: userAgent,
      lastLoginLocale: input.locale,
      loginCount: 1,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
}
