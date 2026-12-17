import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { getSession } from "@/server/auth/session";
import { cancelBooking } from "@/server/practitioners/booking-cancellation";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { readLimitedJson } from "@/server/security/request-body";

const cancelSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ ok: false, error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;

  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
  }

  if (await isImpersonationActive(await headers())) {
    return NextResponse.json({ ok: false, error: "MUTATION_BLOCKED_IN_IMPERSONATION" }, { status: 403 });
  }

  const rate = await consumeRateLimit(`family-booking-cancel:${session.user.id}`, 20, 60, { fallbackLimit: 10 });
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const bookingId = z.string().trim().min(1).max(64).safeParse((await params).id);
  if (!bookingId.success) {
    return NextResponse.json({ ok: false, error: "INVALID_INPUT" }, { status: 400 });
  }

  const rawBody = await readLimitedJson(request).catch(() => ({}));
  const parsedBody = cancelSchema.safeParse(rawBody ?? {});
  if (!parsedBody.success) {
    return NextResponse.json({ ok: false, error: "INVALID_INPUT" }, { status: 400 });
  }

  const result = await cancelBooking({
    bookingId: bookingId.data,
    actorId: session.user.id,
    actorRole: "FAMILY",
    reason: parsedBody.data.reason ?? null,
  });

  if (result.kind === "missing") {
    return NextResponse.json({ ok: false, error: "BOOKING_NOT_FOUND" }, { status: 404 });
  }
  if (result.kind === "forbidden") {
    return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403 });
  }
  if (result.kind === "invalid_state") {
    return NextResponse.json({ ok: false, error: result.code }, { status: 409 });
  }
  if (result.kind === "already_cancelled") {
    return NextResponse.json({
      ok: true,
      alreadyCancelled: true,
      booking: { id: result.bookingId, status: "CANCELLED", cancellationReason: result.cancellationReason },
    });
  }

  return NextResponse.json({ ok: true, cancellation: result });
}
