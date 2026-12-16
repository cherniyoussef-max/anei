import { NextResponse } from "next/server";
import { z } from "zod";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { getSession } from "@/server/auth/session";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { enrollInTrack } from "@/server/tracks/service";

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

  const rate = await consumeRateLimit(`track-enroll:${session.user.id}`, 30, 60, { fallbackLimit: 15 });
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

  const result = await enrollInTrack(session.user.id, id.data);
  if (result.kind !== "ok") {
    return NextResponse.json(
      { error: result.kind.toUpperCase() },
      { status: result.kind === "not_found" ? 404 : 409, headers: noStore },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      enrollment: result.enrollment,
      progress: result.progress,
      alreadyEnrolled: result.alreadyEnrolled,
    },
    { status: result.alreadyEnrolled ? 200 : 201, headers: noStore },
  );
}
