import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { getFreshSession } from "@/server/auth/session";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { withdrawApplication } from "@/server/practitioner-applications/service";

const noStore = { "Cache-Control": "private, no-store" } as const;
const idSchema = z.string().uuid();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ ok: false, error: "UNTRUSTED_ORIGIN" }, { status: 403, headers: noStore });
  }
  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;

  const session = await getFreshSession();
  if (!session) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401, headers: noStore });
  }
  if (await isImpersonationActive(await headers())) {
    return NextResponse.json(
      { ok: false, error: "MUTATION_BLOCKED_IN_IMPERSONATION" },
      { status: 403, headers: noStore },
    );
  }

  const rate = await consumeRateLimit(`practitioner-app-withdraw:${session.user.id}`, 20, 3600);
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

  const result = await withdrawApplication({
    userId: session.user.id,
    applicationId: idParsed.data,
  });

  if (!result.ok) {
    const status =
      result.error === "NOT_FOUND"
        ? 404
        : result.error === "FORBIDDEN" || result.error === "PREVIEW_READ_ONLY"
          ? 403
          : 409;
    return NextResponse.json({ ok: false, error: result.error }, { status, headers: noStore });
  }

  return NextResponse.json({ ok: true, application: result.application }, { status: 200, headers: noStore });
}
