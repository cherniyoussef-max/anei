import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { getSession } from "@/server/auth/session";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { changePractitionerBooking } from "@/server/services/practitioner-bookings";

const actionSchema = z.object({
  action: z.enum(["CONFIRM", "DECLINE", "COMPLETE"]),
  practitionerNotes: z.string().trim().max(2000).optional(),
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
