import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { INTERVIEW_STEP_STATUSES } from "@/server/practitioner-applications/constants";
import { scheduleOrRecordInterview } from "@/server/practitioner-applications/service";

const noStore = { "Cache-Control": "private, no-store" } as const;
const idSchema = z.string().uuid();
const schema = z
  .object({
    interviewStatus: z.enum(INTERVIEW_STEP_STATUSES),
    scheduledAt: z.string().trim().max(80).nullable().optional(),
    videoUrl: z.string().trim().max(500).nullable().optional(),
    score: z.number().int().min(0).max(100).nullable().optional(),
    notes: z.string().trim().max(3000).nullable().optional(),
  })
  .strict();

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

  let scheduledAt: Date | null | undefined = undefined;
  if (parsed.data.scheduledAt !== undefined) {
    if (parsed.data.scheduledAt === null || parsed.data.scheduledAt === "") {
      scheduledAt = null;
    } else {
      const d = new Date(parsed.data.scheduledAt);
      if (!Number.isFinite(d.getTime())) {
        return NextResponse.json({ ok: false, error: "INVALID_DATE" }, { status: 400, headers: noStore });
      }
      scheduledAt = d;
    }
  }

  const result = await scheduleOrRecordInterview({
    applicationId: idParsed.data,
    adminUserId: session.user.id,
    interviewStatus: parsed.data.interviewStatus,
    scheduledAt,
    videoUrl: parsed.data.videoUrl,
    score: parsed.data.score,
    notes: parsed.data.notes,
  });

  if (!result.ok) {
    const status =
      result.error === "OWN_APPLICATION" ? 403 : result.error === "NOT_FOUND" ? 404 : 422;
    return NextResponse.json({ ok: false, error: result.error }, { status, headers: noStore });
  }

  return NextResponse.json(result, { status: 200, headers: noStore });
}
