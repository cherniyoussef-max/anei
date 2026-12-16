import { NextResponse } from "next/server";
import { isLocale } from "@/lib/i18n";
import { getSessionFromRequest } from "@/server/auth/api-session";
import { env } from "@/server/env";
import { getPublicCvSettingsForOwner } from "@/server/public-cv/service";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { getCachedQrSvg } from "@/server/services/qr";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request.headers);
  if (!session) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const rate = await consumeRateLimit(`public-cv-qr:${session.user.id}`, 60, 60);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const settings = await getPublicCvSettingsForOwner(session.user.id);
  if (!settings || !settings.cv.slug) {
    return NextResponse.json({ error: "SLUG_NOT_SET" }, { status: 400 });
  }

  const url = new URL(request.url);
  const rawLocale = url.searchParams.get("locale") ?? "fr";
  const locale = isLocale(rawLocale) ? rawLocale : "fr";
  const inline = url.searchParams.get("disposition") === "inline";
  const safeSlug = settings.cv.slug.replace(/[^a-z0-9-]/g, "");
  const cvUrl = `${env.APP_URL.replace(/\/$/, "")}/${locale}/cv/${safeSlug}`;

  const svg = await getCachedQrSvg(cvUrl, {
    sizePx: 320,
    label: locale === "ar" ? `رمز QR للسيرة العامة ${safeSlug}` : `QR Code CV public ${safeSlug}`,
  });

  return new Response(svg, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="anei-cv-${safeSlug}.svg"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
