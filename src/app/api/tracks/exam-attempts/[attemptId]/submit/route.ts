import { NextResponse } from "next/server";
import { z } from "zod";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { getSession } from "@/server/auth/session";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { readLimitedJson } from "@/server/security/request-body";
import { submitTrackExamAttempt } from "@/server/tracks/service";

const noStore = { "Cache-Control": "private, no-store" } as const;

const schema = z
  .object({
    answers: z
      .array(
        z
          .object({
            questionId: z.string().uuid(),
            optionIds: z.array(z.string().uuid()).min(1).max(20),
          })
          .strict(),
      )
      .max(200)
      .optional()
      .default([]),
    cheatingDetected: z.boolean().optional(),
    cheatingReason: z.string().max(100).optional(),
  })
  .strict()
  .refine(
    (data) => data.cheatingDetected || (data.answers && data.answers.length > 0),
    { message: "Either answers or cheatingDetected must be supplied" },
  );

export async function POST(
  request: Request,
  { params }: { params: Promise<{ attemptId: string }> },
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

  const rate = await consumeRateLimit(`track-exam-submit:${session.user.id}`, 30, 60, {
    fallbackLimit: 12,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { ...noStore, "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const attemptId = z.string().uuid().safeParse((await params).attemptId);
  const parsed = schema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!attemptId.success || !parsed.success) {
    return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400, headers: noStore });
  }

  const result = await submitTrackExamAttempt(
    session.user.id,
    attemptId.data,
    parsed.data.answers,
    {
      cheatingDetected: parsed.data.cheatingDetected,
      reason: parsed.data.cheatingReason,
    },
  );

  const status =
    result.kind === "ok"
      ? 200
      : result.kind === "expired"
        ? 409
        : result.kind === "forbidden"
          ? 403
          : 400;

  return NextResponse.json(
    result.kind === "ok"
      ? {
          attempt: result.attempt,
          idempotent: result.idempotent,
          trackCompleted: result.trackCompleted,
        }
      : { error: result.kind.toUpperCase() },
    { status, headers: noStore },
  );
}
