import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { db } from "@/server/db";
import { avsBookingRequests, orders, paymentRefunds } from "@/server/db/schema";
import { reconcileBookingRefunds } from "@/server/practitioners/booking-cancellation";
import { isTrustedMutation } from "@/server/security/origin";
import { retryPendingRefund } from "@/server/services/checkout";

const idSchema = z.string().trim().min(1).max(64);

export async function POST(request: Request, { params }: { params: Promise<{ refundId: string }> }) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }
  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;

  const session = await getAdminSessionFor("payments.reconcile");
  if (!session || (await isImpersonationActive(await headers()))) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const parsedId = idSchema.safeParse((await params).refundId);
  if (!parsedId.success) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  }

  try {
    const [existingRefund] = await db
      .select({
        id: paymentRefunds.id,
        itemType: orders.itemType,
        itemId: orders.itemId,
      })
      .from(paymentRefunds)
      .innerJoin(orders, eq(orders.id, paymentRefunds.orderId))
      .where(eq(paymentRefunds.id, parsedId.data))
      .limit(1);

    if (existingRefund) {
      if (existingRefund.itemType === "booking") {
        const reconciled = await reconcileBookingRefunds({
          bookingId: existingRefund.itemId,
          actorUserId: session.user.id,
          includeFreshPending: true,
        });
        const entry = reconciled.results[0];
        if (!entry) {
          return NextResponse.json({ error: "REFUND_NOT_RETRYABLE" }, { status: 409 });
        }
        if (entry.status === "failed") {
          return NextResponse.json({ error: entry.error ?? "REFUND_RETRY_FAILED" }, { status: 502 });
        }
        return NextResponse.json(
          {
            ok: entry.status === "succeeded",
            pendingVerification: entry.status === "pending",
            refund: entry,
          },
          { status: entry.status === "pending" ? 202 : 200 },
        );
      }

      const result = await retryPendingRefund({
        refundId: parsedId.data,
        actorUserId: session.user.id,
      });
      return NextResponse.json(
        { ok: !result.pendingVerification, pendingVerification: result.pendingVerification, refund: result },
        { status: result.pendingVerification ? 202 : 200 },
      );
    }

    // Also allow retrying a REFUND_PENDING booking that had no payment_refunds row yet.
    const [bookingRow] = await db
      .select({ id: avsBookingRequests.id, paymentStatus: avsBookingRequests.paymentStatus })
      .from(avsBookingRequests)
      .where(eq(avsBookingRequests.id, parsedId.data))
      .limit(1);

    if (!bookingRow) {
      return NextResponse.json({ error: "REFUND_NOT_FOUND" }, { status: 404 });
    }
    if (bookingRow.paymentStatus !== "REFUND_PENDING") {
      return NextResponse.json({ error: "REFUND_NOT_RETRYABLE" }, { status: 409 });
    }

    const reconciled = await reconcileBookingRefunds({
      bookingId: bookingRow.id,
      actorUserId: session.user.id,
      includeFreshPending: true,
    });
    const entry = reconciled.results[0];
    if (!entry) {
      return NextResponse.json({ error: "PAYMENT_NOT_FOUND" }, { status: 404 });
    }
    if (entry.status === "failed") {
      return NextResponse.json({ error: entry.error ?? "REFUND_RETRY_FAILED" }, { status: 502 });
    }
    return NextResponse.json(
      {
        ok: entry.status === "succeeded",
        pendingVerification: entry.status === "pending",
        refund: entry,
      },
      { status: entry.status === "pending" ? 202 : 200 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "REFUND_RETRY_FAILED";
    if (message === "REFUND_NOT_FOUND" || message === "PAYMENT_NOT_FOUND" || message === "ORDER_NOT_FOUND") {
      return NextResponse.json({ error: message }, { status: 404 });
    }
    if (message === "INVALID_REFUND_AMOUNT") {
      return NextResponse.json({ error: message }, { status: 400 });
    }
    if (
      message === "REFUND_NOT_RETRYABLE" ||
      message === "NOT_REFUNDABLE" ||
      message === "HISTORIC_PROVIDER_UNSUPPORTED"
    ) {
      return NextResponse.json({ error: message }, { status: 409 });
    }
    if (message === "PAYMENT_PROVIDER_NOT_CONFIGURED") {
      return NextResponse.json({ error: message }, { status: 503 });
    }
    return NextResponse.json({ error: "REFUND_RETRY_FAILED" }, { status: 502 });
  }
}
