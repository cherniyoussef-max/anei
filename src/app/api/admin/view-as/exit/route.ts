import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSessionFor, adminMutationRateLimit } from "@/server/auth/admin";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { isLocale } from "@/lib/i18n";
import type { Locale } from "@/types";
import {
  clearImpersonationCookie,
  getImpersonationSession,
  recordImpersonationAudit,
  recordViewAsAudit,
} from "@/server/auth/impersonation";

const exitSchema = z
  .object({
    locale: z.enum(["fr", "ar", "en"]).optional(),
  })
  .strict();

function resolveExitLocale(explicitLocale: string | null | undefined, referer: string | null, userLocale?: string): Locale {
  if (explicitLocale && isLocale(explicitLocale)) return explicitLocale;
  if (referer) {
    try {
      const seg = new URL(referer).pathname.split("/")[1];
      if (seg && isLocale(seg)) return seg;
    } catch {
      // Ignore malformed referer
    }
  }
  return userLocale === "ar" ? "ar" : "fr";
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const targetLocale = resolveExitLocale(
    url.searchParams.get("locale"),
    request.headers.get("referer"),
  );
  const impersonation = await getImpersonationSession(request.headers);

  if (impersonation) {
    if (impersonation.mode === "preview") {
      await recordViewAsAudit(impersonation.impersonatorId, "view_as.exit", impersonation.targetUserId, {
        persona: impersonation.previewPersona,
        targetEmail: impersonation.targetUserEmail,
      });
    } else {
      await recordImpersonationAudit(impersonation.impersonatorId, impersonation.targetUserId, "stop");
    }
  }

  const redirectTarget =
    impersonation && impersonation.mode !== "preview"
      ? `/${targetLocale}/admin/users/${impersonation.targetUserId}`
      : `/${targetLocale}/admin`;

  const response = NextResponse.redirect(new URL(redirectTarget, request.url));
  clearImpersonationCookie(response);
  return response;
}

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  const session = await getAdminSessionFor("personas.preview");
  if (!session) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429 });
  }

  const raw = await readLimitedJson(request).catch(() => null);
  const parsed = raw ? exitSchema.safeParse(raw) : null;
  const targetLocale = resolveExitLocale(
    parsed?.success ? parsed.data.locale : undefined,
    request.headers.get("referer"),
    (session.user as { locale?: string }).locale,
  );

  const impersonation = await getImpersonationSession(request.headers);
  if (impersonation) {
    if (impersonation.mode === "preview") {
      await recordViewAsAudit(impersonation.impersonatorId, "view_as.exit", impersonation.targetUserId, {
        persona: impersonation.previewPersona,
        targetEmail: impersonation.targetUserEmail,
      });
    } else {
      await recordImpersonationAudit(impersonation.impersonatorId, impersonation.targetUserId, "stop");
    }
  }

  const redirectTarget =
    impersonation && impersonation.mode !== "preview"
      ? `/${targetLocale}/admin/users/${impersonation.targetUserId}`
      : `/${targetLocale}/admin`;

  const response = NextResponse.json({ ok: true, redirectUrl: redirectTarget });
  clearImpersonationCookie(response);
  return response;
}
