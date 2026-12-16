import { NextResponse } from "next/server";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { deleteTrackExam, upsertTrackExam } from "@/server/tracks/service";

const noStore = { "Cache-Control": "private, no-store" } as const;

const schema = z
  .object({
    assessmentId: z.string().uuid(),
    minScore: z.number().int().min(0).max(100),
    maxAttempts: z.number().int().min(1).max(20),
    cooldownHours: z.number().int().min(0).max(720),
  })
  .strict();

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403, headers: noStore });
  }
  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;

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

  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400, headers: noStore });
  }

  const parsed = schema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400, headers: noStore },
    );
  }

  const result = await upsertTrackExam(session.user.id, id.data, parsed.data);
  if (result.kind !== "ok") {
    const statusMap = {
      not_found: 404,
      assessment_not_found: 404,
      assessment_not_published: 409,
      assessment_empty: 409,
    } as const;
    return NextResponse.json(
      { error: result.kind.toUpperCase() },
      { status: statusMap[result.kind], headers: noStore },
    );
  }

  return NextResponse.json({ ok: true, exam: result.exam }, { headers: noStore });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403, headers: noStore });
  }
  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;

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

  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400, headers: noStore });
  }

  const result = await deleteTrackExam(session.user.id, id.data);
  if (result.kind !== "ok") {
    return NextResponse.json(
      { error: result.kind.toUpperCase() },
      { status: result.kind === "not_found" ? 404 : 409, headers: noStore },
    );
  }

  return NextResponse.json({ ok: true }, { headers: noStore });
}
