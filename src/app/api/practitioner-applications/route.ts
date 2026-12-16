import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { getFreshSession } from "@/server/auth/session";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { consumeRateLimit } from "@/server/security/rate-limit";
import {
  APPLICATION_PATHS,
  PRACTITIONER_TARGETS,
} from "@/server/practitioner-applications/constants";
import {
  createApplicationDraft,
  getLearnerApplicationWorkspace,
} from "@/server/practitioner-applications/service";

const noStore = { "Cache-Control": "private, no-store" } as const;

const createSchema = z
  .object({
    target: z.enum(PRACTITIONER_TARGETS),
    specialistCategory: z.string().trim().min(2).max(100).nullable().optional(),
    path: z.enum(APPLICATION_PATHS),
    locale: z.enum(["fr", "ar", "en"]).default("fr"),
    cityFr: z.string().trim().max(120).nullable().optional(),
    cityAr: z.string().trim().max(120).nullable().optional(),
    governorateFr: z.string().trim().max(100).nullable().optional(),
    governorateAr: z.string().trim().max(100).nullable().optional(),
    specialtyFr: z.string().trim().max(180).nullable().optional(),
    specialtyAr: z.string().trim().max(180).nullable().optional(),
    motivation: z.string().trim().max(2000).nullable().optional(),
    equivalenceDiplomaTitle: z.string().trim().max(200).nullable().optional(),
    equivalenceInstitution: z.string().trim().max(200).nullable().optional(),
  })
  .strict();

export async function GET() {
  const session = await getFreshSession();
  if (!session) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401, headers: noStore });
  }

  const workspace = await getLearnerApplicationWorkspace(session.user.id);
  return NextResponse.json({ ok: true, ...workspace }, { status: 200, headers: noStore });
}

export async function POST(request: Request) {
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

  const rate = await consumeRateLimit(`practitioner-app-create:${session.user.id}`, 20, 3600);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED" },
      { status: 429, headers: { ...noStore, "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const rawBody = await readLimitedJson(request).catch(() => null);
  const parsed = createSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400, headers: noStore },
    );
  }

  const result = await createApplicationDraft({
    userId: session.user.id,
    ...parsed.data,
  });

  if (!result.ok) {
    const status =
      result.error === "PREVIEW_READ_ONLY"
        ? 403
        : result.error === "OPEN_APPLICATION_EXISTS" || result.error === "REAPPLY_COOLDOWN"
          ? 409
          : 400;
    return NextResponse.json(result, { status, headers: noStore });
  }

  return NextResponse.json({ ok: true, application: result.application }, { status: 201, headers: noStore });
}
