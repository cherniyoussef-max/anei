import { getSpecialistCategoryMeta } from "./specialist-categories";

export const SPECIALIST_PLATFORM_COMMISSION_PERCENT = 15;

export type SpecialistPricingProfile = {
  category?: string | null;
  inPersonPriceMillimes?: number | null;
  onlineVisioPriceMillimes?: number | null;
  hourlyRateMillimes?: number | null;
};

export type SpecialistBookingModality = "IN_PERSON" | "ONLINE" | "ONLINE_VISIO" | "HOME";

/**
 * Single authoritative base-rate resolver shared between specialist profile display
 * and booking creation: explicit modality rate -> hourlyRateMillimes -> category default.
 */
export function resolveSpecialistBaseMillimes(
  profile: SpecialistPricingProfile,
  modality: SpecialistBookingModality,
): number {
  const catMeta = getSpecialistCategoryMeta(profile.category);
  const isOnline = modality === "ONLINE" || modality === "ONLINE_VISIO";
  const listedRate = isOnline ? profile.onlineVisioPriceMillimes : profile.inPersonPriceMillimes;
  if (listedRate && listedRate > 0) return listedRate;
  if (profile.hourlyRateMillimes && profile.hourlyRateMillimes > 0) return profile.hourlyRateMillimes;
  return isOnline ? catMeta.defaultOnlinePriceMillimes : catMeta.defaultInPersonPriceMillimes;
}

/**
 * Single authoritative commission rate rule shared between the booking API and UI:
 * specialists pay through ClicToPay with a 15% platform fee on top; AVS requests carry 0% fee.
 */
export function getBookingCommissionPercent(isSpecialist: boolean): number {
  return isSpecialist ? SPECIALIST_PLATFORM_COMMISSION_PERCENT : 0;
}

export type BookingAmountBreakdown = {
  baseMillimes: number;
  platformCommissionPercent: number;
  platformFeeMillimes: number;
  totalAmountMillimes: number;
};

/**
 * Computes base rate, platform fee (rounded to nearest millime), and total due
 * from an explicit `platformCommissionPercent`.
 */
export function computeBookingAmounts(
  baseMillimes: number,
  platformCommissionPercent: number,
): BookingAmountBreakdown {
  const safeBase = Number.isFinite(baseMillimes) && baseMillimes > 0 ? Math.round(baseMillimes) : 0;
  const safePercent =
    Number.isFinite(platformCommissionPercent) && platformCommissionPercent > 0
      ? platformCommissionPercent
      : 0;
  const platformFeeMillimes = Math.round((safeBase * safePercent) / 100);
  return {
    baseMillimes: safeBase,
    platformCommissionPercent: safePercent,
    platformFeeMillimes,
    totalAmountMillimes: safeBase + platformFeeMillimes,
  };
}
