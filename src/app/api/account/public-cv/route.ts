import { NextResponse } from "next/server";
import { getSessionFromRequest, rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isPreviewModeActive } from "@/server/auth/impersonation";
import { env } from "@/server/env";
import { getPublicCvSettingsForOwner, upsertPublicCvForOwner } from "@/server/public-cv/service";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { readLimitedJson } from "@/server/security/request-body";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request.headers);
  if (!session) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const [settings, previewReadOnly] = await Promise.all([
    getPublicCvSettingsForOwner(session.user.id),
    isPreviewModeActive(request.headers),
  ]);

  if (!settings) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  return NextResponse.json({
    ...settings,
    isPreviewReadOnly: previewReadOnly,
    appUrl: env.APP_URL.replace(/\/$/, ""),
  });
}

export async function PUT(request: Request) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  const previewRejected = await rejectIfPreviewReadOnly(request.headers);
  if (previewRejected) return previewRejected;

  const session = await getSessionFromRequest(request.headers);
  if (!session) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const rate = await consumeRateLimit(`public-cv-update:${session.user.id}`, 30, 300);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const payload = await readLimitedJson(request).catch(() => null);
  if (!payload || typeof payload !== "object") {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const result = await upsertPublicCvForOwner(session.user.id, payload);
  if (result.kind === "invalid_input") {
    return NextResponse.json({ error: "INVALID_INPUT", issues: result.issues }, { status: 400 });
  }
  if (result.kind === "invalid_certificates") {
    return NextResponse.json({ error: "INVALID_CERTIFICATES" }, { status: 400 });
  }
  if (result.kind === "slug_taken") {
    return NextResponse.json({ error: "SLUG_TAKEN" }, { status: 409 });
  }

  return NextResponse.json({
    ok: true,
    id: result.id,
    slug: result.slug,
    enabled: result.enabled,
    indexingEnabled: result.indexingEnabled,
    updatedAt: result.updatedAt.toISOString(),
  });
}
