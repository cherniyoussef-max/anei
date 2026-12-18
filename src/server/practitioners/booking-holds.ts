import { and, eq, inArray, lte, ne, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db";
import { avsBookingRequests, orders, payments } from "@/server/db/schema";

export const BOOKING_PAYMENT_HOLD_MINUTES = 20;
export const BOOKING_PAYMENT_HOLD_MS = BOOKING_PAYMENT_HOLD_MINUTES * 60 * 1000;

export type BookingHoldDbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function computeBookingHoldExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + BOOKING_PAYMENT_HOLD_MS);
}

/**
 * Serializes booking creation, paid-order attachment, cancellation, and no-show
 * mutations for the same practitioner profile and calendar date.
 */
export async function lockPractitionerDay(
  tx: BookingHoldDbTx,
  avsProfileId: string,
  requestedDate: string,
): Promise<void> {
  const lockKey = `booking:${avsProfileId}:${requestedDate}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
}

/**
 * Cancel expired specialist payment holds (`AWAITING_PAYMENT` whose `hold_expires_at <= now`)
 * along with any open `pending` booking orders/payments so the time slot is released.
 */
export async function expireBookingHoldsTx(
  tx: BookingHoldDbTx,
  options?: {
    now?: Date;
    avsProfileId?: string;
    requestedDate?: string;
    excludeBookingId?: string;
  },
): Promise<{ expiredBookingsCount: number; cancelledOrdersCount: number }> {
  const now = options?.now ?? new Date();
  const conditions: SQL[] = [
    eq(avsBookingRequests.status, "AWAITING_PAYMENT"),
    lte(avsBookingRequests.holdExpiresAt, now),
  ];

  if (options?.avsProfileId) {
    conditions.push(eq(avsBookingRequests.avsProfileId, options.avsProfileId));
  }
  if (options?.requestedDate) {
    conditions.push(eq(avsBookingRequests.requestedDate, options.requestedDate));
  }
  if (options?.excludeBookingId) {
    conditions.push(ne(avsBookingRequests.id, options.excludeBookingId));
  }

  const expiredRows = await tx
    .update(avsBookingRequests)
    .set({
      status: "CANCELLED",
      cancellationReason: "PAYMENT_TIMEOUT",
      cancelledAt: now,
      updatedAt: now,
    })
    .where(and(...conditions))
    .returning({ id: avsBookingRequests.id });

  if (expiredRows.length === 0) {
    return { expiredBookingsCount: 0, cancelledOrdersCount: 0 };
  }

  const expiredIds = expiredRows.map((row) => row.id);
  const cancelledOrders = await tx
    .update(orders)
    .set({
      status: "cancelled",
      updatedAt: now,
    })
    .where(
      and(
        eq(orders.itemType, "booking"),
        inArray(orders.itemId, expiredIds),
        eq(orders.status, "pending"),
      ),
    )
    .returning({ id: orders.id });

  if (cancelledOrders.length > 0) {
    await tx
      .update(payments)
      .set({
        status: "cancelled",
        updatedAt: now,
      })
      .where(
        and(
          inArray(
            payments.orderId,
            cancelledOrders.map((order) => order.id),
          ),
          eq(payments.status, "pending"),
        ),
      );
  }

  return {
    expiredBookingsCount: expiredRows.length,
    cancelledOrdersCount: cancelledOrders.length,
  };
}

/**
 * Sweep and expire overdue `AWAITING_PAYMENT` booking holds.
 *
 * Every booking mutation takes the practitioner-day advisory lock before any row lock
 * (create, checkout, late payment, cancellation). The sweep follows the same order: it
 * finds the practitioner-days with overdue holds, then expires each day in its own
 * transaction under that day's lock. Updating rows across all practitioners without the
 * lock could deadlock with a late payment that already holds the order row.
 */
export async function expireBookingHolds(options?: {
  now?: Date;
  avsProfileId?: string;
  requestedDate?: string;
}): Promise<{ expiredBookingsCount: number; cancelledOrdersCount: number }> {
  const now = options?.now ?? new Date();
  const conditions: SQL[] = [
    eq(avsBookingRequests.status, "AWAITING_PAYMENT"),
    lte(avsBookingRequests.holdExpiresAt, now),
  ];
  if (options?.avsProfileId) {
    conditions.push(eq(avsBookingRequests.avsProfileId, options.avsProfileId));
  }
  if (options?.requestedDate) {
    conditions.push(eq(avsBookingRequests.requestedDate, options.requestedDate));
  }

  const days = await db
    .selectDistinct({
      avsProfileId: avsBookingRequests.avsProfileId,
      requestedDate: avsBookingRequests.requestedDate,
    })
    .from(avsBookingRequests)
    .where(and(...conditions));

  const totals = { expiredBookingsCount: 0, cancelledOrdersCount: 0 };
  for (const day of days) {
    const requestedDate = String(day.requestedDate);
    const result = await db.transaction(async (tx) => {
      await lockPractitionerDay(tx, day.avsProfileId, requestedDate);
      return expireBookingHoldsTx(tx, { now, avsProfileId: day.avsProfileId, requestedDate });
    });
    totals.expiredBookingsCount += result.expiredBookingsCount;
    totals.cancelledOrdersCount += result.cancelledOrdersCount;
  }
  return totals;
}
