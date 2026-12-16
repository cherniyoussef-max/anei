import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { getFreshSession } from "@/server/auth/session";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { updateApplicationDraft } from "@/server/practitioner-applications/service";

const noStore = { "Cache-Control": "private, no-store" } as const;

const idSchema = z.string().uuid();

const patchSchema = z
  .object({
    specialistCategory: z.string().trim().min(2).max(100).nullable().optional(),
    cityFr: z.string().trim().max(120).nullable().optional(),
    cityAr: z.string().trim().max(120).nullable().optional(),
    governorateFr: z.string().trim().max(100).nullable().optional(),
    governorateAr: z.string().trim().max(100).nullable().optional(),
    specialtyFr: z.string().trim().max(180).nullable().optional(),
    specialtyAr: z.string().trim().max(180).nullable().optional(),
    motivation: z.string().trim().max(2000).nullable().optional(),
    equivalenceDiplomaTitle: z.string().trim().max(200).nullable().optional(),
    equivalenceInstitution: z.string().trim().max(200).nullable().optional(),
    locale: z.enum(["fr", "ar", "en"]).optional(),
  })
  .strict();

export async function PATCH(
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

  const rate = await consumeRateLimit(`practitioner-app-patch:${session.user.id}`, 60, 3600);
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

  const rawBody = await readLimitedJson(request).catch(() => null);
  const parsed = patchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400, headers: noStore },
    );
  }

  const result = await updateApplicationDraft({
    userId: session.user.id,
    applicationId: idParsed.data,
    patch: parsed.data,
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
