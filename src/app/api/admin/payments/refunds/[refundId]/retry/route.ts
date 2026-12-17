import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isImpersonationActive } from "@/server/auth/impersonation";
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
    const result = await retryPendingRefund({
      refundId: parsedId.data,
      actorUserId: session.user.id,
    });
    return NextResponse.json(
      { ok: !result.pendingVerification, pendingVerification: result.pendingVerification, refund: result },
      { status: result.pendingVerification ? 202 : 200 },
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
