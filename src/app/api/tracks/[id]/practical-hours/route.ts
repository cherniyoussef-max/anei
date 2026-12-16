import { NextResponse } from "next/server";
import { z } from "zod";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { getSession } from "@/server/auth/session";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { readLimitedJson } from "@/server/security/request-body";
import { submitPracticalHours } from "@/server/tracks/service";

const noStore = { "Cache-Control": "private, no-store" } as const;

const schema = z
  .object({
    workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    hours: z.number().positive().max(12),
    place: z.string().trim().min(2).max(200),
    supervisorName: z.string().trim().min(2).max(160),
    supervisorEmail: z.string().trim().email().max(254).nullable().optional(),
    establishmentId: z.string().uuid().nullable().optional(),
    description: z.string().trim().max(1000).optional().default(""),
    locale: z.enum(["fr", "ar", "en"]).optional().default("fr"),
  })
  .strict()
  .refine(
    (data) => Boolean(data.supervisorEmail?.trim()) || Boolean(data.establishmentId),
    { message: "Supervisor email or establishment is required" },
  );

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403, headers: noStore });
  }
  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;

  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore });
  }

  const rate = await consumeRateLimit(`practical-hours-submit:${session.user.id}`, 20, 300, {
    fallbackLimit: 10,
  });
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

  const originHeader = request.headers.get("origin");
  const originUrl = originHeader && /^https?:\/\//i.test(originHeader) ? originHeader : undefined;

  const result = await submitPracticalHours(session.user.id, id.data, {
    ...parsed.data,
    originUrl,
  });

  if (result.kind !== "ok") {
    const statusMap = {
      invalid_date: 400,
      future_date: 400,
      invalid_hours: 400,
      invalid_establishment: 400,
      supervisor_email_required: 400,
      supervisor_is_self: 400,
      not_enrolled: 403,
      daily_limit_exceeded: 409,
    } as const;
    return NextResponse.json(
      {
        error: result.kind.toUpperCase(),
        ...(result.kind === "daily_limit_exceeded" ? { existingHours: result.existingHours } : {}),
      },
      { status: statusMap[result.kind], headers: noStore },
    );
  }

  return NextResponse.json({ ok: true, entry: result.entry }, { status: 201, headers: noStore });
}
