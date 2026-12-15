import { NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { recordUserLoginAnalytics } from "@/server/auth/analytics";
import { onboardingPathFor, resolveOnboardingState } from "@/server/auth/onboarding";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { consumeRateLimit } from "@/server/security/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  const session = await auth.api.getSession({
    headers: request.headers,
    query: { disableCookieCache: true },
  });

  if (!session) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const clientIp = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rate = await consumeRateLimit(`login-tracking:${session.user.id}:${clientIp}`, 30, 60);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const raw = await readLimitedJson(request).catch(() => ({}));
  const body = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const locale = (body.locale === "ar" ? "ar" : "fr") as "fr" | "ar";
  const explicitNext = typeof body.next === "string" ? body.next : null;

  await recordUserLoginAnalytics({
    userId: session.user.id,
    locale,
    userAgent: request.headers.get("user-agent"),
  });

  const state = await resolveOnboardingState();
  const destination = onboardingPathFor(locale, state, explicitNext);
  return NextResponse.json({
    ok: true,
    requiresAssurance: state.state === "ASSURANCE_REQUIRED",
    destination,
    redirectUrl: destination,
  });
}
