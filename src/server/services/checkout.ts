import { and, desc, eq, gt, inArray, ne, or, sql } from "drizzle-orm";
import { db } from "@/server/db";
import {
  auditLogs,
  avsBookingRequests,
  avsProfiles,
  courses,
  enrollments,
  notifications,
  orders,
  paymentRefunds,
  payments,
  purchases,
  resources,
  user,
} from "@/server/db/schema";
import { getPaymentGateway } from "@/server/payments";
import {
  CLICTOPAY_MAX_SESSION_TIMEOUT_SECS,
  computeBookingSessionTimeoutSecs,
} from "@/server/payments/clictopay";
import {
  PaymentProviderTimeoutError,
  type PaymentProvider,
  type VerificationResult,
} from "@/server/payments/types";
import { isPreviewModeActive } from "@/server/auth/impersonation";
import { logger } from "@/server/security/logger";
import { BLOCKING_BOOKING_STATUSES } from "@/server/practitioners/availability-math";
import { expireBookingHolds, expireBookingHoldsTx, lockPractitionerDay } from "@/server/practitioners/booking-holds";

export type OrderItemType = "course" | "resource" | "booking";
type OrderRow = typeof orders.$inferSelect;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function hasEntitlement(userId: string, type: OrderItemType, itemId: string) {
  if (type === "course") {
    const row = await db.query.enrollments.findFirst({
      where: and(
        eq(enrollments.userId, userId),
        eq(enrollments.courseId, itemId),
        inArray(enrollments.status, ["active", "completed"]),
      ),
    });
    return Boolean(row);
  }
  if (type === "resource") {
    const row = await db.query.purchases.findFirst({
      where: and(eq(purchases.userId, userId), eq(purchases.resourceId, itemId)),
    });
    return Boolean(row);
  }
  const [booking] = await db
    .select({ id: avsBookingRequests.id })
    .from(avsBookingRequests)
    .where(
      and(
        eq(avsBookingRequests.id, itemId),
        eq(avsBookingRequests.parentUserId, userId),
        inArray(avsBookingRequests.paymentStatus, ["HELD_IN_ESCROW", "RELEASED_TO_PRACTITIONER"]),
      ),
    )
    .limit(1);
  return Boolean(booking);
}

export async function resolveSellableItem(
  type: OrderItemType,
  itemId: string,
  userId?: string,
): Promise<{
  id: string;
  label: string;
  amountMillimes: number;
  holdExpiresAt?: Date | null;
} | null> {
  if (type === "course") {
    const [item] = await db
      .select()
      .from(courses)
      .where(and(eq(courses.id, itemId), eq(courses.published, true)))
      .limit(1);
    return item ? { id: item.id, label: item.titleFr, amountMillimes: item.priceMillimes } : null;
  }

  if (type === "resource") {
    const [item] = await db
      .select()
      .from(resources)
      .where(and(eq(resources.id, itemId), eq(resources.published, true)))
      .limit(1);
    return item ? { id: item.id, label: item.titleFr, amountMillimes: item.priceMillimes } : null;
  }

  if (!userId) return null;
  await expireBookingHolds();
  const now = new Date();
  const [booking] = await db
    .select({
      id: avsBookingRequests.id,
      amountMillimes: avsBookingRequests.amountMillimes,
      holdExpiresAt: avsBookingRequests.holdExpiresAt,
      displayName: avsProfiles.displayName,
    })
    .from(avsBookingRequests)
    .innerJoin(avsProfiles, eq(avsProfiles.id, avsBookingRequests.avsProfileId))
    .where(
      and(
        eq(avsBookingRequests.id, itemId),
        eq(avsBookingRequests.parentUserId, userId),
        eq(avsBookingRequests.paymentMode, "PLATFORM_ESCROW"),
        eq(avsBookingRequests.paymentStatus, "PENDING_PAYMENT"),
        inArray(avsBookingRequests.status, [
          "AWAITING_PAYMENT",
          "AWAITING_PRACTITIONER_CONFIRMATION",
          "PENDING",
        ]),
        or(
          ne(avsBookingRequests.status, "AWAITING_PAYMENT"),
          gt(avsBookingRequests.holdExpiresAt, now),
        ),
      ),
    )
    .limit(1);
  return booking
    ? {
        id: booking.id,
        label: `Consultation - ${booking.displayName}`,
        amountMillimes: booking.amountMillimes,
        holdExpiresAt: booking.holdExpiresAt,
      }
    : null;
}

async function grantPaidOrderTx(tx: Transaction, order: OrderRow, externalPaymentId?: string | null) {
  let granted = false;

  if (order.itemType === "course") {
    const existing = await tx.query.enrollments.findFirst({
      where: and(eq(enrollments.userId, order.userId), eq(enrollments.courseId, order.itemId)),
    });
    if (!existing) {
      const inserted = await tx
        .insert(enrollments)
        .values({ userId: order.userId, courseId: order.itemId, status: "active" })
        .onConflictDoNothing({ target: [enrollments.userId, enrollments.courseId] })
        .returning({ id: enrollments.id });
      granted = inserted.length > 0;
    } else if (existing.status === "cancelled") {
      await tx
        .update(enrollments)
        .set({ status: "active" })
        .where(eq(enrollments.id, existing.id));
      granted = true;
    }
  } else if (order.itemType === "resource") {
    const inserted = await tx
      .insert(purchases)
      .values({ userId: order.userId, orderId: order.id, resourceId: order.itemId })
      .onConflictDoNothing({ target: [purchases.userId, purchases.resourceId] })
      .returning({ id: purchases.id });
    granted = inserted.length > 0;
  } else if (order.itemType === "booking") {
    const now = new Date();
    // 1) Read practitioner + date without taking a row lock first so our lock order matches
    // POST /api/avs/bookings (advisory lock -> row lock) and prevents cross-tx deadlocks.
    const [bookingKey] = await tx
      .select({
        id: avsBookingRequests.id,
        avsProfileId: avsBookingRequests.avsProfileId,
        requestedDate: avsBookingRequests.requestedDate,
      })
      .from(avsBookingRequests)
      .where(
        and(
          eq(avsBookingRequests.id, order.itemId),
          eq(avsBookingRequests.parentUserId, order.userId),
        ),
      )
      .limit(1);

    if (!bookingKey) {
      return false;
    }

    // 2) Acquire the same per-(practitioner, date) advisory lock as booking creation.
    await lockPractitionerDay(tx, bookingKey.avsProfileId, String(bookingKey.requestedDate));

    // 3) Lock the booking row FOR UPDATE inside the advisory lock and re-check eligibility.
    const [lockedBooking] = await tx
      .select()
      .from(avsBookingRequests)
      .where(
        and(
          eq(avsBookingRequests.id, bookingKey.id),
          eq(avsBookingRequests.parentUserId, order.userId),
        ),
      )
      .for("update")
      .limit(1);

    if (!lockedBooking || lockedBooking.paymentStatus !== "PENDING_PAYMENT") {
      return false;
    }

    // Expire any other overdue holds for this practitioner/date before checking slot contention.
    await expireBookingHoldsTx(tx, {
      now,
      avsProfileId: lockedBooking.avsProfileId,
      requestedDate: String(lockedBooking.requestedDate),
      excludeBookingId: lockedBooking.id,
    });

    const slotPrefix = String(lockedBooking.requestedTimeSlot).slice(0, 5);
    const [conflicting] = await tx
      .select({ id: avsBookingRequests.id })
      .from(avsBookingRequests)
      .where(
        and(
          eq(avsBookingRequests.avsProfileId, lockedBooking.avsProfileId),
          eq(avsBookingRequests.requestedDate, lockedBooking.requestedDate),
          sql`left(${avsBookingRequests.requestedTimeSlot}, 5) = ${slotPrefix}`,
          ne(avsBookingRequests.id, lockedBooking.id),
          inArray(avsBookingRequests.status, [...BLOCKING_BOOKING_STATUSES]),
        ),
      )
      .limit(1);

    const canReattach =
      !conflicting &&
      lockedBooking.status !== "DECLINED" &&
      (lockedBooking.status !== "CANCELLED" || lockedBooking.cancellationReason === "PAYMENT_TIMEOUT");

    const paymentMethodValue = order.provider === "clictopay" ? "CLICTOPAY" : "MOCK";
    const paymentRefValue = externalPaymentId ?? order.id;

    if (!canReattach) {
      // Hold expired, booking cancelled before verification, or booking declined:
      // queue a refund record in payment_refunds without making an external provider call.
      const isCancelledBeforeVerify =
        lockedBooking.status === "CANCELLED" && lockedBooking.cancellationReason !== "PAYMENT_TIMEOUT";
      const refundReason = isCancelledBeforeVerify
        ? "BOOKING_CANCELLED_BEFORE_PAYMENT_VERIFY"
        : "BOOKING_HOLD_EXPIRED_SLOT_TAKEN";
      const refundIdempotencyKey = isCancelledBeforeVerify ? `booking-cancel:${lockedBooking.id}` : undefined;

      const [paymentRow] = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(desc(payments.createdAt))
        .limit(1);

      if (paymentRow) {
        const [existingRefund] = await tx
          .select({ id: paymentRefunds.id })
          .from(paymentRefunds)
          .where(eq(paymentRefunds.orderId, order.id))
          .limit(1);
        if (!existingRefund) {
          await tx.insert(paymentRefunds).values({
            paymentId: paymentRow.id,
            orderId: order.id,
            actorUserId: null,
            provider: order.provider === "clictopay" ? "clictopay" : "mock",
            amountMillimes: order.amountMillimes,
            reason: refundReason,
            status: "pending",
            ...(refundIdempotencyKey ? { idempotencyKey: refundIdempotencyKey } : {}),
            raw: {
              bookingId: lockedBooking.id,
              bookingStatus: lockedBooking.status,
              conflictingBookingId: conflicting?.id ?? null,
            },
          });
        }
      }

      const refundMoneyPatch =
        lockedBooking.status === "CANCELLED"
          ? {
              refundAmountMillimes: lockedBooking.amountMillimes,
              practitionerKeptMillimes: 0,
              platformKeptMillimes: 0,
            }
          : {};

      await tx
        .update(avsBookingRequests)
        .set({
          paymentStatus: "REFUND_PENDING",
          escrowStatus: "NOT_APPLICABLE",
          ...refundMoneyPatch,
          paymentMethod: paymentMethodValue,
          paymentReference: paymentRefValue,
          paidAt: now,
          updatedAt: now,
        })
        .where(eq(avsBookingRequests.id, lockedBooking.id));

      const [owner] = await tx.select({ locale: user.locale }).from(user).where(eq(user.id, order.userId)).limit(1);
      const locale = owner?.locale === "ar" ? "ar" : "fr";
      await tx.insert(notifications).values({
        userId: order.userId,
        type: "purchase",
        title: locale === "ar" ? "انتهت مهلة الحجز — جارٍ الاسترداد" : "Créneau repris — remboursement en cours",
        body:
          locale === "ar"
            ? `وصل دفع « ${order.itemLabel} » بعد انتهاء مهلة الحجز وتم حجز الموعد. تم تسجيل طلب استرداد المبلغ.`
            : `Le paiement de « ${order.itemLabel} » est arrivé après l'expiration du délai et le créneau a été repris. Un remboursement est en cours.`,
        href: `/${locale}/mes-rendez-vous`,
      });
      await tx.insert(auditLogs).values({
        actorUserId: order.userId,
        action: "payment.refund_queued_hold_expired",
        entityType: "booking",
        entityId: lockedBooking.id,
        metadata: {
          orderId: order.id,
          paymentId: paymentRow?.id ?? null,
          conflictingBookingId: conflicting?.id ?? null,
        },
      });
      return false;
    }

    const movedToConfirmation =
      lockedBooking.status === "AWAITING_PAYMENT" || lockedBooking.status === "CANCELLED";
    const nextStatus = movedToConfirmation ? "AWAITING_PRACTITIONER_CONFIRMATION" : lockedBooking.status;

    const updated = await tx
      .update(avsBookingRequests)
      .set({
        status: nextStatus,
        holdExpiresAt: null,
        cancellationReason: null,
        cancelledAt: null,
        paymentStatus: "HELD_IN_ESCROW",
        escrowStatus: "HELD_IN_ESCROW",
        paymentMethod: paymentMethodValue,
        paymentReference: paymentRefValue,
        paidAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(avsBookingRequests.id, lockedBooking.id),
          eq(avsBookingRequests.parentUserId, order.userId),
          eq(avsBookingRequests.paymentStatus, "PENDING_PAYMENT"),
        ),
      )
      .returning({ id: avsBookingRequests.id });
    granted = updated.length > 0;

    if (granted && movedToConfirmation) {
      const [prac] = await tx
        .select({ userId: avsProfiles.userId, directoryType: avsProfiles.directoryType })
        .from(avsProfiles)
        .where(eq(avsProfiles.id, lockedBooking.avsProfileId))
        .limit(1);
      if (prac?.userId) {
        const [pracUser] = await tx.select({ locale: user.locale }).from(user).where(eq(user.id, prac.userId)).limit(1);
        const pracLocale = pracUser?.locale === "ar" ? "ar" : "fr";
        await tx.insert(notifications).values({
          userId: prac.userId,
          type: "booking_paid",
          title: pracLocale === "ar" ? "طلب موعد جديد مدفوع" : "Nouvelle demande de rendez-vous payée",
          body: pracLocale === "ar" ? "راجع الطلب في مساحة المواعيد." : "Consultez la demande dans votre espace de rendez-vous.",
          href: prac.directoryType === "SPECIALIST" ? `/${pracLocale}/specialist/consultations` : `/${pracLocale}/avs/espace`,
        });
      }
    }
  } else {
    throw new Error("UNSUPPORTED_ORDER_ITEM_TYPE");
  }

  if (!granted) return false;

  const [owner] = await tx.select({ locale: user.locale }).from(user).where(eq(user.id, order.userId)).limit(1);
  const locale = owner?.locale === "ar" ? "ar" : "fr";

  const isBooking = order.itemType === "booking";
  await tx.insert(notifications).values({
    userId: order.userId,
    type: "purchase",
    title: isBooking
      ? locale === "ar"
        ? "تم تأكيد دفع الموعد"
        : "Paiement du rendez-vous confirmé"
      : locale === "ar"
      ? "تم تفعيل الوصول"
      : "Accès activé",
    body: isBooking
      ? locale === "ar"
        ? `تم تأكيد دفع حجز « ${order.itemLabel} » وبات بانتظار تأكيد الممارس.`
        : `Le règlement de « ${order.itemLabel} » est confirmé et en attente de validation du praticien.`
      : locale === "ar"
      ? `أصبح وصولك إلى « ${order.itemLabel} » مفعّلاً الآن.`
      : `Votre accès à « ${order.itemLabel} » est maintenant actif.`,
    href: isBooking ? `/${locale}/mes-rendez-vous` : `/${locale}/dashboard`,
  });

  await tx.insert(auditLogs).values({
    actorUserId: order.userId,
    action: "entitlement.granted",
    entityType: order.itemType,
    entityId: order.itemId,
    metadata: { orderId: order.id, provider: order.provider },
  });

  return true;
}

export async function createOrderCheckout(input: {
  userId: string;
  userName: string;
  userEmail: string;
  locale: "fr" | "ar" | "en";
  itemType: OrderItemType;
  itemId: string;
  provider: PaymentProvider;
  idempotencyKey: string;
}) {
  if (await isPreviewModeActive()) {
    throw new Error("PREVIEW_READ_ONLY");
  }
  const existing = await db.query.orders.findFirst({
    where: and(eq(orders.userId, input.userId), eq(orders.idempotencyKey, input.idempotencyKey)),
  });
  if (existing) {
    const payment = await db.query.payments.findFirst({ where: eq(payments.orderId, existing.id) });
    return { order: existing, payment, reused: true };
  }

  const item = await resolveSellableItem(input.itemType, input.itemId, input.userId);
  if (!item) throw new Error("ITEM_NOT_FOUND");

  if (item.amountMillimes === 0) {
    const order = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(orders)
        .values({
          userId: input.userId,
          itemType: input.itemType,
          itemId: item.id,
          itemLabel: item.label,
          amountMillimes: 0,
          status: "paid",
          provider: "free",
          idempotencyKey: input.idempotencyKey,
        })
        .returning();
      await grantPaidOrderTx(tx, created, null);
      return created;
    });
    return { order, payment: null, reused: false };
  }

  const gateway = getPaymentGateway(input.provider);
  if (!gateway.isConfigured()) throw new Error("PAYMENT_PROVIDER_NOT_CONFIGURED");

  // Idempotent open-order reuse: if the same user already has an open pending
  // order for this exact item and provider with an active gateway checkout, reuse it.
  const openOrder = await db.query.orders.findFirst({
    where: and(
      eq(orders.userId, input.userId),
      eq(orders.itemType, input.itemType),
      eq(orders.itemId, item.id),
      eq(orders.provider, input.provider),
      eq(orders.status, "pending"),
    ),
    orderBy: [desc(orders.createdAt)],
  });
  if (openOrder && openOrder.amountMillimes === item.amountMillimes) {
    const openPayment = await db.query.payments.findFirst({ where: eq(payments.orderId, openOrder.id) });
    if (openPayment?.externalPaymentId && openPayment.checkoutUrl) {
      if (input.provider === "mock") {
        return { order: openOrder, payment: openPayment, reused: true };
      }
      try {
        const checked = await gateway.verify(openPayment.externalPaymentId, openOrder.amountMillimes);
        if (checked.status === "pending") {
          return { order: openOrder, payment: openPayment, reused: true };
        }
        await applyVerification(openPayment.id, openOrder.id, checked);
        if (checked.status === "paid") {
          const [refreshedOrder] = await db.select().from(orders).where(eq(orders.id, openOrder.id)).limit(1);
          const [refreshedPayment] = await db.select().from(payments).where(eq(payments.id, openPayment.id)).limit(1);
          return {
            order: refreshedOrder ?? openOrder,
            payment: refreshedPayment ?? openPayment,
            reused: true,
          };
        }
      } catch {
        // Fall through to creating a fresh order if the prior external reference cannot be checked.
      }
    }
  }

  const [order] = await db
    .insert(orders)
    .values({
      userId: input.userId,
      itemType: input.itemType,
      itemId: item.id,
      itemLabel: item.label,
      amountMillimes: item.amountMillimes,
      provider: input.provider,
      idempotencyKey: input.idempotencyKey,
    })
    .returning();

  try {
    const sessionTimeoutSecs =
      input.itemType === "booking"
        ? (computeBookingSessionTimeoutSecs(item.holdExpiresAt) ?? CLICTOPAY_MAX_SESSION_TIMEOUT_SECS)
        : undefined;
    const checkout = await gateway.createCheckout({
      orderId: order.id,
      amountMillimes: order.amountMillimes,
      currency: "TND",
      customerName: input.userName,
      customerEmail: input.userEmail,
      locale: input.locale,
      description: item.label,
      sessionTimeoutSecs,
    });
    const [payment] = await db
      .insert(payments)
      .values({
        orderId: order.id,
        provider: input.provider,
        externalPaymentId: checkout.externalPaymentId,
        amountMillimes: order.amountMillimes,
        checkoutUrl: checkout.checkoutUrl,
        raw: checkout.raw,
      })
      .returning();
    return { order, payment, reused: false };
  } catch (error) {
    await db.update(orders).set({ status: "failed", updatedAt: new Date() }).where(eq(orders.id, order.id));
    logger.error("payment.checkout_creation_failed", {
      orderId: order.id,
      provider: input.provider,
      error: error instanceof Error ? error.message : "unknown",
    });
    throw error;
  }
}

export async function verifyAndApplyPayment(paymentId: string): Promise<VerificationResult> {
  if (await isPreviewModeActive()) throw new Error("PREVIEW_READ_ONLY");
  const payment = await db.query.payments.findFirst({ where: eq(payments.id, paymentId) });
  if (!payment?.externalPaymentId) throw new Error("PAYMENT_NOT_FOUND");
  if (payment.provider === "flouci") throw new Error("HISTORIC_PROVIDER_UNSUPPORTED");
  const result = await getPaymentGateway(payment.provider as PaymentProvider).verify(
    payment.externalPaymentId,
    payment.amountMillimes,
  );
  await applyVerification(payment.id, payment.orderId, result);
  return result;
}

export async function verifyAndApplyByExternalId(provider: PaymentProvider, externalPaymentId: string) {
  if (await isPreviewModeActive()) throw new Error("PREVIEW_READ_ONLY");
  const payment = await db.query.payments.findFirst({
    where: and(eq(payments.provider, provider), eq(payments.externalPaymentId, externalPaymentId)),
  });
  if (!payment) throw new Error("PAYMENT_NOT_FOUND");
  const result = await getPaymentGateway(provider).verify(externalPaymentId, payment.amountMillimes);
  await applyVerification(payment.id, payment.orderId, result);
  return { payment, result };
}

export async function verifyAndApplyByOrderId(orderId: string) {
  if (await isPreviewModeActive()) throw new Error("PREVIEW_READ_ONLY");
  const [row] = await db
    .select({ order: orders, payment: payments })
    .from(orders)
    .innerJoin(payments, eq(payments.orderId, orders.id))
    .where(eq(orders.id, orderId))
    .limit(1);
  if (!row || !row.payment.externalPaymentId) throw new Error("PAYMENT_NOT_FOUND");
  if (row.payment.provider === "flouci") throw new Error("HISTORIC_PROVIDER_UNSUPPORTED");
  const result = await getPaymentGateway(row.payment.provider as PaymentProvider).verify(
    row.payment.externalPaymentId,
    row.order.amountMillimes,
  );
  await applyVerification(row.payment.id, row.order.id, result);
  return { order: row.order, payment: row.payment, result };
}

/**
 * Booking orders: take the practitioner-day advisory lock before any row lock. Booking creation,
 * cancellation and the hold sweep all lock the day first and then update `orders`. Locking the
 * order row first here would invert that order and can deadlock with them. The lock is
 * transaction-scoped and re-entrant, so taking it again later in the same transaction is harmless.
 */
async function lockBookingDayForOrderTx(tx: Transaction, orderId: string) {
  const [orderKey] = await tx
    .select({ itemType: orders.itemType, itemId: orders.itemId, userId: orders.userId })
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);
  if (!orderKey || orderKey.itemType !== "booking") return;
  const [bookingKey] = await tx
    .select({ avsProfileId: avsBookingRequests.avsProfileId, requestedDate: avsBookingRequests.requestedDate })
    .from(avsBookingRequests)
    .where(and(eq(avsBookingRequests.id, orderKey.itemId), eq(avsBookingRequests.parentUserId, orderKey.userId)))
    .limit(1);
  if (bookingKey) await lockPractitionerDay(tx, bookingKey.avsProfileId, String(bookingKey.requestedDate));
}

async function applyVerification(paymentId: string, orderId: string, result: VerificationResult) {
  await db.transaction(async (tx) => {
    await lockBookingDayForOrderTx(tx, orderId);
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update").limit(1);
    if (!order) throw new Error("ORDER_NOT_FOUND");

    // Paid and refunded states are terminal/authoritative for checkout verification.
    // A later re-verification (retry, stale provider read, replay) must never downgrade
    // an order that has already been confirmed paid or refunded.
    if (order.status === "paid" || order.status === "refunded" || order.status === "partially_refunded") {
      return;
    }

    // A payment provider can only confirm the server-side amount (TND 788) and order reference
    // recorded when the order was created. Client totals never participate in this decision.
    const amountPresent = typeof result.amountMillimes === "number" && Number.isSafeInteger(result.amountMillimes);
    const amountMatches = amountPresent && result.amountMillimes === order.amountMillimes;
    const normalizedCurrency = result.currency?.trim().toUpperCase();
    const currencyMatches = normalizedCurrency === "788" || normalizedCurrency === "TND";
    const referenceMatches = result.merchantReference === undefined || result.merchantReference === order.id;

    let normalized: VerificationResult["status"] = result.status;
    let reason = result.failureReason;
    if (result.status === "paid") {
      if (!amountMatches || !currencyMatches) {
        normalized = "failed";
        reason = "AMOUNT_UNVERIFIED";
      } else if (!referenceMatches) {
        normalized = "failed";
        reason = "REFERENCE_MISMATCH";
      }
    }
    const status = normalized;

    await tx
      .update(payments)
      .set({
        status,
        raw: {
          ...(result.raw ?? {}),
          amountMatches,
          currencyMatches,
          referenceMatches,
          ...(reason ? { reason } : {}),
        },
        updatedAt: new Date(),
      })
      .where(eq(payments.id, paymentId));
    await tx.update(orders).set({ status, updatedAt: new Date() }).where(eq(orders.id, orderId));

    if (status === "paid") {
      await grantPaidOrderTx(tx, order, result.externalPaymentId);
    }
  });
}

function isRefundTimeoutError(error: unknown): boolean {
  if (error instanceof PaymentProviderTimeoutError) return true;
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: string; code?: string; message?: string; cause?: unknown };
  if (
    err.name === "TimeoutError" ||
    err.name === "AbortError" ||
    err.code === "ETIMEDOUT" ||
    err.code === "UND_ERR_CONNECT_TIMEOUT" ||
    err.code === "UND_ERR_BODY_TIMEOUT" ||
    err.code === "UND_ERR_HEADERS_TIMEOUT"
  ) {
    return true;
  }
  if (typeof err.message === "string" && /\btime(?:d\s*)?out\b|aborted due to timeout/i.test(err.message)) {
    return true;
  }
  return err.cause ? isRefundTimeoutError(err.cause) : false;
}

export type RefundPaymentResult = {
  paymentId: string;
  orderId: string;
  refundId: string;
  status: "partially_refunded" | "refunded" | "pending";
  pendingVerification: boolean;
  refundedMillimes: number;
  totalRefundedMillimes: number;
};

async function executeAndFinalizeRefund(params: {
  payment: typeof payments.$inferSelect;
  order: typeof orders.$inferSelect;
  refundRow: typeof paymentRefunds.$inferSelect;
  refundAmount: number;
  actorUserId: string;
  reason: string;
  keepPendingOnFailure: boolean;
  throwOnKeepPendingError?: boolean;
  skipNotification?: boolean;
}): Promise<RefundPaymentResult> {
  const { payment, order, refundRow, refundAmount, actorUserId, reason } = params;

  // Call the payment provider outside any DB transaction.
  const gateway = getPaymentGateway(payment.provider as PaymentProvider);
  let gatewayRefund: Awaited<ReturnType<typeof gateway.refund>> | null = null;
  let gatewayError: unknown = null;
  let timedOut = false;

  try {
    gatewayRefund = await gateway.refund(payment.externalPaymentId!, refundAmount);
  } catch (error) {
    gatewayError = error;
    timedOut = isRefundTimeoutError(error);
  }

  // Lock the payment row FOR UPDATE again and finalize the reserved refund.
  if (gatewayError) {
    if (timedOut || params.keepPendingOnFailure) {
      const pendingResult = await db.transaction(async (tx) => {
        const [lockedPayment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.id, payment.id))
          .for("update")
          .limit(1);

        await tx
          .update(paymentRefunds)
          .set({
            status: "pending",
            raw: timedOut
              ? { timeout: true }
              : {
                  pendingRetry: true,
                  error: gatewayError instanceof Error ? gatewayError.message.slice(0, 300) : "REFUND_ERROR",
                },
          })
          .where(eq(paymentRefunds.id, refundRow.id));

        await tx.insert(auditLogs).values({
          actorUserId,
          action: "payment.refund_pending",
          entityType: "payment",
          entityId: payment.id,
          metadata: {
            refundId: refundRow.id,
            orderId: order.id,
            provider: payment.provider,
            amountMillimes: refundAmount,
            reason,
            timedOut,
          },
        });

        return {
          paymentId: payment.id,
          orderId: order.id,
          refundId: refundRow.id,
          status: "pending" as const,
          pendingVerification: true,
          refundedMillimes: refundAmount,
          totalRefundedMillimes: lockedPayment?.refundedMillimes ?? payment.refundedMillimes,
        };
      });
      logger.warn("payment.refund_pending_verification", {
        paymentId: payment.id,
        refundId: refundRow.id,
        orderId: order.id,
        timedOut,
      });
      if (params.throwOnKeepPendingError) {
        throw gatewayError;
      }
      return pendingResult;
    }

    await db.transaction(async (tx) => {
      await tx
        .select({ id: payments.id })
        .from(payments)
        .where(eq(payments.id, payment.id))
        .for("update")
        .limit(1);

      await tx
        .update(paymentRefunds)
        .set({
          status: "failed",
          raw: {
            error: gatewayError instanceof Error ? gatewayError.message.slice(0, 300) : "REFUND_FAILED",
          },
        })
        .where(eq(paymentRefunds.id, refundRow.id));

      await tx.insert(auditLogs).values({
        actorUserId,
        action: "payment.refund_failed",
        entityType: "payment",
        entityId: payment.id,
        metadata: {
          refundId: refundRow.id,
          orderId: order.id,
          provider: payment.provider,
          amountMillimes: refundAmount,
          reason,
        },
      });
    });

    throw gatewayError;
  }

  return db.transaction(async (tx) => {
    const [lockedPayment] = await tx
      .select()
      .from(payments)
      .where(eq(payments.id, payment.id))
      .for("update")
      .limit(1);
    if (!lockedPayment) throw new Error("PAYMENT_NOT_FOUND");
    if (!["paid", "partially_refunded"].includes(lockedPayment.status)) throw new Error("NOT_REFUNDABLE");

    const lockedRemaining = lockedPayment.amountMillimes - lockedPayment.refundedMillimes;
    if (refundAmount > lockedRemaining) throw new Error("INVALID_REFUND_AMOUNT");

    const newTotalRefunded = lockedPayment.refundedMillimes + refundAmount;
    const fullRefund = newTotalRefunded === lockedPayment.amountMillimes;
    const nextStatus = fullRefund ? "refunded" : "partially_refunded";
    const now = new Date();

    await tx
      .update(payments)
      .set({
        refundedMillimes: newTotalRefunded,
        status: nextStatus,
        refundedAt: now,
        updatedAt: now,
      })
      .where(eq(payments.id, lockedPayment.id));

    await tx
      .update(orders)
      .set({ status: nextStatus, updatedAt: now })
      .where(eq(orders.id, order.id));

    await tx
      .update(paymentRefunds)
      .set({
        status: "succeeded",
        externalRefundId: gatewayRefund?.externalRefundId ?? null,
        raw: gatewayRefund?.raw ?? null,
      })
      .where(eq(paymentRefunds.id, refundRow.id));

    if (order.itemType === "booking") {
      if (fullRefund) {
        await tx
          .update(avsBookingRequests)
          .set({
            escrowStatus: "REFUNDED",
            paymentStatus: "REFUNDED_TO_PARENT",
            refundedAt: now,
            updatedAt: now,
          })
          .where(eq(avsBookingRequests.id, order.itemId));
      } else {
        await tx
          .update(avsBookingRequests)
          .set({
            paymentStatus: "PARTIALLY_REFUNDED",
            refundedAt: now,
            updatedAt: now,
          })
          .where(eq(avsBookingRequests.id, order.itemId));
      }
    } else if (fullRefund) {
      if (order.itemType === "course") {
        await tx
          .update(enrollments)
          .set({ status: "cancelled" })
          .where(and(eq(enrollments.userId, order.userId), eq(enrollments.courseId, order.itemId)));
      } else if (order.itemType === "resource") {
        await tx.delete(purchases).where(eq(purchases.orderId, order.id));
      }
    }

    if (!params.skipNotification) {
      const [owner] = await tx
        .select({ locale: user.locale })
        .from(user)
        .where(eq(user.id, order.userId))
        .limit(1);
      const locale = owner?.locale === "ar" ? "ar" : "fr";

      await tx.insert(notifications).values({
        userId: order.userId,
        type: "refund",
        title: locale === "ar" ? "تم تنفيذ استرداد مالي" : "Remboursement effectué",
        body:
          locale === "ar"
            ? `تم استرداد ${(refundAmount / 1000).toFixed(3)} د.ت للطلب « ${order.itemLabel} ».`
            : `Un remboursement de ${(refundAmount / 1000).toFixed(3)} TND a été émis pour « ${order.itemLabel} ».`,
        href: order.itemType === "booking" ? `/${locale}/mes-rendez-vous` : `/${locale}/dashboard`,
      });
    }

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "payment.refund",
      entityType: "payment",
      entityId: lockedPayment.id,
      metadata: {
        refundId: refundRow.id,
        orderId: order.id,
        provider: lockedPayment.provider,
        amountMillimes: refundAmount,
        totalRefundedMillimes: newTotalRefunded,
        fullRefund,
        reason,
      },
    });

    return {
      paymentId: lockedPayment.id,
      orderId: order.id,
      refundId: refundRow.id,
      status: nextStatus,
      pendingVerification: false,
      refundedMillimes: refundAmount,
      totalRefundedMillimes: newTotalRefunded,
    };
  });
}

export async function refundPayment(input: {
  paymentId: string;
  actorUserId: string;
  amountMillimes?: number;
  reason: string;
  idempotencyKey?: string;
  keepPendingOnFailure?: boolean;
  skipNotification?: boolean;
  allowRetryPending?: boolean;
}): Promise<RefundPaymentResult> {
  if (await isPreviewModeActive()) throw new Error("PREVIEW_READ_ONLY");

  // Step A: Lock the payment row FOR UPDATE, verify remaining balance minus any
  // in-flight 'pending' refunds, and persist a 'pending' reservation before calling ClicToPay.
  const reserved = await db.transaction(async (tx) => {
    const [lockedPayment] = await tx
      .select()
      .from(payments)
      .where(eq(payments.id, input.paymentId))
      .for("update")
      .limit(1);
    if (!lockedPayment) throw new Error("PAYMENT_NOT_FOUND");
    if (lockedPayment.provider === "flouci") throw new Error("HISTORIC_PROVIDER_UNSUPPORTED");

    let existingPendingRow: typeof paymentRefunds.$inferSelect | undefined;
    let existingFailedRow: typeof paymentRefunds.$inferSelect | undefined;

    if (input.idempotencyKey) {
      const [existingByKey] = await tx
        .select()
        .from(paymentRefunds)
        .where(eq(paymentRefunds.idempotencyKey, input.idempotencyKey))
        .for("update")
        .limit(1);

      if (existingByKey) {
        if (existingByKey.status === "succeeded") {
          return {
            earlyReturn: {
              paymentId: lockedPayment.id,
              orderId: existingByKey.orderId,
              refundId: existingByKey.id,
              status: (lockedPayment.status === "partially_refunded" ? "partially_refunded" : "refunded") as
                | "partially_refunded"
                | "refunded",
              pendingVerification: false,
              refundedMillimes: existingByKey.amountMillimes,
              totalRefundedMillimes: lockedPayment.refundedMillimes,
            },
          };
        }
        if (existingByKey.status === "pending") {
          const startedAtRaw =
            existingByKey.raw && typeof existingByKey.raw.reconcileStartedAt === "string"
              ? Date.parse(existingByKey.raw.reconcileStartedAt)
              : NaN;
          const isActivelyReconciling =
            Number.isFinite(startedAtRaw) && Date.now() - startedAtRaw < 120_000;

          if (!input.allowRetryPending || isActivelyReconciling) {
            return {
              earlyReturn: {
                paymentId: lockedPayment.id,
                orderId: existingByKey.orderId,
                refundId: existingByKey.id,
                status: "pending" as const,
                pendingVerification: true,
                refundedMillimes: existingByKey.amountMillimes,
                totalRefundedMillimes: lockedPayment.refundedMillimes,
              },
            };
          }
          existingPendingRow = existingByKey;
        } else if (existingByKey.status === "failed") {
          existingFailedRow = existingByKey;
        }
      }
    }

    if (!["paid", "partially_refunded"].includes(lockedPayment.status)) throw new Error("NOT_REFUNDABLE");
    if (!lockedPayment.externalPaymentId) throw new Error("PAYMENT_NOT_FOUND");

    const [order] = await tx.select().from(orders).where(eq(orders.id, lockedPayment.orderId)).limit(1);
    if (!order) throw new Error("ORDER_NOT_FOUND");

    const gateway = getPaymentGateway(lockedPayment.provider as PaymentProvider);
    if (!gateway.isConfigured()) throw new Error("PAYMENT_PROVIDER_NOT_CONFIGURED");

    const excludeRefundId = existingPendingRow?.id;
    const [pendingAgg] = await tx
      .select({
        pendingMillimes: sql<number>`coalesce(sum(${paymentRefunds.amountMillimes}), 0)::int`,
      })
      .from(paymentRefunds)
      .where(
        excludeRefundId
          ? and(
              eq(paymentRefunds.paymentId, lockedPayment.id),
              eq(paymentRefunds.status, "pending"),
              ne(paymentRefunds.id, excludeRefundId),
            )
          : and(eq(paymentRefunds.paymentId, lockedPayment.id), eq(paymentRefunds.status, "pending")),
      );

    const pendingMillimes = pendingAgg?.pendingMillimes ?? 0;
    const remaining = lockedPayment.amountMillimes - lockedPayment.refundedMillimes - pendingMillimes;
    const refundAmount = existingPendingRow?.amountMillimes ?? input.amountMillimes ?? remaining;
    if (!Number.isSafeInteger(refundAmount) || refundAmount <= 0 || refundAmount > remaining) {
      throw new Error("INVALID_REFUND_AMOUNT");
    }

    let refundRow: typeof paymentRefunds.$inferSelect | undefined;
    if (existingPendingRow) {
      const [updated] = await tx
        .update(paymentRefunds)
        .set({
          actorUserId: input.actorUserId,
          raw: {
            ...(existingPendingRow.raw ?? {}),
            reconcileStartedAt: new Date().toISOString(),
          },
        })
        .where(eq(paymentRefunds.id, existingPendingRow.id))
        .returning();
      refundRow = updated;
    } else if (existingFailedRow) {
      const [updated] = await tx
        .update(paymentRefunds)
        .set({
          status: "pending",
          amountMillimes: refundAmount,
          reason: input.reason,
          actorUserId: input.actorUserId,
          raw: {
            ...(existingFailedRow.raw ?? {}),
            reconcileStartedAt: new Date().toISOString(),
          },
        })
        .where(eq(paymentRefunds.id, existingFailedRow.id))
        .returning();
      refundRow = updated;
    }

    if (!refundRow) {
      const [inserted] = await tx
        .insert(paymentRefunds)
        .values({
          paymentId: lockedPayment.id,
          orderId: order.id,
          actorUserId: input.actorUserId,
          provider: lockedPayment.provider,
          amountMillimes: refundAmount,
          reason: input.reason,
          status: "pending",
          idempotencyKey: input.idempotencyKey ?? null,
        })
        .returning();
      refundRow = inserted;
    }

    return {
      earlyReturn: null,
      payment: lockedPayment,
      order,
      refundRow,
      refundAmount,
    };
  });

  if (reserved.earlyReturn) {
    return reserved.earlyReturn;
  }

  return executeAndFinalizeRefund({
    payment: reserved.payment,
    order: reserved.order,
    refundRow: reserved.refundRow,
    refundAmount: reserved.refundAmount,
    actorUserId: input.actorUserId,
    reason: input.reason,
    keepPendingOnFailure: Boolean(input.keepPendingOnFailure),
    skipNotification: Boolean(input.skipNotification),
  });
}

export async function retryPendingRefund(input: {
  refundId: string;
  actorUserId: string;
}): Promise<RefundPaymentResult> {
  if (await isPreviewModeActive()) throw new Error("PREVIEW_READ_ONLY");

  const reserved = await db.transaction(async (tx) => {
    const [lockedRefund] = await tx
      .select()
      .from(paymentRefunds)
      .where(eq(paymentRefunds.id, input.refundId))
      .for("update")
      .limit(1);
    if (!lockedRefund) throw new Error("REFUND_NOT_FOUND");

    const [lockedPayment] = await tx
      .select()
      .from(payments)
      .where(eq(payments.id, lockedRefund.paymentId))
      .for("update")
      .limit(1);
    if (!lockedPayment) throw new Error("PAYMENT_NOT_FOUND");
    if (lockedPayment.provider === "flouci") throw new Error("HISTORIC_PROVIDER_UNSUPPORTED");

    if (lockedRefund.status === "succeeded") {
      return {
        earlyReturn: {
          paymentId: lockedPayment.id,
          orderId: lockedRefund.orderId,
          refundId: lockedRefund.id,
          status: (lockedPayment.status === "partially_refunded" ? "partially_refunded" : "refunded") as
            | "partially_refunded"
            | "refunded",
          pendingVerification: false,
          refundedMillimes: lockedRefund.amountMillimes,
          totalRefundedMillimes: lockedPayment.refundedMillimes,
        },
      };
    }

    if (!["pending", "failed"].includes(lockedRefund.status)) {
      throw new Error("REFUND_NOT_RETRYABLE");
    }
    if (!["paid", "partially_refunded"].includes(lockedPayment.status)) throw new Error("NOT_REFUNDABLE");
    if (!lockedPayment.externalPaymentId) throw new Error("PAYMENT_NOT_FOUND");

    const [order] = await tx.select().from(orders).where(eq(orders.id, lockedRefund.orderId)).limit(1);
    if (!order) throw new Error("ORDER_NOT_FOUND");

    const gateway = getPaymentGateway(lockedPayment.provider as PaymentProvider);
    if (!gateway.isConfigured()) throw new Error("PAYMENT_PROVIDER_NOT_CONFIGURED");

    const [otherPendingAgg] = await tx
      .select({
        pendingMillimes: sql<number>`coalesce(sum(${paymentRefunds.amountMillimes}), 0)::int`,
      })
      .from(paymentRefunds)
      .where(
        and(
          eq(paymentRefunds.paymentId, lockedPayment.id),
          eq(paymentRefunds.status, "pending"),
          ne(paymentRefunds.id, lockedRefund.id),
        ),
      );
    const otherPending = otherPendingAgg?.pendingMillimes ?? 0;
    const available = lockedPayment.amountMillimes - lockedPayment.refundedMillimes - otherPending;
    if (lockedRefund.amountMillimes <= 0 || lockedRefund.amountMillimes > available) {
      throw new Error("INVALID_REFUND_AMOUNT");
    }

    let currentRefund = lockedRefund;
    if (lockedRefund.status === "failed") {
      const [updated] = await tx
        .update(paymentRefunds)
        .set({ status: "pending", actorUserId: input.actorUserId })
        .where(eq(paymentRefunds.id, lockedRefund.id))
        .returning();
      if (updated) currentRefund = updated;
    }

    return {
      earlyReturn: null,
      payment: lockedPayment,
      order,
      refundRow: currentRefund,
      refundAmount: currentRefund.amountMillimes,
    };
  });

  if (reserved.earlyReturn) {
    return reserved.earlyReturn;
  }

  return executeAndFinalizeRefund({
    payment: reserved.payment,
    order: reserved.order,
    refundRow: reserved.refundRow,
    refundAmount: reserved.refundAmount,
    actorUserId: input.actorUserId,
    reason: reserved.refundRow.reason,
    keepPendingOnFailure: true,
    throwOnKeepPendingError: true,
  });
}

export async function markMockOrderPaid(orderId: string) {
  if (await isPreviewModeActive()) throw new Error("PREVIEW_READ_ONLY");
  await db.transaction(async (tx) => {
    await lockBookingDayForOrderTx(tx, orderId);
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.provider, "mock")))
      .limit(1);
    if (!order) throw new Error("ORDER_NOT_FOUND");

    await tx.update(orders).set({ status: "paid", updatedAt: new Date() }).where(eq(orders.id, orderId));
    await tx.update(payments).set({ status: "paid", updatedAt: new Date() }).where(eq(payments.orderId, orderId));
    await grantPaidOrderTx(tx, { ...order, status: "paid" }, `mock_${orderId}`);
  });
}

/**
 * Recovery helper for operations/reconciliation. The order must already be paid.
 * The entitlement grant is still idempotent because DB uniqueness is authoritative.
 */
export async function grantOrder(orderId: string) {
  await db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order || order.status !== "paid") return;
    await grantPaidOrderTx(tx, order, null);
  });
}
