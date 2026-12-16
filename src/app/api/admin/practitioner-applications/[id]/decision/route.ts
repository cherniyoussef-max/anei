import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import {
  approveApplication,
  rejectApplication,
} from "@/server/practitioner-applications/service";

const noStore = { "Cache-Control": "private, no-store" } as const;
const idSchema = z.string().uuid();

const schema = z.discriminatedUnion("decision", [
  z
    .object({
      decision: z.literal("APPROVE"),
      level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
      reason: z.string().trim().max(500).nullable().optional(),
      cityFr: z.string().trim().max(120).nullable().optional(),
      cityAr: z.string().trim().max(120).nullable().optional(),
      governorateFr: z.string().trim().max(100).nullable().optional(),
      governorateAr: z.string().trim().max(100).nullable().optional(),
      specialtyFr: z.string().trim().max(180).nullable().optional(),
      specialtyAr: z.string().trim().max(180).nullable().optional(),
    })
    .strict(),
  z
    .object({
      decision: z.literal("REJECT"),
      reason: z.string().trim().min(3).max(500),
    })
    .strict(),
]);

export async function POST(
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

  const result =
    parsed.data.decision === "APPROVE"
      ? await approveApplication({
          applicationId: idParsed.data,
          adminUserId: session.user.id,
          level: parsed.data.level,
          reason: parsed.data.reason,
          cityFr: parsed.data.cityFr,
          cityAr: parsed.data.cityAr,
          governorateFr: parsed.data.governorateFr,
          governorateAr: parsed.data.governorateAr,
          specialtyFr: parsed.data.specialtyFr,
          specialtyAr: parsed.data.specialtyAr,
        })
      : await rejectApplication({
          applicationId: idParsed.data,
          adminUserId: session.user.id,
          reason: parsed.data.reason,
        });

  if (!result.ok) {
    const status =
      result.error === "OWN_APPLICATION"
        ? 403
        : result.error === "NOT_FOUND" || result.error === "USER_NOT_FOUND"
          ? 404
          : result.error === "REJECTION_REASON_REQUIRED"
            ? 400
            : 422;
    return NextResponse.json({ ok: false, error: result.error }, { status, headers: noStore });
  }

  return NextResponse.json(result, { status: 200, headers: noStore });
}
