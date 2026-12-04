import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { getSession } from "@/server/auth/session";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { changePractitionerBooking } from "@/server/services/practitioner-bookings";
import { consumeRateLimit, requestFingerprint } from "@/server/security/rate-limit";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";

const updateSchema = z.object({
  status: z.enum(["CONFIRMED", "DECLINED", "COMPLETED"]),
  notes: z.string().trim().max(1000).optional(),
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
  const result = await changePractitionerBooking({
    id, actorId: session.user.id, status: parsed.data.status, notes: parsed.data.notes,
  });
  if (result.kind === "missing") return NextResponse.json({ ok: false, error: "BOOKING_NOT_FOUND" }, { status: 404 });
  if (result.kind === "forbidden") return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403 });
  if (result.kind !== "ok") return NextResponse.json({ ok: false, error: result.kind.toUpperCase() }, { status: 409 });
  return NextResponse.json({ ok: true, booking: { id, status: result.status } });
}
