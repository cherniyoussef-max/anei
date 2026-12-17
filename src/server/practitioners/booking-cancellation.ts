import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { formatAccessiblePrice } from "@/lib/formatters";
import { isPreviewModeActive } from "@/server/auth/impersonation";
import { db } from "@/server/db";
import {
  auditLogs,
  avsBookingRequests,
  avsProfiles,
  notifications,
  orders,
  payments,
  user,
} from "@/server/db/schema";
import { logger } from "@/server/security/logger";
import {
  getTunisNowParts,
  parseHHMMToMinutes,
} from "@/server/practitioners/availability-math";
import { lockPractitionerDay } from "@/server/practitioners/booking-holds";
import { enqueueOutboxEvent } from "@/server/queue/outbox";
import { runOutboxCycle } from "@/server/queue/worker-engine";
import { refundPayment } from "@/server/services/checkout";

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const PAID_PAYMENT_STATUSES = new Set(["HELD_IN_ESCROW", "RELEASED_TO_PRACTITIONER", "PAID"]);
const CANCELLABLE_BOOKING_STATUSES = new Set([
  "AWAITING_PAYMENT",
  "AWAITING_PRACTITIONER_CONFIRMATION",
  "PENDING",
  "CONFIRMED",
]);

export type CancellationActorRole = "FAMILY" | "PRACTITIONER" | "ADMIN";
export type CancellationReasonCode =
  | "FAMILY_FREE"
  | "FAMILY_LATE"
  | "PRACTITIONER"
  | "NO_SHOW"
  | "PAYMENT_TIMEOUT";

export type CancellationOutcomeInput = {
  status: string;
  paymentStatus: string | null;
  paymentMethod: string | null;
  amountMillimes: number;
  avsPayoutMillimes: number | null;
  platformFeeMillimes: number | null;
  requestedDate: string;
  requestedTimeSlot: string;
  actorRole: CancellationActorRole;
  action?: "CANCEL" | "NO_SHOW";
  now?: Date;
};

export type CancellationOutcome =
  | {
      allowed: true;
      action: "CANCEL" | "NO_SHOW";
      nextStatus: "CANCELLED" | "COMPLETED";
      nextPaymentStatus: string;
      nextEscrowStatus: string;
      cancellationReason: CancellationReasonCode;
      isFreeCancellation: boolean;
      isPaid: boolean;
      isUnpaidHold: boolean;
      isPayOnSite: boolean;
      refundAmountMillimes: number | null;
      practitionerKeptMillimes: number | null;
      platformKeptMillimes: number | null;
      netPractitionerPayoutMillimes: number | null;
      shouldRefundOnline: boolean;
      shouldCancelPendingOrder: boolean;
      msUntilStart: number;
    }
  | {
      allowed: false;
      code:
        | "ALREADY_CANCELLED"
        | "NOT_CANCELLABLE"
        | "AFTER_START_NOT_ALLOWED"
        | "TOO_EARLY_FOR_NO_SHOW"
        | "NO_SHOW_REQUIRES_PAID_CONFIRMED";
      msUntilStart: number;
    };

function parseIsoDateUtcMs(dateIso: string): number {
  const [yStr, mStr, dStr] = dateIso.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return NaN;
  }
  return Date.UTC(y, m - 1, d, 0, 0, 0, 0);
}

/**
 * Computes exact milliseconds between `now` (in Africa/Tunis wall clock) and
 * the booking's scheduled start time (in Africa/Tunis).
 * Uses `getTunisNowParts` for date/minute baseline plus exact seconds (Tunis is UTC+1, no DST).
 */
export function computeMsUntilSlotStart(params: {
  requestedDate: string;
  requestedTimeSlot: string;
  now?: Date;
}): number {
  const now = params.now ?? new Date();
  const tunisNow = getTunisNowParts(now);
  const tunisNowMs =
    parseIsoDateUtcMs(tunisNow.dateIso) +
    tunisNow.minutesSinceMidnight * 60_000 +
    now.getUTCSeconds() * 1000;

  const startMinutes = parseHHMMToMinutes(params.requestedTimeSlot) ?? 0;
  const slotStartMs = parseIsoDateUtcMs(params.requestedDate) + startMinutes * 60_000;
  return slotStartMs - tunisNowMs;
}

export function computeCancellationOutcome(input: CancellationOutcomeInput): CancellationOutcome {
  const action = input.action ?? "CANCEL";
  const msUntilStart = computeMsUntilSlotStart({
    requestedDate: input.requestedDate,
    requestedTimeSlot: input.requestedTimeSlot,
    now: input.now,
  });

  const paymentStatus = input.paymentStatus ?? "";
  const paymentMethod = input.paymentMethod ?? "";
  const isUnpaidHold = input.status === "AWAITING_PAYMENT" || paymentStatus === "PENDING_PAYMENT";
  const isPayOnSite =
    !isUnpaidHold &&
    (paymentMethod === "PAY_ON_SITE" ||
      paymentStatus === "PAY_ON_SITE" ||
      paymentStatus === "NOT_REQUIRED" ||
      input.amountMillimes <= 0);
  const isPaid = !isUnpaidHold && !isPayOnSite && PAID_PAYMENT_STATUSES.has(paymentStatus) && input.amountMillimes > 0;

  const validStoredSplit =
    input.avsPayoutMillimes !== null &&
    input.platformFeeMillimes !== null &&
    input.avsPayoutMillimes >= 0 &&
    input.platformFeeMillimes >= 0 &&
    input.avsPayoutMillimes + input.platformFeeMillimes === input.amountMillimes;

  const safeTotal = Math.max(0, input.amountMillimes);
  const fallbackFee = Math.round(safeTotal * 0.15);
  const baseSplit = validStoredSplit
    ? { avsPayoutMillimes: input.avsPayoutMillimes!, platformFeeMillimes: input.platformFeeMillimes! }
    : { avsPayoutMillimes: Math.max(0, safeTotal - fallbackFee), platformFeeMillimes: fallbackFee };

  if (action === "NO_SHOW") {
    if (input.actorRole === "FAMILY") {
      return { allowed: false, code: "NO_SHOW_REQUIRES_PAID_CONFIRMED", msUntilStart };
    }
    if (input.status !== "CONFIRMED" || !isPaid) {
      return { allowed: false, code: "NO_SHOW_REQUIRES_PAID_CONFIRMED", msUntilStart };
    }
    if (msUntilStart > 0) {
      return { allowed: false, code: "TOO_EARLY_FOR_NO_SHOW", msUntilStart };
    }
    return {
      allowed: true,
      action: "NO_SHOW",
      nextStatus: "COMPLETED",
      nextPaymentStatus: paymentStatus,
      nextEscrowStatus: "HELD_IN_ESCROW",
      cancellationReason: "NO_SHOW",
      isFreeCancellation: false,
      isPaid: true,
      isUnpaidHold: false,
      isPayOnSite: false,
      refundAmountMillimes: 0,
      practitionerKeptMillimes: baseSplit.avsPayoutMillimes,
      platformKeptMillimes: baseSplit.platformFeeMillimes,
      netPractitionerPayoutMillimes: baseSplit.avsPayoutMillimes,
      shouldRefundOnline: false,
      shouldCancelPendingOrder: false,
      msUntilStart,
    };
  }

  if (input.status === "CANCELLED") {
    return { allowed: false, code: "ALREADY_CANCELLED", msUntilStart };
  }
  if (!CANCELLABLE_BOOKING_STATUSES.has(input.status)) {
    return { allowed: false, code: "NOT_CANCELLABLE", msUntilStart };
  }

  // Confirmed paid/confirmed bookings cannot be cancelled by family after start time
  if (input.actorRole === "FAMILY" && input.status === "CONFIRMED" && msUntilStart <= 0) {
    return { allowed: false, code: "AFTER_START_NOT_ALLOWED", msUntilStart };
  }

  if (isUnpaidHold) {
    return {
      allowed: true,
      action: "CANCEL",
      nextStatus: "CANCELLED",
      nextPaymentStatus: paymentStatus || "PENDING_PAYMENT",
      nextEscrowStatus: "NOT_APPLICABLE",
      cancellationReason: input.actorRole === "PRACTITIONER" ? "PRACTITIONER" : "FAMILY_FREE",
      isFreeCancellation: true,
      isPaid: false,
      isUnpaidHold: true,
      isPayOnSite: false,
      refundAmountMillimes: null,
      practitionerKeptMillimes: null,
      platformKeptMillimes: null,
      netPractitionerPayoutMillimes: null,
      shouldRefundOnline: false,
      shouldCancelPendingOrder: true,
      msUntilStart,
    };
  }

  if (isPayOnSite) {
    return {
      allowed: true,
      action: "CANCEL",
      nextStatus: "CANCELLED",
      nextPaymentStatus: paymentStatus || "PAY_ON_SITE",
      nextEscrowStatus: "NOT_APPLICABLE",
      cancellationReason: input.actorRole === "PRACTITIONER" ? "PRACTITIONER" : "FAMILY_FREE",
      isFreeCancellation: true,
      isPaid: false,
      isUnpaidHold: false,
      isPayOnSite: true,
      refundAmountMillimes: null,
      practitionerKeptMillimes: null,
      platformKeptMillimes: null,
      netPractitionerPayoutMillimes: null,
      shouldRefundOnline: false,
      shouldCancelPendingOrder: false,
      msUntilStart,
    };
  }

  // Online paid booking
  const isUnconfirmedByPractitioner =
    input.status === "AWAITING_PRACTITIONER_CONFIRMATION" || input.status === "PENDING";
  const isAtLeast24h = msUntilStart >= TWENTY_FOUR_HOURS_MS;

  if (
    input.actorRole === "PRACTITIONER" ||
    input.actorRole === "ADMIN" ||
    isUnconfirmedByPractitioner ||
    isAtLeast24h
  ) {
    return {
      allowed: true,
      action: "CANCEL",
      nextStatus: "CANCELLED",
      nextPaymentStatus: isPaid ? "REFUND_PENDING" : paymentStatus,
      nextEscrowStatus: "NOT_APPLICABLE",
      cancellationReason: input.actorRole === "PRACTITIONER" ? "PRACTITIONER" : "FAMILY_FREE",
      isFreeCancellation: true,
      isPaid,
      isUnpaidHold: false,
      isPayOnSite: false,
      refundAmountMillimes: input.amountMillimes,
      practitionerKeptMillimes: 0,
      platformKeptMillimes: 0,
      netPractitionerPayoutMillimes: 0,
      shouldRefundOnline: isPaid,
      shouldCancelPendingOrder: false,
      msUntilStart,
    };
  }

  // Confirmed paid booking cancelled by family < 24h before start: 50% kept (85/15 whole millimes)
  const keptPayout = Math.round(baseSplit.avsPayoutMillimes * 0.5);
  const keptFee = Math.round(baseSplit.platformFeeMillimes * 0.5);
  const refundAmount = input.amountMillimes - keptPayout - keptFee;

  return {
    allowed: true,
    action: "CANCEL",
    nextStatus: "CANCELLED",
    nextPaymentStatus: "REFUND_PENDING",
    nextEscrowStatus: "HELD_IN_ESCROW",
    cancellationReason: "FAMILY_LATE",
    isFreeCancellation: false,
    isPaid: true,
    isUnpaidHold: false,
    isPayOnSite: false,
    refundAmountMillimes: refundAmount,
    practitionerKeptMillimes: keptPayout,
    platformKeptMillimes: keptFee,
    netPractitionerPayoutMillimes: keptPayout,
    shouldRefundOnline: refundAmount > 0,
    shouldCancelPendingOrder: false,
    msUntilStart,
  };
}

export async function getBookingCancellationPreview(input: {
  bookingId: string;
  actorId: string;
  actorRole: CancellationActorRole;
  now?: Date;
}) {
  const [row] = await db
    .select({
      booking: avsBookingRequests,
      profileUserId: avsProfiles.userId,
      profileName: avsProfiles.displayName,
    })
    .from(avsBookingRequests)
    .innerJoin(avsProfiles, eq(avsProfiles.id, avsBookingRequests.avsProfileId))
    .where(eq(avsBookingRequests.id, input.bookingId))
    .limit(1);

  if (!row) {
    return { kind: "missing" as const };
  }

  const { booking } = row;
  if (input.actorRole === "FAMILY" && booking.parentUserId !== input.actorId) {
    return { kind: "forbidden" as const };
  }
  if (input.actorRole === "PRACTITIONER" && row.profileUserId !== input.actorId) {
    return { kind: "forbidden" as const };
  }

  const outcome = computeCancellationOutcome({
    status: booking.status,
    paymentStatus: booking.paymentStatus,
    paymentMethod: booking.paymentMethod,
    amountMillimes: booking.amountMillimes,
    avsPayoutMillimes: booking.avsPayoutMillimes,
    platformFeeMillimes: booking.platformFeeMillimes,
    requestedDate: String(booking.requestedDate),
    requestedTimeSlot: String(booking.requestedTimeSlot),
    actorRole: input.actorRole,
    now: input.now,
  });

  return {
    kind: "ok" as const,
    bookingId: booking.id,
    status: booking.status,
    paymentStatus: booking.paymentStatus,
    amountMillimes: booking.amountMillimes,
    requestedDate: String(booking.requestedDate),
    requestedTimeSlot: String(booking.requestedTimeSlot),
    practitionerName: row.profileName,
    outcome,
  };
}

export type CancelBookingResult =
  | {
      kind: "ok";
      bookingId: string;
      status: "CANCELLED";
      paymentStatus: string;
      cancellationReason: CancellationReasonCode;
      refundAmountMillimes: number | null;
      practitionerKeptMillimes: number | null;
      platformKeptMillimes: number | null;
      refundStatus: "none" | "succeeded" | "pending";
    }
  | { kind: "already_cancelled"; bookingId: string; cancellationReason: string | null }
  | { kind: "missing" }
  | { kind: "forbidden" }
  | { kind: "reason_required" }
  | { kind: "invalid_state"; code: string };

export async function cancelBooking(input: {
  bookingId: string;
  actorId: string;
  actorRole: CancellationActorRole;
  reason?: string | null;
  now?: Date;
}): Promise<CancelBookingResult> {
  if (await isPreviewModeActive()) {
    throw new Error("PREVIEW_READ_ONLY");
  }

  const trimmedReason = input.reason?.trim() || null;
  if (input.actorRole === "PRACTITIONER" && !trimmedReason) {
    return { kind: "reason_required" };
  }

  const now = input.now ?? new Date();

  const [lookup] = await db
    .select({
      id: avsBookingRequests.id,
      avsProfileId: avsBookingRequests.avsProfileId,
      requestedDate: avsBookingRequests.requestedDate,
    })
    .from(avsBookingRequests)
    .where(eq(avsBookingRequests.id, input.bookingId))
    .limit(1);

  if (!lookup) {
    return { kind: "missing" };
  }

  // Acquire the same advisory lock key BEFORE locking avs_booking_requests FOR UPDATE
  // as POST /api/avs/bookings and grantPaidOrderTx. Never touch orders/payments inside this TX.
  const txOutcome = await db.transaction(async (tx) => {
    await lockPractitionerDay(tx, lookup.avsProfileId, String(lookup.requestedDate));

    const [booking] = await tx
      .select()
      .from(avsBookingRequests)
      .where(eq(avsBookingRequests.id, input.bookingId))
      .for("update")
      .limit(1);

    if (!booking) {
      return { kind: "missing" as const };
    }

    const [profile] = await tx
      .select({
        id: avsProfiles.id,
        userId: avsProfiles.userId,
        displayName: avsProfiles.displayName,
        directoryType: avsProfiles.directoryType,
      })
      .from(avsProfiles)
      .where(eq(avsProfiles.id, booking.avsProfileId))
      .limit(1);

    if (input.actorRole === "FAMILY" && booking.parentUserId !== input.actorId) {
      return { kind: "forbidden" as const };
    }
    if (input.actorRole === "PRACTITIONER" && profile?.userId !== input.actorId) {
      return { kind: "forbidden" as const };
    }

    if (booking.status === "CANCELLED") {
      return {
        kind: "already_cancelled" as const,
        bookingId: booking.id,
        cancellationReason: booking.cancellationReason,
      };
    }

    const outcome = computeCancellationOutcome({
      status: booking.status,
      paymentStatus: booking.paymentStatus,
      paymentMethod: booking.paymentMethod,
      amountMillimes: booking.amountMillimes,
      avsPayoutMillimes: booking.avsPayoutMillimes,
      platformFeeMillimes: booking.platformFeeMillimes,
      requestedDate: String(booking.requestedDate),
      requestedTimeSlot: String(booking.requestedTimeSlot),
      actorRole: input.actorRole,
      now,
    });

    if (!outcome.allowed) {
      return { kind: "invalid_state" as const, code: outcome.code };
    }

    await tx
      .update(avsBookingRequests)
      .set({
        status: "CANCELLED",
        paymentStatus: outcome.nextPaymentStatus,
        escrowStatus: outcome.nextEscrowStatus,
        cancellationReason: outcome.cancellationReason,
        cancelledAt: now,
        cancelledByUserId: input.actorId,
        cancelledByRole: input.actorRole,
        refundAmountMillimes: outcome.refundAmountMillimes,
        practitionerKeptMillimes: outcome.practitionerKeptMillimes,
        platformKeptMillimes: outcome.platformKeptMillimes,
        ...(outcome.netPractitionerPayoutMillimes !== null
          ? { netPractitionerPayoutMillimes: outcome.netPractitionerPayoutMillimes }
          : {}),
        ...(trimmedReason ? { practitionerNotes: trimmedReason } : {}),
        holdExpiresAt: null,
        updatedAt: now,
      })
      .where(eq(avsBookingRequests.id, booking.id));

    await tx.insert(auditLogs).values({
      actorUserId: input.actorId,
      action:
        input.actorRole === "PRACTITIONER"
          ? "booking.cancelled_by_practitioner"
          : input.actorRole === "ADMIN"
            ? "booking.cancelled_by_admin"
            : "booking.cancelled_by_family",
      entityType: "booking",
      entityId: booking.id,
      metadata: {
        avsProfileId: booking.avsProfileId,
        cancellationReason: outcome.cancellationReason,
        refundAmountMillimes: outcome.refundAmountMillimes,
        practitionerKeptMillimes: outcome.practitionerKeptMillimes,
        platformKeptMillimes: outcome.platformKeptMillimes,
        reasonNote: trimmedReason,
      },
    });

    // Notify the counterparty if this wasn't an unpaid hold (practitioners never see unpaid holds)
    if (!outcome.isUnpaidHold && profile) {
      if (input.actorRole === "FAMILY" && profile.userId) {
        const [pracUser] = await tx
          .select({ locale: user.locale })
          .from(user)
          .where(eq(user.id, profile.userId))
          .limit(1);
        const pracLocale = pracUser?.locale === "ar" ? "ar" : "fr";
        const keptStr = formatAccessiblePrice(outcome.practitionerKeptMillimes ?? 0, pracLocale);
        const dateSlot = `${String(booking.requestedDate)} · ${String(booking.requestedTimeSlot)}`;

        await tx.insert(notifications).values({
          userId: profile.userId,
          type: "booking_cancelled_family",
          title: pracLocale === "ar" ? "إلغاء موعد من طرف العائلة" : "Rendez-vous annulé par la famille",
          body:
            pracLocale === "ar"
              ? `ألغت عائلة ${booking.parentName} موعد ${dateSlot}${(outcome.practitionerKeptMillimes ?? 0) > 0 ? ` (المستحق المحفوظ: ${keptStr})` : ""}.`
              : `${booking.parentName} a annulé le rendez-vous du ${dateSlot}${(outcome.practitionerKeptMillimes ?? 0) > 0 ? ` (part conservée : ${keptStr})` : ""}.`,
          href:
            profile.directoryType === "AVS"
              ? `/${pracLocale}/avs/espace`
              : `/${pracLocale}/specialist/consultations`,
        });
      }

      if (input.actorRole === "PRACTITIONER" && booking.parentUserId) {
        const [parentUser] = await tx
          .select({ locale: user.locale })
          .from(user)
          .where(eq(user.id, booking.parentUserId))
          .limit(1);
        const famLocale = parentUser?.locale === "ar" ? "ar" : "fr";
        const refundStr = formatAccessiblePrice(outcome.refundAmountMillimes ?? 0, famLocale);

        await tx.insert(notifications).values({
          userId: booking.parentUserId,
          type: "booking_cancelled_practitioner",
          title: famLocale === "ar" ? "تم إلغاء موعدك من طرف المختص" : "Rendez-vous annulé par le praticien",
          body:
            famLocale === "ar"
              ? `تم إلغاء موعدكم مع ${profile.displayName} (${String(booking.requestedDate)}).${outcome.isPaid ? ` استرداد كامل: ${refundStr}.` : ""}`
              : `Votre rendez-vous avec ${profile.displayName} (${String(booking.requestedDate)}) a été annulé.${outcome.isPaid ? ` Remboursement intégral : ${refundStr}.` : ""}`,
          href: `/${famLocale}/mes-rendez-vous`,
        });
      }
    }

    return {
      kind: "ok" as const,
      booking,
      profile,
      outcome,
    };
  });

  if (txOutcome.kind !== "ok") {
    return txOutcome;
  }

  const { booking, profile, outcome } = txOutcome;

  // Outside the advisory-lock TX: cancel any pending order/payment if unpaid hold
  if (outcome.shouldCancelPendingOrder) {
    await db.transaction(async (tx) => {
      const pendingOrders = await tx
        .select({ id: orders.id })
        .from(orders)
        .where(
          and(
            eq(orders.itemType, "booking"),
            eq(orders.itemId, booking.id),
            eq(orders.status, "pending"),
          ),
        )
        .for("update");

      if (pendingOrders.length > 0) {
        const orderIds = pendingOrders.map((o) => o.id);
        await tx
          .update(orders)
          .set({ status: "cancelled", updatedAt: now })
          .where(inArray(orders.id, orderIds));
        await tx
          .update(payments)
          .set({ status: "cancelled", updatedAt: now })
          .where(and(inArray(payments.orderId, orderIds), eq(payments.status, "pending")));
      }
    });

    return {
      kind: "ok",
      bookingId: booking.id,
      status: "CANCELLED",
      paymentStatus: outcome.nextPaymentStatus,
      cancellationReason: outcome.cancellationReason,
      refundAmountMillimes: null,
      practitionerKeptMillimes: null,
      platformKeptMillimes: null,
      refundStatus: "none",
    };
  }

  let refundStatus: "none" | "succeeded" | "pending" = "none";
  let finalPaymentStatus = outcome.nextPaymentStatus;

  // Outside the advisory-lock TX: execute automatic ClicToPay/mock refund if paid
  if (outcome.shouldRefundOnline && (outcome.refundAmountMillimes ?? 0) > 0) {
    const [paidOrderPayment] = await db
      .select({
        paymentId: payments.id,
      })
      .from(payments)
      .innerJoin(orders, eq(orders.id, payments.orderId))
      .where(
        and(
          eq(orders.itemType, "booking"),
          eq(orders.itemId, booking.id),
          inArray(payments.status, ["paid", "partially_refunded"]),
        ),
      )
      .orderBy(desc(payments.createdAt))
      .limit(1);

    if (paidOrderPayment) {
      try {
        const refundResult = await refundPayment({
          paymentId: paidOrderPayment.paymentId,
          actorUserId: input.actorId,
          amountMillimes: outcome.refundAmountMillimes!,
          reason: `BOOKING_${outcome.cancellationReason}`,
          idempotencyKey: `booking-cancel:${booking.id}`,
          keepPendingOnFailure: true,
          skipNotification: true,
        });

        refundStatus = refundResult.status === "pending" ? "pending" : "succeeded";
        finalPaymentStatus =
          refundStatus === "pending"
            ? "REFUND_PENDING"
            : refundResult.status === "refunded"
              ? "REFUNDED_TO_PARENT"
              : "PARTIALLY_REFUNDED";

        if (booking.parentUserId) {
          const [famUser] = await db
            .select({ locale: user.locale })
            .from(user)
            .where(eq(user.id, booking.parentUserId))
            .limit(1);
          const famLocale = famUser?.locale === "ar" ? "ar" : "fr";
          const amountLabel = formatAccessiblePrice(outcome.refundAmountMillimes!, famLocale);

          await db.insert(notifications).values({
            userId: booking.parentUserId,
            type: "booking_refund",
            title:
              refundStatus === "pending"
                ? famLocale === "ar"
                  ? "طلب استرداد قيد المعالجة"
                  : "Remboursement en cours"
                : famLocale === "ar"
                  ? "تم استرداد المبلغ"
                  : "Remboursement effectué",
            body:
              refundStatus === "pending"
                ? famLocale === "ar"
                  ? `تم تسجيل طلب استرداد بمبلغ ${amountLabel} وسيتم إتمامه قريباً.`
                  : `Votre remboursement de ${amountLabel} est en cours de traitement.`
                : famLocale === "ar"
                  ? `تم تنفيذ استرداد بمبلغ ${amountLabel} بنجاح.`
                  : `Un remboursement de ${amountLabel} a été effectué.`,
            href: `/${famLocale}/mes-rendez-vous`,
          });
        }
      } catch (err) {
        logger.error("booking.cancellation_refund_unexpected_error", {
          bookingId: booking.id,
          error: err instanceof Error ? err.message : String(err),
        });
        refundStatus = "pending";
      }
    } else {
      refundStatus = "pending";
    }
  }

  // Enqueue outbox emails for family and practitioner (outside lock TX, after refund state settles)
  if (!outcome.isUnpaidHold && profile) {
    const emailKind =
      input.actorRole === "PRACTITIONER" ? "CANCELLED_BY_PRACTITIONER" : "CANCELLED_BY_FAMILY";

    const [famUser] = booking.parentUserId
      ? await db
          .select({ locale: user.locale })
          .from(user)
          .where(eq(user.id, booking.parentUserId))
          .limit(1)
      : [undefined];
    const famLocale: "fr" | "ar" = famUser?.locale === "ar" ? "ar" : "fr";

    const [pracUser] = profile.userId
      ? await db
          .select({ locale: user.locale })
          .from(user)
          .where(eq(user.id, profile.userId))
          .limit(1)
      : [undefined];
    const pracLocale: "fr" | "ar" = pracUser?.locale === "ar" ? "ar" : "fr";

    await db.transaction(async (tx) => {
      await enqueueOutboxEvent(tx, {
        aggregateType: "booking",
        aggregateId: booking.id,
        eventType: "BOOKING_CANCELLATION_EMAIL",
        payload: {
          bookingId: booking.id,
          recipientRole: "FAMILY",
          kind: emailKind,
          locale: famLocale,
        },
        idempotencyKey: `booking-cancel-email:${booking.id}:family`,
      });

      await enqueueOutboxEvent(tx, {
        aggregateType: "booking",
        aggregateId: booking.id,
        eventType: "BOOKING_CANCELLATION_EMAIL",
        payload: {
          bookingId: booking.id,
          recipientRole: "PRACTITIONER",
          kind: emailKind,
          locale: pracLocale,
        },
        idempotencyKey: `booking-cancel-email:${booking.id}:practitioner`,
      });
    });

    await runOutboxCycle({ eventType: "BOOKING_CANCELLATION_EMAIL", batchSize: 10 }).catch((err) => {
      logger.warn("booking.cancellation_email_dispatch_deferred", {
        bookingId: booking.id,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }

  return {
    kind: "ok",
    bookingId: booking.id,
    status: "CANCELLED",
    paymentStatus: finalPaymentStatus,
    cancellationReason: outcome.cancellationReason,
    refundAmountMillimes: outcome.refundAmountMillimes,
    practitionerKeptMillimes: outcome.practitionerKeptMillimes,
    platformKeptMillimes: outcome.platformKeptMillimes,
    refundStatus,
  };
}

export type MarkNoShowResult =
  | {
      kind: "ok";
      bookingId: string;
      status: "COMPLETED";
      cancellationReason: "NO_SHOW";
      practitionerKeptMillimes: number;
      platformKeptMillimes: number;
    }
  | { kind: "already_marked"; bookingId: string }
  | { kind: "missing" }
  | { kind: "forbidden" }
  | { kind: "invalid_state"; code: string };

export async function markBookingNoShow(input: {
  bookingId: string;
  actorId: string;
  actorRole: "PRACTITIONER" | "ADMIN";
  notes?: string | null;
  now?: Date;
}): Promise<MarkNoShowResult> {
  if (await isPreviewModeActive()) {
    throw new Error("PREVIEW_READ_ONLY");
  }

  const now = input.now ?? new Date();
  const trimmedNotes = input.notes?.trim() || null;

  const [lookup] = await db
    .select({
      id: avsBookingRequests.id,
      avsProfileId: avsBookingRequests.avsProfileId,
      requestedDate: avsBookingRequests.requestedDate,
    })
    .from(avsBookingRequests)
    .where(eq(avsBookingRequests.id, input.bookingId))
    .limit(1);

  if (!lookup) {
    return { kind: "missing" };
  }

  const result = await db.transaction(async (tx) => {
    await lockPractitionerDay(tx, lookup.avsProfileId, String(lookup.requestedDate));

    const [booking] = await tx
      .select()
      .from(avsBookingRequests)
      .where(eq(avsBookingRequests.id, input.bookingId))
      .for("update")
      .limit(1);

    if (!booking) return { kind: "missing" as const };

    const [profile] = await tx
      .select({ id: avsProfiles.id, userId: avsProfiles.userId, displayName: avsProfiles.displayName })
      .from(avsProfiles)
      .where(eq(avsProfiles.id, booking.avsProfileId))
      .limit(1);

    if (input.actorRole === "PRACTITIONER" && profile?.userId !== input.actorId) {
      return { kind: "forbidden" as const };
    }

    if (booking.status === "COMPLETED" && booking.cancellationReason === "NO_SHOW") {
      return { kind: "already_marked" as const, bookingId: booking.id };
    }

    const outcome = computeCancellationOutcome({
      status: booking.status,
      paymentStatus: booking.paymentStatus,
      paymentMethod: booking.paymentMethod,
      amountMillimes: booking.amountMillimes,
      avsPayoutMillimes: booking.avsPayoutMillimes,
      platformFeeMillimes: booking.platformFeeMillimes,
      requestedDate: String(booking.requestedDate),
      requestedTimeSlot: String(booking.requestedTimeSlot),
      actorRole: input.actorRole,
      action: "NO_SHOW",
      now,
    });

    if (!outcome.allowed) {
      return { kind: "invalid_state" as const, code: outcome.code };
    }

    await tx
      .update(avsBookingRequests)
      .set({
        status: "COMPLETED",
        cancellationReason: "NO_SHOW",
        cancelledAt: now,
        cancelledByUserId: input.actorId,
        cancelledByRole: input.actorRole,
        refundAmountMillimes: 0,
        practitionerKeptMillimes: outcome.practitionerKeptMillimes,
        platformKeptMillimes: outcome.platformKeptMillimes,
        ...(outcome.netPractitionerPayoutMillimes !== null
          ? { netPractitionerPayoutMillimes: outcome.netPractitionerPayoutMillimes }
          : {}),
        ...(trimmedNotes ? { practitionerNotes: trimmedNotes } : {}),
        updatedAt: now,
      })
      .where(eq(avsBookingRequests.id, booking.id));

    await tx.insert(auditLogs).values({
      actorUserId: input.actorId,
      action: "booking.marked_no_show",
      entityType: "booking",
      entityId: booking.id,
      metadata: {
        avsProfileId: booking.avsProfileId,
        practitionerKeptMillimes: outcome.practitionerKeptMillimes,
        platformKeptMillimes: outcome.platformKeptMillimes,
        notes: trimmedNotes,
      },
    });

    if (booking.parentUserId && profile) {
      const [famUser] = await tx
        .select({ locale: user.locale })
        .from(user)
        .where(eq(user.id, booking.parentUserId))
        .limit(1);
      const famLocale = famUser?.locale === "ar" ? "ar" : "fr";

      await tx.insert(notifications).values({
        userId: booking.parentUserId,
        type: "booking_no_show",
        title: famLocale === "ar" ? "تم تسجيل الغياب عن الموعد" : "Absence signalée au rendez-vous",
        body:
          famLocale === "ar"
            ? `تم تسجيل غيابكم عن الموعد مع ${profile.displayName} (${String(booking.requestedDate)}). لا يتم استرداد المبلغ بعد وقت البدء.`
            : `Votre absence au rendez-vous avec ${profile.displayName} (${String(booking.requestedDate)}) a été enregistrée. Aucun remboursement n'est applicable après l'heure prévue.`,
        href: `/${famLocale}/mes-rendez-vous`,
      });
    }

    return {
      kind: "ok" as const,
      bookingId: booking.id,
      status: "COMPLETED" as const,
      cancellationReason: "NO_SHOW" as const,
      practitionerKeptMillimes: outcome.practitionerKeptMillimes ?? 0,
      platformKeptMillimes: outcome.platformKeptMillimes ?? 0,
    };
  });

  if (result.kind === "ok") {
    const [row] = await db
      .select({ parentUserId: avsBookingRequests.parentUserId })
      .from(avsBookingRequests)
      .where(eq(avsBookingRequests.id, result.bookingId))
      .limit(1);
    const [famUser] = row?.parentUserId
      ? await db.select({ locale: user.locale }).from(user).where(eq(user.id, row.parentUserId)).limit(1)
      : [undefined];
    const famLocale: "fr" | "ar" = famUser?.locale === "ar" ? "ar" : "fr";

    await db.transaction(async (tx) => {
      await enqueueOutboxEvent(tx, {
        aggregateType: "booking",
        aggregateId: result.bookingId,
        eventType: "BOOKING_CANCELLATION_EMAIL",
        payload: {
          bookingId: result.bookingId,
          recipientRole: "FAMILY",
          kind: "NO_SHOW",
          locale: famLocale,
        },
        idempotencyKey: `booking-no-show-email:${result.bookingId}:family`,
      });
    });

    await runOutboxCycle({ eventType: "BOOKING_CANCELLATION_EMAIL", batchSize: 10 }).catch(() => {});
  }

  return result;
}

/**
 * Counts how many times each practitioner has actively cancelled a booking
 * (`cancelled_by_role = 'PRACTITIONER' AND cancellation_reason = 'PRACTITIONER'`)
 * over the trailing 30 days. Excludes family cancellations and NO_SHOW records.
 */
export async function getPractitionerCancellationCounts30Days(
  avsProfileIds?: string[],
): Promise<Record<string, number>> {
  if (avsProfileIds && avsProfileIds.length === 0) {
    return {};
  }

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const conditions = [
    eq(avsBookingRequests.cancelledByRole, "PRACTITIONER"),
    eq(avsBookingRequests.cancellationReason, "PRACTITIONER"),
    gte(avsBookingRequests.cancelledAt, thirtyDaysAgo),
  ];

  if (avsProfileIds && avsProfileIds.length > 0) {
    conditions.push(inArray(avsBookingRequests.avsProfileId, avsProfileIds));
  }

  const rows = await db
    .select({
      avsProfileId: avsBookingRequests.avsProfileId,
      count: sql<number>`count(*)::int`,
    })
    .from(avsBookingRequests)
    .where(and(...conditions))
    .groupBy(avsBookingRequests.avsProfileId);

  const counts: Record<string, number> = {};
  for (const row of rows) {
    counts[row.avsProfileId] = row.count;
  }
  return counts;
}

export type ReconcileBookingRefundsResult = {
  checkedCount: number;
  succeededCount: number;
  pendingCount: number;
  failedCount: number;
  results: Array<{
    bookingId: string;
    refundId?: string;
    status: "succeeded" | "pending" | "failed";
    error?: string;
  }>;
};

type ReconcileCandidateRow = {
  booking_id: string;
  parent_user_id: string | null;
  cancelled_by_user_id: string | null;
  cancellation_reason: string | null;
  refund_amount_millimes: number;
  order_id: string;
  order_user_id: string;
  payment_id: string;
  refund_row_id: string | null;
  refund_row_status: string | null;
  refund_row_reason: string | null;
};

/**
 * Finds cancelled bookings with `refund_amount_millimes > 0` whose refund has not
 * succeeded (no `payment_refunds` row yet, or an un-attempted before-verify row,
 * or a stale `pending` row older than `staleMinutes`), and sends/retries them
 * via `refundPayment` under the idempotency key `booking-cancel:<bookingId>`.
 */
export async function reconcileBookingRefunds(options?: {
  bookingId?: string;
  actorUserId?: string;
  staleMinutes?: number;
  includeFreshPending?: boolean;
  limit?: number;
  now?: Date;
}): Promise<ReconcileBookingRefundsResult> {
  if (await isPreviewModeActive()) {
    return { checkedCount: 0, succeededCount: 0, pendingCount: 0, failedCount: 0, results: [] };
  }

  const now = options?.now ?? new Date();
  const staleMinutes = Math.max(1, options?.staleMinutes ?? 10);
  const staleCutoff = new Date(now.getTime() - staleMinutes * 60_000);
  const includeFreshPending = Boolean(options?.includeFreshPending);
  const allowFailedRetry = Boolean(options?.includeFreshPending || options?.bookingId);
  const limit = Math.min(100, Math.max(1, options?.limit ?? 25));

  const bookingFilter = options?.bookingId
    ? sql`AND b.id = ${options.bookingId}`
    : sql``;

  const queryRes = await db.execute<ReconcileCandidateRow>(sql`
    SELECT DISTINCT ON (b.id)
      b.id AS booking_id,
      b.parent_user_id,
      b.cancelled_by_user_id,
      b.cancellation_reason,
      b.refund_amount_millimes,
      o.id AS order_id,
      o.user_id AS order_user_id,
      p.id AS payment_id,
      pr.id AS refund_row_id,
      pr.status AS refund_row_status,
      pr.reason AS refund_row_reason
    FROM avs_booking_requests b
    JOIN orders o
      ON o.item_type = 'booking'
     AND o.item_id = b.id
    JOIN payments p
      ON p.order_id = o.id
     AND p.status IN ('paid', 'partially_refunded')
    LEFT JOIN payment_refunds pr
      ON pr.order_id = o.id
    WHERE b.status = 'CANCELLED'
      AND b.refund_amount_millimes > 0
      ${bookingFilter}
      AND NOT EXISTS (
        SELECT 1
        FROM payment_refunds pr_ok
        WHERE pr_ok.order_id = o.id
          AND pr_ok.status = 'succeeded'
      )
      AND (
        pr.id IS NULL
        OR (
          pr.status = 'pending'
          AND (
            ${includeFreshPending}
            OR pr.reason = 'BOOKING_CANCELLED_BEFORE_PAYMENT_VERIFY'
            OR pr.created_at <= ${staleCutoff}
          )
        )
        OR (
          pr.status = 'failed'
          AND ${allowFailedRetry}
        )
      )
    ORDER BY b.id, p.created_at DESC, pr.created_at DESC NULLS LAST
    LIMIT ${limit}
  `);

  const summary: ReconcileBookingRefundsResult = {
    checkedCount: queryRes.rows.length,
    succeededCount: 0,
    pendingCount: 0,
    failedCount: 0,
    results: [],
  };

  for (const row of queryRes.rows) {
    try {
      const refundResult = await refundPayment({
        paymentId: row.payment_id,
        actorUserId: options?.actorUserId ?? row.cancelled_by_user_id ?? row.order_user_id,
        amountMillimes: row.refund_amount_millimes,
        reason: row.refund_row_reason ?? `BOOKING_${row.cancellation_reason ?? "CANCELLED"}`,
        idempotencyKey: `booking-cancel:${row.booking_id}`,
        keepPendingOnFailure: true,
        skipNotification: true,
        allowRetryPending: true,
      });

      if (refundResult.status === "pending") {
        summary.pendingCount += 1;
        summary.results.push({
          bookingId: row.booking_id,
          refundId: refundResult.refundId,
          status: "pending",
        });
      } else {
        summary.succeededCount += 1;
        summary.results.push({
          bookingId: row.booking_id,
          refundId: refundResult.refundId,
          status: "succeeded",
        });

        if (row.parent_user_id) {
          const [famUser] = await db
            .select({ locale: user.locale })
            .from(user)
            .where(eq(user.id, row.parent_user_id))
            .limit(1);
          const famLocale = famUser?.locale === "ar" ? "ar" : "fr";
          const amountLabel = formatAccessiblePrice(row.refund_amount_millimes, famLocale);

          await db.insert(notifications).values({
            userId: row.parent_user_id,
            type: "booking_refund",
            title: famLocale === "ar" ? "تم استرداد المبلغ" : "Remboursement effectué",
            body:
              famLocale === "ar"
                ? `تم تنفيذ استرداد بمبلغ ${amountLabel} بنجاح.`
                : `Un remboursement de ${amountLabel} a été effectué.`,
            href: `/${famLocale}/mes-rendez-vous`,
          });
        }
      }
    } catch (err) {
      summary.failedCount += 1;
      const msg = err instanceof Error ? err.message.slice(0, 200) : "RECONCILE_FAILED";
      logger.warn("booking.reconcile_refund_failed", {
        bookingId: row.booking_id,
        error: msg,
      });
      summary.results.push({
        bookingId: row.booking_id,
        refundId: row.refund_row_id ?? undefined,
        status: "failed",
        error: msg,
      });
    }
  }

  return summary;
}
