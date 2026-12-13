import "server-only";
import crypto from "node:crypto";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { env } from "@/server/env";

const ALLOWED_UPLOAD_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "text/vtt",
]);

const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "text/vtt": "vtt",
};

function client() {
  if (env.STORAGE_PROVIDER !== "s3-compatible") throw new Error("OBJECT_STORAGE_NOT_CONFIGURED");
  return new S3Client({
    region: env.STORAGE_REGION!,
    endpoint: env.STORAGE_ENDPOINT || undefined,
    forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: env.STORAGE_ACCESS_KEY_ID!,
      secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY!,
    },
  });
}

function safeDispositionFilename(filename: string) {
  const normalized = filename.normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return (normalized || "resource").slice(0, 120);
}

function assertPrivateObjectKey(key: string) {
  if (!/^[a-zA-Z0-9._/-]{1,1024}$/.test(key) || key.split("/").some(segment => !segment || segment === "." || segment === "..")) {
    throw new Error("INVALID_PRIVATE_OBJECT_KEY");
  }
}

/** Generate a short-lived entitlement-gated object download URL. */
export async function signedDownloadUrl(objectKey: string, filename: string) {
  assertPrivateObjectKey(objectKey);
  return getSignedUrl(
    client(),
    new GetObjectCommand({
      Bucket: env.STORAGE_BUCKET!,
      Key: objectKey,
      ResponseContentDisposition: `attachment; filename="${safeDispositionFilename(filename)}"`,
    }),
    { expiresIn: env.STORAGE_DOWNLOAD_URL_TTL_SECONDS },
  );
}

/** Short-lived inline URL for entitlement-gated course media. */
export async function signedMediaUrl(objectKey: string) {
  assertPrivateObjectKey(objectKey);
  return getSignedUrl(
    client(),
    new GetObjectCommand({ Bucket: env.STORAGE_BUCKET!, Key: objectKey, ResponseContentDisposition: "inline" }),
    { expiresIn: env.STORAGE_MEDIA_URL_TTL_SECONDS },
  );
}

/**
 * Fetches actual private object bytes from configured S3-compatible storage
 * inside a server-side authorized route handler so authorization checks cannot
 * be bypassed by previously issued URLs after access revocation.
 */
export async function getPrivateObjectBytes(
  objectKey: string,
): Promise<{ bytes: Uint8Array; contentType?: string } | null> {
  assertPrivateObjectKey(objectKey);
  try {
    const res = await client().send(
      new GetObjectCommand({
        Bucket: env.STORAGE_BUCKET!,
        Key: objectKey,
      }),
    );
    if (!res.Body) return null;
    const bytes = await res.Body.transformToByteArray();
    return {
      bytes,
      contentType: res.ContentType,
    };
  } catch (err: unknown) {
    const status = (err as { $metadata?: { httpStatusCode?: number }; name?: string })?.$metadata?.httpStatusCode;
    const name = (err as { name?: string })?.name;
    if (status === 404 || name === "NoSuchKey" || name === "NotFound") {
      return null;
    }
    throw err;
  }
}
function maxUploadSizeForContentType(contentType: string): number {
  if (contentType === "video/mp4") return 500 * 1024 * 1024; // 500 MB
  if (contentType === "application/pdf") return 100 * 1024 * 1024; // 100 MB for educational manuals & slide decks
  return 25 * 1024 * 1024; // 25 MB for images / vtt
}

export function validateUpload(input: { contentType: string; contentLength: number }) {
  if (!ALLOWED_UPLOAD_TYPES.has(input.contentType)) throw new Error("UNSUPPORTED_MEDIA_TYPE");
  const max = maxUploadSizeForContentType(input.contentType);
  if (!Number.isSafeInteger(input.contentLength) || input.contentLength <= 0 || input.contentLength > max) {
    throw new Error("INVALID_FILE_SIZE");
  }
}

/**
 * Admin-only direct-to-object-storage upload. The POST policy is enforced by
 * object storage as well as by ANEI: exact declared Content-Type and a
 * content-length range bounded by the server-selected maximum.
 */
export async function signedUploadUrl(input: {
  category: "resource" | "course" | "avatar" | "certificate" | "care";
  contentType: string;
  contentLength: number;
}) {
  validateUpload(input);
  const ext = EXTENSIONS[input.contentType];
  const key = `${input.category}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
  const max = maxUploadSizeForContentType(input.contentType);
  const signed = await createPresignedPost(client(), {
    Bucket: env.STORAGE_BUCKET!,
    Key: key,
    Expires: 300,
    Fields: {
      "Content-Type": input.contentType,
    },
    Conditions: [
      ["eq", "$Content-Type", input.contentType],
      ["content-length-range", 1, max],
    ],
  });
  return { objectKey: key, uploadUrl: signed.url, fields: signed.fields, expiresInSeconds: 300 };
}

/**
 * Generates an R2/S3-compatible presigned PUT upload URL pinned to a
 * server-generated object key, exact Content-Type, and declared Content-Length.
 */
export async function signedPutUploadUrl(input: {
  category: "resource" | "course" | "avatar" | "certificate" | "care";
  contentType: string;
  contentLength: number;
  staging?: boolean;
}) {
  validateUpload(input);
  const ext = EXTENSIONS[input.contentType];
  const baseKey = `${input.category}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
  const key = input.staging ? `staging/${baseKey}` : baseKey;
  const uploadUrl = await getSignedUrl(
    client(),
    new PutObjectCommand({
      Bucket: env.STORAGE_BUCKET!,
      Key: key,
      ContentType: input.contentType,
      ContentLength: input.contentLength,
    }),
    { expiresIn: 300 },
  );
  return {
    objectKey: key,
    uploadUrl,
    method: "PUT" as const,
    headers: { "Content-Type": input.contentType },
    expiresInSeconds: 300,
  };
}

/** Reads private object existence, byte length, content type, and ETag from S3-compatible storage. */
export async function headPrivateObjectMetadata(objectKey: string): Promise<{
  exists: boolean;
  contentLength: number;
  contentType?: string;
  etag?: string;
}> {
  assertPrivateObjectKey(objectKey);
  try {
    const res = await client().send(new HeadObjectCommand({ Bucket: env.STORAGE_BUCKET!, Key: objectKey }));
    return {
      exists: true,
      contentLength: typeof res.ContentLength === "number" ? res.ContentLength : 0,
      contentType: res.ContentType,
      etag: typeof res.ETag === "string" ? res.ETag : undefined,
    };
  } catch (err: unknown) {
    const status = (err as { $metadata?: { httpStatusCode?: number }; name?: string })?.$metadata?.httpStatusCode;
    const name = (err as { name?: string })?.name;
    if (status === 404 || name === "NoSuchKey" || name === "NotFound") {
      return { exists: false, contentLength: 0 };
    }
    throw err;
  }
}

/** Verifies that a private object key exists in configured S3-compatible storage. */
export async function headPrivateObject(objectKey: string): Promise<boolean> {
  const meta = await headPrivateObjectMetadata(objectKey);
  return meta.exists;
}

/** Fetches an inclusive byte slice from a private S3-compatible object for server inspection. */
export async function getPrivateObjectRange(
  objectKey: string,
  start: number,
  end: number,
): Promise<Uint8Array | null> {
  assertPrivateObjectKey(objectKey);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) {
    throw new Error("INVALID_BYTE_RANGE");
  }
  try {
    const res = await client().send(
      new GetObjectCommand({
        Bucket: env.STORAGE_BUCKET!,
        Key: objectKey,
        Range: `bytes=${start}-${end}`,
      }),
    );
    if (!res.Body) return null;
    return await res.Body.transformToByteArray();
  } catch (err: unknown) {
    const status = (err as { $metadata?: { httpStatusCode?: number }; name?: string })?.$metadata?.httpStatusCode;
    const name = (err as { name?: string })?.name;
    if (status === 404 || status === 416 || name === "NoSuchKey" || name === "NotFound") {
      return null;
    }
    throw err;
  }
}

/** Copies a staged object to a server-controlled immutable final key inside the private bucket. */
export async function copyPrivateObject(
  sourceKey: string,
  destinationKey: string,
  options?: { sourceIfMatch?: string },
): Promise<void> {
  assertPrivateObjectKey(sourceKey);
  assertPrivateObjectKey(destinationKey);
  const encodedSource = sourceKey.split("/").map(encodeURIComponent).join("/");
  await client().send(
    new CopyObjectCommand({
      Bucket: env.STORAGE_BUCKET!,
      CopySource: `${env.STORAGE_BUCKET!}/${encodedSource}`,
      Key: destinationKey,
      ...(options?.sourceIfMatch ? { CopySourceIfMatch: options.sourceIfMatch } : {}),
    }),
  );
}

/** Deletes a staged or superseded object key from the private bucket, ignoring already-absent keys. */
export async function deletePrivateObject(objectKey: string): Promise<void> {
  assertPrivateObjectKey(objectKey);
  try {
    await client().send(
      new DeleteObjectCommand({
        Bucket: env.STORAGE_BUCKET!,
        Key: objectKey,
      }),
    );
  } catch (err: unknown) {
    const status = (err as { $metadata?: { httpStatusCode?: number }; name?: string })?.$metadata?.httpStatusCode;
    const name = (err as { name?: string })?.name;
    if (status === 404 || name === "NoSuchKey" || name === "NotFound") {
      return;
    }
    throw err;
  }
}
