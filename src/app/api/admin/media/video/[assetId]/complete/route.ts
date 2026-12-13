import { NextResponse } from "next/server";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { completeR2VideoUpload, MediaProviderError } from "@/server/media/cloudflare-stream";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { logger } from "@/server/security/logger";

const noStore = { "Cache-Control": "private, no-store" } as const;

const payloadSchema = z.object({
  durationSeconds: z.number().int().min(0).max(86400).optional(),
}).strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ assetId: string }> },
) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403, headers: noStore });
  }

  const session = await getAdminSessionFor("courses.update");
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

  const { assetId } = await params;
  if (!z.string().uuid().safeParse(assetId).success) {
    return NextResponse.json({ error: "INVALID_ASSET_ID" }, { status: 400, headers: noStore });
  }

  const parsed = payloadSchema.safeParse(await readLimitedJson(request).catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400, headers: noStore });
  }

  try {
    const result = await completeR2VideoUpload({
      assetId,
      adminId: session.user.id,
      durationSeconds: parsed.data.durationSeconds,
    });
    return NextResponse.json(result, { status: 200, headers: noStore });
  } catch (error) {
    if (error instanceof MediaProviderError) {
      const status = error.message === "FORBIDDEN"
        ? 403
        : error.message === "ASSET_NOT_FOUND" || error.message === "R2_OBJECT_NOT_FOUND"
        ? 404
        : error.message === "UPLOAD_EXPIRED"
        ? 410
        : error.message === "UPLOAD_SIZE_MISMATCH" ||
            error.message === "STAGING_OBJECT_MODIFIED" ||
            error.message === "VIDEO_PROCESSING"
        ? 409
        : error.message === "INVALID_VIDEO_METADATA"
        ? 422
        : error.message === "STORAGE_TIMEOUT"
        ? 504
        : 400;
      return NextResponse.json({ error: error.message }, { status, headers: noStore });
    }
    logger.error("r2_video_complete.failed", { assetId, error: String(error) });
    return NextResponse.json({ error: "VIDEO_COMPLETION_FAILED" }, { status: 500, headers: noStore });
  }
}
