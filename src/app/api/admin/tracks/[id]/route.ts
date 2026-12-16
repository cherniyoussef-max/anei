import { NextResponse } from "next/server";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import {
  deleteDraftTrack,
  getAdminTrackDetail,
  setTrackStatus,
  updateTrack,
} from "@/server/tracks/service";

const noStore = { "Cache-Control": "private, no-store" } as const;

const patchTrackSchema = z
  .object({
    slug: z.string().trim().min(2).max(120).optional(),
    field: z.enum(["AVS", "SPECIALIST"]).optional(),
    specialistCategory: z.string().trim().max(120).nullable().optional(),
    titleFr: z.string().trim().min(2).max(200).optional(),
    titleAr: z.string().trim().min(2).max(200).optional(),
    summaryFr: z.string().trim().max(2000).optional(),
    summaryAr: z.string().trim().max(2000).optional(),
    optionalCoursesRequiredCount: z.number().int().min(0).max(50).optional(),
    practicalHoursRequired: z.number().int().min(0).max(2000).optional(),
    status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
  })
  .strict();

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getAdminSessionFor("tracks.manage");
  if (!session) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore });
  }
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400, headers: noStore });
  }

  const detail = await getAdminTrackDetail(id.data);
  if (!detail) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore });
  }

  return NextResponse.json({ ok: true, ...detail }, { headers: noStore });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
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

  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400, headers: noStore });
  }

  const parsed = patchTrackSchema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400, headers: noStore },
    );
  }

  const { status, ...fields } = parsed.data;
  const hasFieldUpdates = Object.values(fields).some((v) => v !== undefined);
  let latestTrack = null;

  if (hasFieldUpdates) {
    const updateRes = await updateTrack(session.user.id, id.data, fields);
    if (updateRes.kind !== "ok") {
      const statusMap = {
        not_found: 404,
        invalid_slug: 400,
        slug_taken: 409,
      } as const;
      return NextResponse.json(
        { error: updateRes.kind.toUpperCase() },
        { status: statusMap[updateRes.kind], headers: noStore },
      );
    }
    latestTrack = updateRes.track;
  }

  if (status) {
    const statusRes = await setTrackStatus(session.user.id, id.data, status);
    if (statusRes.kind !== "ok") {
      const statusMap = {
        not_found: 404,
        invalid_optional_count: 409,
        exam_not_published: 409,
        empty_track: 409,
      } as const;
      return NextResponse.json(
        { error: statusRes.kind.toUpperCase() },
        { status: statusMap[statusRes.kind], headers: noStore },
      );
    }
    latestTrack = statusRes.track;
  }

  if (!latestTrack) {
    const detail = await getAdminTrackDetail(id.data);
    if (!detail) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore });
    }
    latestTrack = detail.track;
  }

  return NextResponse.json({ ok: true, track: latestTrack }, { headers: noStore });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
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

  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400, headers: noStore });
  }

  const result = await deleteDraftTrack(session.user.id, id.data);
  if (result.kind !== "ok") {
    return NextResponse.json(
      { error: result.kind.toUpperCase() },
      { status: result.kind === "not_found" ? 404 : 409, headers: noStore },
    );
  }

  return NextResponse.json({ ok: true }, { headers: noStore });
}
