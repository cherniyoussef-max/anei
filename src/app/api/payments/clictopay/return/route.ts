import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/server/db";
import { orders, payments } from "@/server/db/schema";
import { env } from "@/server/env";
import { logger } from "@/server/security/logger";
import { consumeRateLimit, requestFingerprint } from "@/server/security/rate-limit";
import { verifyAndApplyPayment } from "@/server/services/checkout";

const uuidSchema = z.string().uuid();
const externalIdSchema = z.string().trim().min(1).max(128);
const localeSchema = z.enum(["fr", "ar", "en"]).catch("fr");

function redirectTo(path: string) {
  return NextResponse.redirect(new URL(path, env.APP_URL), 303);
}

/**
 * Browser return endpoint from ClicToPay (GET).
 * Never trusts query parameters as proof of payment: looks up the local order/payment
 * first, verifies the external reference matches if both are supplied, and executes
 * server-to-server `getOrderStatusExtended.do` inside `verifyAndApplyPayment()`.
 */
export async function GET(request: Request) {
  const ipRate = await consumeRateLimit(`clictopay-return-ip:${requestFingerprint(request)}`, 30, 60);
  if (!ipRate.allowed) {
    logger.warn("payment.clictopay_return_rate_limited", { scope: "ip" });
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(ipRate.retryAfterSeconds) } },
    );
  }

  const url = new URL(request.url);
  const locale = localeSchema.parse(url.searchParams.get("locale"));
  const rawOrder = url.searchParams.get("order")?.trim() ?? "";
  const rawExternalOrderId = url.searchParams.get("orderId")?.trim() ?? "";

  const parsedOrder = rawOrder ? uuidSchema.safeParse(rawOrder) : null;
  const parsedExternalId = rawExternalOrderId ? externalIdSchema.safeParse(rawExternalOrderId) : null;

  if ((parsedOrder && !parsedOrder.success) || (parsedExternalId && !parsedExternalId.success)) {
    logger.warn("payment.clictopay_return_invalid_params");
    return redirectTo(`/${locale}/paiement/echec?reason=invalid`);
  }
  if (!parsedOrder?.success && !parsedExternalId?.success) {
    logger.warn("payment.clictopay_return_missing_params");
    return redirectTo(`/${locale}/paiement/echec?reason=missing`);
  }

  const [row] = parsedOrder?.success
    ? await db
        .select({ order: orders, payment: payments })
        .from(orders)
        .innerJoin(payments, eq(payments.orderId, orders.id))
        .where(and(eq(orders.id, parsedOrder.data), eq(payments.provider, "clictopay")))
        .limit(1)
    : await db
        .select({ order: orders, payment: payments })
        .from(payments)
        .innerJoin(orders, eq(orders.id, payments.orderId))
        .where(and(eq(payments.provider, "clictopay"), eq(payments.externalPaymentId, parsedExternalId!.data)))
        .limit(1);

  if (!row || !row.payment.externalPaymentId) {
    logger.warn("payment.clictopay_return_not_found");
    return redirectTo(`/${locale}/paiement/echec?reason=not_found`);
  }

  if (parsedExternalId?.success && row.payment.externalPaymentId !== parsedExternalId.data) {
    logger.warn("payment.clictopay_return_reference_mismatch", { orderId: row.order.id });
    return redirectTo(`/${locale}/paiement/echec?reason=mismatch`);
  }

  const paymentKey = crypto.createHash("sha256").update(row.payment.id).digest("hex").slice(0, 32);
  const paymentRate = await consumeRateLimit(`clictopay-return-payment:${paymentKey}`, 10, 60);
  if (!paymentRate.allowed) {
    logger.warn("payment.clictopay_return_rate_limited", { scope: "payment", paymentKey });
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(paymentRate.retryAfterSeconds) } },
    );
  }

  if (row.order.status === "paid") {
    return redirectTo(`/${locale}/paiement/succes?order=${encodeURIComponent(row.order.id)}`);
  }

  try {
    const verification = await verifyAndApplyPayment(row.payment.id);
    if (verification.status === "failed" || verification.status === "expired") {
      return redirectTo(`/${locale}/paiement/echec?order=${encodeURIComponent(row.order.id)}`);
    }
    const [refreshed] = await db
      .select({ status: orders.status })
      .from(orders)
      .where(eq(orders.id, row.order.id))
      .limit(1);
    if (refreshed?.status === "failed" || refreshed?.status === "expired" || refreshed?.status === "cancelled") {
      return redirectTo(`/${locale}/paiement/echec?order=${encodeURIComponent(row.order.id)}`);
    }
    return redirectTo(`/${locale}/paiement/succes?order=${encodeURIComponent(row.order.id)}`);
  } catch (error) {
    logger.error("payment.clictopay_return_verification_failed", {
      paymentKey,
      error: error instanceof Error ? error.message : "unknown",
    });
    return redirectTo(`/${locale}/paiement/echec?order=${encodeURIComponent(row.order.id)}&reason=unavailable`);
  }
}
