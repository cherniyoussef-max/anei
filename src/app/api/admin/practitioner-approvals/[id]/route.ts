import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import {
  renewPractitionerApproval,
  suspendPractitionerApproval,
  updatePractitionerLevelAdmin,
} from "@/server/practitioner-applications/service";

const noStore = { "Cache-Control": "private, no-store" } as const;
const idSchema = z.string().uuid();

const schema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("SET_LEVEL"),
      level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
      reason: z.string().trim().min(3).max(500),
    })
    .strict(),
  z
    .object({
      action: z.literal("SUSPEND"),
      reason: z.string().trim().min(3).max(500),
    })
    .strict(),
  z
    .object({
      action: z.literal("RENEW"),
      b3ExpiresAt: z.string().trim().max(80).nullable().optional(),
    })
    .strict(),
]);

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ ok: false, error: "UNTRUSTED_ORIGIN" }, { status: 403, headers: noStore });
  }

  const session = await getAdminSessionFor("verification.manage");
  if (!session) {
    return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403, headers: noStore });
  }
  if (await isImpersonationActive(await headers())) {
    return NextResponse.json(
      { ok: false, error: "MUTATION_BLOCKED_IN_IMPERSONATION" },
      { status: 403, headers: noStore },
    );
  }

  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED" },
      { status: 429, headers: { ...noStore, "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const { id: rawId } = await params;
  const idParsed = idSchema.safeParse(rawId);
  if (!idParsed.success) {
    return NextResponse.json({ ok: false, error: "INVALID_ID" }, { status: 400, headers: noStore });
  }

  const rawBody = await readLimitedJson(request).catch(() => null);
  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400, headers: noStore },
    );
  }

  if (parsed.data.action === "SET_LEVEL") {
    const result = await updatePractitionerLevelAdmin({
      approvalId: idParsed.data,
      adminUserId: session.user.id,
      level: parsed.data.level,
      reason: parsed.data.reason,
    });
    if (!result.ok) {
      const status =
        result.error === "OWN_APPLICATION" ? 403 : result.error === "NOT_FOUND" ? 404 : 400;
      return NextResponse.json({ ok: false, error: result.error }, { status, headers: noStore });
    }
    return NextResponse.json(result, { status: 200, headers: noStore });
  }

  if (parsed.data.action === "SUSPEND") {
    const result = await suspendPractitionerApproval({
      approvalId: idParsed.data,
      adminUserId: session.user.id,
      reason: parsed.data.reason,
    });
    if (!result.ok) {
      const status =
        result.error === "OWN_APPLICATION" ? 403 : result.error === "NOT_FOUND" ? 404 : 400;
      return NextResponse.json({ ok: false, error: result.error }, { status, headers: noStore });
    }
    return NextResponse.json(result, { status: 200, headers: noStore });
  }

  let b3ExpiresAt: Date | null | undefined = undefined;
  if (parsed.data.b3ExpiresAt) {
    const d = new Date(parsed.data.b3ExpiresAt);
    if (!Number.isFinite(d.getTime())) {
      return NextResponse.json({ ok: false, error: "INVALID_DATE" }, { status: 400, headers: noStore });
    }
    b3ExpiresAt = d;
  }

  const result = await renewPractitionerApproval({
    approvalId: idParsed.data,
    adminUserId: session.user.id,
    b3ExpiresAt,
  });
  if (!result.ok) {
    const status = result.error === "OWN_APPLICATION" ? 403 : 404;
    return NextResponse.json({ ok: false, error: result.error }, { status, headers: noStore });
  }
  return NextResponse.json(result, { status: 200, headers: noStore });
}
