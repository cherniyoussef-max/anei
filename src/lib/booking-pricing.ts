export const SPECIALIST_PLATFORM_COMMISSION_PERCENT = 15;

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
