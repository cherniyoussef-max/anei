import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSessionFor, adminMutationRateLimit } from "@/server/auth/admin";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { personaPortalPath, personas } from "@/modules/personas/domain/permissions";
import { isLocale } from "@/lib/i18n";
import type { Locale } from "@/types";
import {
  IMPERSONATION_TTL_MS,
  recordViewAsAudit,
  resolvePreviewTargetForPersona,
  setImpersonationCookie,
  signImpersonationToken,
} from "@/server/auth/impersonation";

const schema = z
  .object({
    persona: z.enum(personas),
    locale: z.enum(["fr", "ar", "en"]).optional(),
  })
  .strict();

function resolveAdminLocale(
  explicitLocale: Locale | undefined,
  referer: string | null,
  userLocale: string | undefined,
): Locale {
  if (explicitLocale && isLocale(explicitLocale)) return explicitLocale;
  if (referer) {
    try {
      const seg = new URL(referer).pathname.split("/")[1];
      if (seg && isLocale(seg)) return seg;
    } catch {
      // Ignore malformed referer URL
    }
  }
  return userLocale === "ar" ? "ar" : "fr";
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
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "Trop de requêtes administratives." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const raw = await readLimitedJson(request).catch(() => null);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400 });
  }

  const { persona } = parsed.data;
  const targetUser = await resolvePreviewTargetForPersona(persona);
  if (!targetUser) {
    return NextResponse.json(
      {
        error: "PREVIEW_ACCOUNT_NOT_FOUND",
        message: "Aucun compte démo de prévisualisation n'est configuré pour cet espace.",
      },
      { status: 404 },
    );
  }

  const locale = resolveAdminLocale(
    parsed.data.locale,
    request.headers.get("referer"),
    (session.user as { locale?: string }).locale,
  );
  const now = Date.now();
  const expiresAt = new Date(now + IMPERSONATION_TTL_MS);

  const token = signImpersonationToken({
    impersonatorId: session.user.id,
    impersonatorName: session.user.name,
    impersonatorEmail: session.user.email,
    targetUserId: targetUser.id,
    targetUserName: targetUser.name,
    targetUserEmail: targetUser.email,
    startedAt: now,
    expiresAt: expiresAt.getTime(),
    mode: "preview",
    previewPersona: persona,
  });

  await recordViewAsAudit(session.user.id, "view_as.start", targetUser.id, {
    persona,
    targetEmail: targetUser.email,
    locale,
  });

  const redirectUrl = `/${locale}${personaPortalPath[persona]}`;
  const response = NextResponse.json({
    ok: true,
    persona,
    redirectUrl,
    expiresAt: expiresAt.getTime(),
    targetUser: { id: targetUser.id, name: targetUser.name, email: targetUser.email },
  });

  setImpersonationCookie(response, token, expiresAt);
  return response;
}
