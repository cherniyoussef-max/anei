import { NextResponse } from "next/server";
import { z } from "zod";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { getSession } from "@/server/auth/session";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { startTrackExamAttempt } from "@/server/tracks/service";

const noStore = { "Cache-Control": "private, no-store" } as const;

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

  const rate = await consumeRateLimit(`track-exam-start:${session.user.id}`, 20, 60, {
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

  const result = await startTrackExamAttempt(session.user.id, id.data);
  if (result.kind !== "ok") {
    const statusMap = {
      not_found: 404,
      forbidden: 403,
      no_exam: 404,
      exam_unavailable: 409,
      prerequisites_not_met: 403,
      already_passed: 409,
      max_attempts: 409,
      cooldown_active: 429,
    } as const;
    return NextResponse.json(
      {
        error: result.kind.toUpperCase(),
        ...(result.kind === "cooldown_active" ? { nextAllowedAt: result.nextAllowedAt } : {}),
      },
      { status: statusMap[result.kind], headers: noStore },
    );
  }

  return NextResponse.json(
    { kind: "ok", attempt: result.attempt, reused: result.reused },
    { headers: noStore },
  );
}
