import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { user } from "@/server/db/schema";
import { auth } from "@/server/auth";
import { recordUserLoginAnalytics } from "@/server/auth/analytics";
import { recordAuthEvent } from "@/server/auth/events";
import { onboardingPathFor, resolveOnboardingState } from "@/server/auth/onboarding";
import { getRequestId } from "@/server/auth/request-id";
import { captureReferralAtSignup } from "@/server/services/referrals";
import { safeAppRedirect } from "@/lib/security/safe-redirect";
import { personas, type Persona } from "@/modules/personas/domain/permissions";
import { logger } from "@/server/security/logger";
import type { Locale } from "@/types";

export const dynamic = "force-dynamic";

function parsePersonaHint(raw: string | null): Persona | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  if ((personas as readonly string[]).includes(upper)) {
    return upper as Persona;
  }
  return null;
}

function resolveOrigin(request: Request): string {
  const url = new URL(request.url);
  return url.origin;
}

/**
 * Authoritative landing endpoint for Google OAuth callbacks.
 * Ensures Google logins run the exact same onboarding state resolution,
 * analytics tracking, referral capture, and redirect preservation as normal
 * credential logins, eliminating intermediate dashboard bounces and dropped
 * persona/next parameters.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const locale: Locale = url.searchParams.get("locale") === "ar" ? "ar" : "fr";
  const personaHint = parsePersonaHint(url.searchParams.get("persona"));
  const rawNext = url.searchParams.get("next");
  const safeNext = rawNext ? safeAppRedirect(rawNext, locale, "") : "";
  const rawRef = url.searchParams.get("ref")?.trim() ?? "";
  const safeRef = /^[A-Za-z0-9_-]{4,32}$/.test(rawRef) ? rawRef : null;
  const origin = resolveOrigin(request);

  const session = await auth.api.getSession({
    headers: request.headers,
    query: { disableCookieCache: true },
  });

  if (!session) {
    return NextResponse.redirect(
      new URL(`/${locale}/connexion?error=google_auth_failed`, origin),
    );
  }

  const userAgent = request.headers.get("user-agent");
  const requestId = getRequestId(request);

  try {
    await recordUserLoginAnalytics({
      userId: session.user.id,
      locale,
      userAgent,
      acquisitionSource: "GOOGLE_OAUTH",
    });
  } catch (err) {
    logger.warn("oauth.post_login_analytics_failed", {
      userId: session.user.id,
      error: err instanceof Error ? err.message : "unknown",
    });
  }

  try {
    await recordAuthEvent({
      requestId,
      userId: session.user.id,
      provider: "google",
      eventType: "GOOGLE_LOGIN_SUCCEEDED",
    });
  } catch (err) {
    logger.warn("oauth.post_login_event_failed", {
      userId: session.user.id,
      error: err instanceof Error ? err.message : "unknown",
    });
  }

  const state = await resolveOnboardingState();

  if (state.state === "PROFILE_INCOMPLETE") {
    if (safeRef) {
      try {
        const [u] = await db
          .select({ referredByCode: user.referredByCode })
          .from(user)
          .where(eq(user.id, session.user.id))
          .limit(1);
        if (u && !u.referredByCode) {
          await captureReferralAtSignup(session.user.id, safeRef);
        }
      } catch (err) {
        logger.warn("oauth.post_login_referral_failed", {
          userId: session.user.id,
          error: err instanceof Error ? err.message : "unknown",
        });
      }
    }

    const params = new URLSearchParams();
    if (personaHint) params.set("persona", personaHint);
    if (safeNext) params.set("next", safeNext);
    const qs = params.toString();
    return NextResponse.redirect(
      new URL(`/${locale}/complete-profile${qs ? `?${qs}` : ""}`, origin),
    );
  }

  const targetPath = onboardingPathFor(locale, state, safeNext || null);
  return NextResponse.redirect(new URL(targetPath, origin));
}
