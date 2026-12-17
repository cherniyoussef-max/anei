import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { getSession } from "@/server/auth/session";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { changePractitionerBooking } from "@/server/services/practitioner-bookings";
import { cancelBooking, markBookingNoShow } from "@/server/practitioners/booking-cancellation";
import { consumeRateLimit, requestFingerprint } from "@/server/security/rate-limit";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";

const updateSchema = z.object({
  status: z.enum(["CONFIRMED", "DECLINED", "COMPLETED", "CANCELLED", "NO_SHOW"]),
  notes: z.string().trim().max(1000).optional(),
  reason: z.string().trim().max(500).optional(),
});

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ ok: false, error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  const rate = await consumeRateLimit(`avs-booking-update:${requestFingerprint(request)}`, 30, 3600);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  const { id } = await params;
  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
  }

  const body = await readLimitedJson(request).catch(() => null);
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "INVALID_INPUT", issues: parsed.error.flatten() }, { status: 400 });
  }

  if (await isImpersonationActive(await headers())) {
    return NextResponse.json({ ok: false, error: "MUTATION_BLOCKED_IN_IMPERSONATION" }, { status: 403 });
  }

  if (parsed.data.status === "CANCELLED") {
    const reason = (parsed.data.reason ?? parsed.data.notes ?? "").trim();
    if (!reason || reason.length > 500) {
      return NextResponse.json({ ok: false, error: "REASON_REQUIRED" }, { status: 400 });
    }
    const cancelRes = await cancelBooking({
      bookingId: id,
      actorId: session.user.id,
      actorRole: "PRACTITIONER",
      reason,
    });
    if (cancelRes.kind === "missing") return NextResponse.json({ ok: false, error: "BOOKING_NOT_FOUND" }, { status: 404 });
    if (cancelRes.kind === "forbidden") return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403 });
    if (cancelRes.kind === "reason_required") return NextResponse.json({ ok: false, error: "REASON_REQUIRED" }, { status: 400 });
    if (cancelRes.kind === "invalid_state") return NextResponse.json({ ok: false, error: cancelRes.code }, { status: 409 });
    if (cancelRes.kind === "already_cancelled") {
      return NextResponse.json({ ok: true, alreadyCancelled: true, booking: { id, status: "CANCELLED" } });
    }
    return NextResponse.json({ ok: true, booking: cancelRes });
  }

  if (parsed.data.status === "NO_SHOW") {
    const notes = (parsed.data.reason ?? parsed.data.notes)?.trim() || null;
    const noShowRes = await markBookingNoShow({
      bookingId: id,
      actorId: session.user.id,
      actorRole: "PRACTITIONER",
      notes,
    });
    if (noShowRes.kind === "missing") return NextResponse.json({ ok: false, error: "BOOKING_NOT_FOUND" }, { status: 404 });
    if (noShowRes.kind === "forbidden") return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403 });
    if (noShowRes.kind === "invalid_state") return NextResponse.json({ ok: false, error: noShowRes.code }, { status: 409 });
    if (noShowRes.kind === "already_marked") {
      return NextResponse.json({ ok: true, alreadyMarked: true, booking: { id, status: "COMPLETED" } });
    }
    return NextResponse.json({ ok: true, booking: noShowRes });
  }

  const result = await changePractitionerBooking({
    id, actorId: session.user.id, status: parsed.data.status, notes: parsed.data.notes,
  });
  if (result.kind === "missing") return NextResponse.json({ ok: false, error: "BOOKING_NOT_FOUND" }, { status: 404 });
  if (result.kind === "forbidden") return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403 });
  if (result.kind !== "ok") return NextResponse.json({ ok: false, error: result.kind.toUpperCase() }, { status: 409 });
  return NextResponse.json({ ok: true, booking: { id, status: result.status } });
}
