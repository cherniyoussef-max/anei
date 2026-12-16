import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { getAdminSession, getAdminSessionFor, adminMutationRateLimit } from "@/server/auth/admin";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isTrustedMutation } from "@/server/security/origin";
import { saveChunk, finalizeChunkedUpload } from "@/server/storage/app-storage";
import { db } from "@/server/db";
import { videoAssets, lessons } from "@/server/db/schema";
import { and, eq } from "drizzle-orm";
import { logger } from "@/server/security/logger";

const noStore = { "Cache-Control": "private, no-store" } as const;

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403, headers: noStore });
  }
  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;

  const session = await getAdminSession();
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

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "INVALID_FORM_DATA" }, { status: 400, headers: noStore });
  }

  const uploadId = String(formData.get("uploadId") || "").trim();
  const chunkIndex = Number(formData.get("chunkIndex") ?? -1);
  const totalChunks = Number(formData.get("totalChunks") ?? 0);
  const category = String(formData.get("category") || "video").replace(/[^a-zA-Z0-9_-]/g, "");
  const filename = String(formData.get("filename") || "media.mp4");
  const contentType = String(formData.get("contentType") || "video/mp4");
  const lessonId = formData.get("lessonId") ? String(formData.get("lessonId")) : null;
  const courseId = formData.get("courseId") ? String(formData.get("courseId")) : null;
  const duration = Number(formData.get("durationSeconds") ?? 0);
  const durationSeconds = Number.isInteger(duration) && duration > 0 && duration <= 86400 ? duration : 0;

  const chunkFile = formData.get("chunk");
  if (!/^[a-f0-9-]{32,36}$/i.test(uploadId) || !Number.isInteger(chunkIndex) || !Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 64 || chunkIndex < 0 || chunkIndex >= totalChunks || !(chunkFile instanceof Blob) || chunkFile.size < 1 || chunkFile.size > 3.5 * 1024 * 1024) {
    return NextResponse.json({ error: "INVALID_CHUNK_PARAMETERS" }, { status: 400, headers: noStore });
  }

  const isVideo = category === "video";
  const permission = isVideo || category === "course" ? "courses.update" : category === "resource" ? "resources.manage" : null;
  if (permission && !await getAdminSessionFor(permission)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore });
  }
  const videoUid = isVideo ? uploadId.replace(/-/g, "") : null;
  const [videoAsset] = videoUid ? await db.select().from(videoAssets).where(and(
    eq(videoAssets.cloudflareUid, videoUid), eq(videoAssets.uploadedByAdminId, session.user.id), eq(videoAssets.provider, "LOCAL_DEV"),
  )).limit(1) : [];
  if ((isVideo && (!contentType.startsWith("video/") || !videoAsset || videoAsset.lessonId !== lessonId || videoAsset.courseId !== courseId))
    || (!isVideo && contentType.startsWith("video/"))) {
    return NextResponse.json({ error: "INVALID_UPLOAD_SESSION" }, { status: 400, headers: noStore });
  }

  const storageUploadId = crypto.createHash("sha256").update(`${session.user.id}:${uploadId}`).digest("hex");
  const chunkArrayBuffer = await chunkFile.arrayBuffer();
  const chunkBuffer = Buffer.from(chunkArrayBuffer);

  // 1. Save the chunk
  await saveChunk({
    uploadId: storageUploadId,
    chunkIndex,
    totalChunks,
    data: chunkBuffer,
  });

  // 2. If not the last chunk, acknowledge receipt
  if (chunkIndex < totalChunks - 1) {
    return NextResponse.json(
      {
        complete: false,
        chunkIndex,
        totalChunks,
        uploadId,
      },
      { status: 200, headers: noStore },
    );
  }

  // 3. Last chunk received — Finalize and assemble the complete file
  const sanitizedFilename = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  const extMatch = sanitizedFilename.match(/\.([a-zA-Z0-9]+)$/);
  const ext = extMatch ? `.${extMatch[1]}` : "";
  const datePrefix = new Date().toISOString().slice(0, 10);
  const objectKey = `${category}/${datePrefix}/${storageUploadId}${ext}`;

  try {
    const finalizedFile = await finalizeChunkedUpload({
      uploadId: storageUploadId,
      objectKey,
      category,
      filename,
      contentType,
      totalChunks,
      expectedBytes: videoAsset?.fileSizeBytes,
    });

    const fileUrl = `/api/storage/files/${finalizedFile.objectKey}`;

    // 4. If this is a video asset, sync with video_assets table and lesson
    if (videoAsset) {
      const duration = durationSeconds || videoAsset.durationSeconds;
      await db.transaction(async (tx) => {
        await tx.update(videoAssets).set({
          status: "READY",
          encodingProgressPercent: 100,
          playbackHlsUrl: fileUrl,
          fileSizeBytes: finalizedFile.fileSize,
          durationSeconds: duration,
          updatedAt: new Date(),
        }).where(eq(videoAssets.id, videoAsset.id));

        if (videoAsset.lessonId) {
          await tx.update(lessons).set({
            mediaProvider: "internal",
            videoUrl: fileUrl,
            mediaRef: videoAsset.cloudflareUid,
            ...(duration > 0 ? { durationSeconds: duration } : {}),
          }).where(eq(lessons.id, videoAsset.lessonId));
        }
      });

      return NextResponse.json({
        complete: true, objectKey: finalizedFile.objectKey, fileUrl, filename: finalizedFile.filename,
        fileSize: finalizedFile.fileSize, assetId: videoAsset.id, uid: videoAsset.cloudflareUid, durationSeconds: duration,
      }, { status: 201, headers: noStore });
    }

    return NextResponse.json(
      {
        complete: true,
        objectKey: finalizedFile.objectKey,
        fileUrl,
        filename: finalizedFile.filename,
        fileSize: finalizedFile.fileSize,
      },
      { status: 201, headers: noStore },
    );
  } catch (err) {
    if (err instanceof Error && ["INCOMPLETE_UPLOAD", "UPLOAD_SIZE_MISMATCH"].includes(err.message)) {
      return NextResponse.json({ error: err.message }, { status: 409, headers: noStore });
    }
    logger.error("chunked_upload.finalize_failed", { uploadId, error: String(err) });
    return NextResponse.json({ error: "FINALIZE_FAILED" }, { status: 500, headers: noStore });
  }
}
