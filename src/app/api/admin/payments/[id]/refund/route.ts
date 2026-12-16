import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { refundPayment } from "@/server/services/checkout";

const idSchema = z.string().uuid();
const refundSchema = z.object({
  amountMillimes: z.number().int().positive().max(100_000_000).optional(),
  reason: z.string().trim().min(3).max(500),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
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

  const parsedId = idSchema.safeParse((await params).id);
  if (!parsedId.success) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  }

  const parsedBody = refundSchema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsedBody.success) {
    return NextResponse.json({ error: "INVALID_INPUT", issues: parsedBody.error.flatten() }, { status: 400 });
  }

  try {
    const result = await refundPayment({
      paymentId: parsedId.data,
      actorUserId: session.user.id,
      amountMillimes: parsedBody.data.amountMillimes,
      reason: parsedBody.data.reason,
    });
    return NextResponse.json(
      { ok: !result.pendingVerification, pendingVerification: result.pendingVerification, refund: result },
      { status: result.pendingVerification ? 202 : 200 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "REFUND_FAILED";
    if (message === "PAYMENT_NOT_FOUND") return NextResponse.json({ error: message }, { status: 404 });
    if (message === "INVALID_REFUND_AMOUNT") return NextResponse.json({ error: message }, { status: 400 });
    if (message === "NOT_REFUNDABLE" || message === "HISTORIC_PROVIDER_UNSUPPORTED") {
      return NextResponse.json({ error: message }, { status: 409 });
    }
    if (message === "PAYMENT_PROVIDER_NOT_CONFIGURED") {
      return NextResponse.json({ error: message }, { status: 503 });
    }
    return NextResponse.json({ error: "REFUND_FAILED" }, { status: 502 });
  }
}
