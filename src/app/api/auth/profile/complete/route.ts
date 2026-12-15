import { NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { completeUserProfile } from "@/server/auth/profile";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { getRequestId } from "@/server/auth/request-id";
import { recordAuthEvent } from "@/server/auth/events";

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const session = await auth.api.getSession({ headers: request.headers, query: { disableCookieCache: true } });
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const rate = await consumeRateLimit(`profile-complete:${session.user.id}`, 10, 60);
  if (!rate.allowed) return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });

  const body = await readLimitedJson(request).catch(() => null);
  const result = await completeUserProfile(session.user.id, body, {
    userAgent: request.headers.get("user-agent"),
  });
  if (!result.ok) {
    const status = result.error === "PHONE_ALREADY_EXISTS" ? 409 : 400;
    return NextResponse.json(
      { error: result.error, details: "details" in result ? result.details : null },
      { status },
    );
  }

  await recordAuthEvent({ requestId: getRequestId(request), userId: session.user.id, eventType: "PROFILE_COMPLETED" });
  return NextResponse.json({ ok: true });
}
