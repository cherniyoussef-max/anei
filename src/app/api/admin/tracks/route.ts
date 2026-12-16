import { NextResponse } from "next/server";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import {
  createTrack,
  listAdminTracks,
  listTrackBuilderOptions,
} from "@/server/tracks/service";

const noStore = { "Cache-Control": "private, no-store" } as const;

const createTrackSchema = z
  .object({
    slug: z.string().trim().min(2).max(120),
    field: z.enum(["AVS", "SPECIALIST"]),
    specialistCategory: z.string().trim().max(120).nullable().optional(),
    titleFr: z.string().trim().min(2).max(200),
    titleAr: z.string().trim().min(2).max(200),
    summaryFr: z.string().trim().max(2000).optional().default(""),
    summaryAr: z.string().trim().max(2000).optional().default(""),
    optionalCoursesRequiredCount: z.number().int().min(0).max(50).optional().default(0),
    practicalHoursRequired: z.number().int().min(0).max(2000).optional().default(0),
  })
  .strict();

export async function GET() {
  const session = await getAdminSessionFor("tracks.manage");
  if (!session) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore });
  }

  const [tracks, options] = await Promise.all([
    listAdminTracks(),
    listTrackBuilderOptions(),
  ]);

  return NextResponse.json({ ok: true, tracks, options }, { headers: noStore });
}

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403, headers: noStore });
  }
  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;

  const session = await getAdminSessionFor("tracks.manage");
  if (!session) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore });
  }

  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { ...noStore, "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const parsed = createTrackSchema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400, headers: noStore },
    );
  }

  const result = await createTrack(session.user.id, parsed.data);
  if (result.kind === "invalid_slug") {
    return NextResponse.json({ error: "INVALID_SLUG" }, { status: 400, headers: noStore });
  }
  if (result.kind === "slug_taken") {
    return NextResponse.json({ error: "SLUG_TAKEN" }, { status: 409, headers: noStore });
  }

  return NextResponse.json({ ok: true, track: result.track }, { status: 201, headers: noStore });
}
