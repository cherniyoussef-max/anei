import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/server/db";
import { establishmentServiceRequests, serviceRequestMessages } from "@/server/db/schema";
import { getSession } from "@/server/auth/session";
import { hasActivePersona } from "@/server/queries/personas";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { consumeRateLimit } from "@/server/security/rate-limit";

const actionSchema = z.object({
  requestId: z.string().min(1),
  action: z.enum(["acc", "rdv", "done"]),
  rdv: z
    .object({
      d: z.string().min(1),
      h: z.string().min(1),
      mo: z.string().min(1),
    })
    .optional(),
});

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ ok: false, error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
  }
  if (!(await hasActivePersona(session.user.id, "SPECIALIST"))) {
    return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403 });
  }

  if (await isImpersonationActive(await headers())) {
    return NextResponse.json({ ok: false, error: "MUTATION_BLOCKED_IN_IMPERSONATION" }, { status: 403 });
  }

  const rate = await consumeRateLimit(`spec-action:${session.user.id}`, 30, 60, { fallbackLimit: 15 });
  if (!rate.allowed) {
    return NextResponse.json({ ok: false, error: "RATE_LIMITED" }, { status: 429 });
  }

  const rawBody = await readLimitedJson(request).catch(() => null);
  const parsed = actionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "INVALID_INPUT", issues: parsed.error.flatten() }, { status: 400 });
  }

  const { requestId, action, rdv } = parsed.data;

  if (action === "rdv" && !rdv) return NextResponse.json({ ok: false, error: "MISSING_RDV_DETAILS" }, { status: 400 });
  const expectedStage = { acc: 1, rdv: 2, done: 3 }[action];
  const specialistName = session.user.name || "Spécialiste référent";
  const result = await db.transaction(async (tx) => {
    const [updated] = await tx.update(establishmentServiceRequests)
      .set({
        stage: expectedStage + 1,
        assignedSpecialistUserId: session.user.id,
        scheduledRdvJson: action === "rdv" ? rdv : undefined,
        updatedAt: new Date(),
      })
      .where(and(
        eq(establishmentServiceRequests.id, requestId),
        eq(establishmentServiceRequests.stage, expectedStage),
        action === "acc"
          ? isNull(establishmentServiceRequests.assignedSpecialistUserId)
          : eq(establishmentServiceRequests.assignedSpecialistUserId, session.user.id),
      ))
      .returning({ id: establishmentServiceRequests.id });
    if (!updated) return false;
    await tx.insert(serviceRequestMessages).values({
      requestId: updated.id,
      senderRole: "Spécialiste",
      senderName: specialistName,
      body: action === "acc" ? "Demande prise en charge." : action === "rdv" ? "Un rendez-vous a été proposé." : "Demande clôturée.",
    });
    return true;
  });
  return result
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ ok: false, error: "REQUEST_UNAVAILABLE" }, { status: 409 });
}
