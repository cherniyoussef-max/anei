import { headers } from "next/headers";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db";
import { avsBookingRequests } from "@/server/db/schema";
import { getAdminSessionFor, getSuperAdminSession, adminMutationRateLimit } from "@/server/auth/admin";
import { isTrustedMutation } from "@/server/security/origin";
import { changePractitionerBooking } from "@/server/services/practitioner-bookings";
import { readLimitedJson } from "@/server/security/request-body";

const updateSchema = z.object({
  status: z.enum(["CONFIRMED", "DECLINED", "COMPLETED"]).optional(),
  action: z.enum(["release_escrow", "refund", "update_status"]).optional(),
  notes: z.string().max(1000).optional(),
});

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  const session = await getAdminSessionFor("relationships.manage");
  if (!session || await isImpersonationActive(await headers())) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429 });
  }

  const { id } = await params;
  const body = await readLimitedJson(request).catch(() => null);
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400 });
  }

  if (parsed.data.action === "release_escrow" || parsed.data.action === "refund") {
    return NextResponse.json({ ok: false, error: "PAYMENT_PROVIDER_REQUIRED" }, { status: 409 });
  }
  if (!parsed.data.status) return NextResponse.json({ ok: false, error: "INVALID_INPUT" }, { status: 400 });
  const result = await changePractitionerBooking({
    id, actorId: session.user.id, administrative: true, status: parsed.data.status, notes: parsed.data.notes,
  });
  if (result.kind === "missing") return NextResponse.json({ ok: false, error: "NOT_FOUND" }, { status: 404 });
  if (result.kind !== "ok") return NextResponse.json({ ok: false, error: result.kind.toUpperCase() }, { status: 409 });
  return NextResponse.json({ ok: true, booking: { id, status: result.status } });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  const session = await getSuperAdminSession();
  if (!session || await isImpersonationActive(await headers())) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429 });
  }

  const { id } = await params;
  await db.delete(avsBookingRequests).where(eq(avsBookingRequests.id, id));

  return NextResponse.json({ ok: true });
}
