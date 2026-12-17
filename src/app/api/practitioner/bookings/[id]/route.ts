import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { getSession } from "@/server/auth/session";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { changePractitionerBooking } from "@/server/services/practitioner-bookings";
import { cancelBooking, markBookingNoShow } from "@/server/practitioners/booking-cancellation";

const actionSchema = z.object({
  action: z.enum(["CONFIRM", "DECLINE", "COMPLETE", "CANCEL", "NO_SHOW"]),
  practitionerNotes: z.string().trim().max(2000).optional(),
  reason: z.string().trim().max(500).optional(),
}).strict();

const statusByAction = { CONFIRM: "CONFIRMED", DECLINE: "DECLINED", COMPLETE: "COMPLETED" } as const;

async function handleAction(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedMutation(request)) return NextResponse.json({ ok: false, error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const session = await getSession();
  if (!session) return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
  if (await isImpersonationActive(await headers())) {
    return NextResponse.json({ ok: false, error: "MUTATION_BLOCKED_IN_IMPERSONATION" }, { status: 403 });
  }
  const rate = await consumeRateLimit(`practitioner-booking-action:${session.user.id}`, 30, 60, { fallbackLimit: 15 });
  if (!rate.allowed) {
    return NextResponse.json({ ok: false, error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
  }
  const data = actionSchema.safeParse(await readLimitedJson(request).catch(() => null));
  const id = z.string().min(1).max(64).safeParse((await params).id);
  if (!data.success || !id.success) return NextResponse.json({ ok: false, error: "INVALID_INPUT" }, { status: 400 });

  if (data.data.action === "CANCEL") {
    const reason = (data.data.reason ?? data.data.practitionerNotes ?? "").trim();
    if (!reason || reason.length > 500) {
      return NextResponse.json({ ok: false, error: "REASON_REQUIRED" }, { status: 400 });
    }
    const cancelRes = await cancelBooking({
      bookingId: id.data,
      actorId: session.user.id,
      actorRole: "PRACTITIONER",
      reason,
    });
    if (cancelRes.kind === "missing") return NextResponse.json({ ok: false, error: "BOOKING_NOT_FOUND" }, { status: 404 });
    if (cancelRes.kind === "forbidden") return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403 });
    if (cancelRes.kind === "reason_required") return NextResponse.json({ ok: false, error: "REASON_REQUIRED" }, { status: 400 });
    if (cancelRes.kind === "invalid_state") return NextResponse.json({ ok: false, error: cancelRes.code }, { status: 409 });
    if (cancelRes.kind === "already_cancelled") {
      return NextResponse.json({ ok: true, alreadyCancelled: true, booking: { id: id.data, status: "CANCELLED" } });
    }
    return NextResponse.json({ ok: true, booking: cancelRes });
  }

  if (data.data.action === "NO_SHOW") {
    const notes = (data.data.reason ?? data.data.practitionerNotes)?.trim() || null;
    const noShowRes = await markBookingNoShow({
      bookingId: id.data,
      actorId: session.user.id,
      actorRole: "PRACTITIONER",
      notes,
    });
    if (noShowRes.kind === "missing") return NextResponse.json({ ok: false, error: "BOOKING_NOT_FOUND" }, { status: 404 });
    if (noShowRes.kind === "forbidden") return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403 });
    if (noShowRes.kind === "invalid_state") return NextResponse.json({ ok: false, error: noShowRes.code }, { status: 409 });
    if (noShowRes.kind === "already_marked") {
      return NextResponse.json({ ok: true, alreadyMarked: true, booking: { id: id.data, status: "COMPLETED" } });
    }
    return NextResponse.json({ ok: true, booking: noShowRes });
  }

  const result = await changePractitionerBooking({
    id: id.data,
    actorId: session.user.id,
    status: statusByAction[data.data.action],
    notes: data.data.practitionerNotes,
  });
  if (result.kind === "missing") return NextResponse.json({ ok: false, error: "BOOKING_NOT_FOUND" }, { status: 404 });
  if (result.kind === "forbidden") return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403 });
  if (result.kind !== "ok") return NextResponse.json({ ok: false, error: result.kind.toUpperCase() }, { status: 409 });
  return NextResponse.json({ ok: true, booking: { id: id.data, status: result.status } });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleAction(request, context);
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleAction(request, context);
}
