import { NextResponse } from "next/server";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { adminRejectPracticalHoursLog } from "@/server/tracks/service";

const noStore = { "Cache-Control": "private, no-store" } as const;

const rejectSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; logId: string }> },
) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403, headers: noStore });
  }
  const session = await getAdminSessionFor("tracks.manage");
  if (!session) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore });
  }

  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { ...noStore, "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const resolvedParams = await params;
  const trackIdParsed = z.string().uuid().safeParse(resolvedParams.id);
  const logIdParsed = z.string().uuid().safeParse(resolvedParams.logId);
  if (!trackIdParsed.success || !logIdParsed.success) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400, headers: noStore });
  }

  const parsed = rejectSchema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "REASON_REQUIRED", issues: parsed.error.flatten() },
      { status: 400, headers: noStore },
    );
  }

  const result = await adminRejectPracticalHoursLog(
    session.user.id,
    trackIdParsed.data,
    logIdParsed.data,
    parsed.data.reason,
  );

  if (result.kind !== "ok") {
    const statusMap = {
      reason_required: 400,
      not_found: 404,
      already_rejected: 409,
    } as const;
    return NextResponse.json(
      { error: result.kind.toUpperCase() },
      { status: statusMap[result.kind], headers: noStore },
    );
  }

  return NextResponse.json({ ok: true, ...result }, { headers: noStore });
}
