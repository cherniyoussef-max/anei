import "server-only";
import crypto from "node:crypto";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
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

const DEFAULT_S3_CONNECTION_TIMEOUT_MS = 3_000;
const DEFAULT_S3_SOCKET_TIMEOUT_MS = 5_000;
const DEFAULT_S3_REQUEST_TIMEOUT_MS = 5_000;
const DEFAULT_S3_COPY_TIMEOUT_MS = 15_000;
const DEFAULT_S3_MAX_ATTEMPTS = 2;

export class StorageTimeoutError extends Error {
  readonly operation: string;
  readonly timeoutMs: number;

  constructor(operation: string, timeoutMs: number, options?: { cause?: unknown }) {
    super(`STORAGE_TIMEOUT:${operation}:${timeoutMs}ms`, options);
    this.name = "StorageTimeoutError";
    this.operation = operation;
    this.timeoutMs = timeoutMs;
  }
}

function resolveTimeoutMs(raw: string | undefined, fallbackMs: number, minMs = 50, maxMs = 60_000): number {
  if (!raw) return fallbackMs;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallbackMs;
  return Math.min(maxMs, Math.max(minMs, Math.trunc(parsed)));
}

/** Returns bounded, finite timeout settings for S3/R2 operations and HTTP sockets. */
export function getStorageTimeouts() {
  return {
    connectionTimeoutMs: resolveTimeoutMs(process.env.STORAGE_CONNECTION_TIMEOUT_MS, DEFAULT_S3_CONNECTION_TIMEOUT_MS),
    socketTimeoutMs: resolveTimeoutMs(process.env.STORAGE_SOCKET_TIMEOUT_MS, DEFAULT_S3_SOCKET_TIMEOUT_MS),
    requestTimeoutMs: resolveTimeoutMs(process.env.STORAGE_REQUEST_TIMEOUT_MS, DEFAULT_S3_REQUEST_TIMEOUT_MS),
    copyTimeoutMs: resolveTimeoutMs(process.env.STORAGE_COPY_TIMEOUT_MS, DEFAULT_S3_COPY_TIMEOUT_MS),
    maxAttempts: DEFAULT_S3_MAX_ATTEMPTS,
  };
}

function isTimeoutOrAbortError(err: unknown): boolean {
  if (err instanceof StorageTimeoutError) return true;
  const e = err as { name?: string; code?: string; Code?: string } | null;
  const name = e?.name;
  const code = e?.code ?? e?.Code;
  return (
    name === "AbortError" ||
    name === "TimeoutError" ||
    code === "ABORT_ERR" ||
    code === "ETIMEDOUT" ||
    code === "ESOCKETTIMEDOUT" ||
    code === "ECONNABORTED"
  );
}

function abortStreamOnSignal(body: unknown, signal: AbortSignal): () => void {
  const destroy = (body as { destroy?: (err?: Error) => void } | null)?.destroy;
  if (typeof destroy !== "function") return () => undefined;
  const onAbort = () => {
    try {
      destroy.call(body, signal.reason instanceof Error ? signal.reason : new Error("STORAGE_TIMEOUT"));
    } catch {
      // ignore stream destroy errors during timeout cleanup
    }
  };
  if (signal.aborted) {
    onAbort();
    return () => undefined;
  }
  signal.addEventListener("abort", onAbort, { once: true });
  return () => signal.removeEventListener("abort", onAbort);
}

async function withStorageTimeout<T>(
  operation: string,
  timeoutMs: number,
  run: (abortSignal: AbortSignal, s3: S3Client) => Promise<T>,
): Promise<T> {
  const s3 = client();
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new StorageTimeoutError(operation, timeoutMs));
  }, timeoutMs);
  try {
    return await run(controller.signal, s3);
  } catch (err) {
    if (controller.signal.aborted || isTimeoutOrAbortError(err)) {
      if (err instanceof StorageTimeoutError) throw err;
      throw new StorageTimeoutError(operation, timeoutMs, { cause: err });
    }
    throw err;
  } finally {
    clearTimeout(timer);
    s3.destroy();
  }
}

function client() {
  if (env.STORAGE_PROVIDER !== "s3-compatible") throw new Error("OBJECT_STORAGE_NOT_CONFIGURED");
  const timeouts = getStorageTimeouts();
  return new S3Client({
    region: env.STORAGE_REGION!,
    endpoint: env.STORAGE_ENDPOINT || undefined,
    forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: timeouts.maxAttempts,
    requestHandler: {
      connectionTimeout: timeouts.connectionTimeoutMs,
      socketTimeout: timeouts.socketTimeoutMs,
      requestTimeout: Math.max(timeouts.requestTimeoutMs, timeouts.copyTimeoutMs),
      throwOnRequestTimeout: true,
    },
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
  const timeouts = getStorageTimeouts();
  const timeoutMs = Math.max(timeouts.requestTimeoutMs, timeouts.copyTimeoutMs);
  try {
    return await withStorageTimeout("GET", timeoutMs, async (abortSignal, s3) => {
      const res = await s3.send(
        new GetObjectCommand({
          Bucket: env.STORAGE_BUCKET!,
          Key: objectKey,
        }),
        { abortSignal },
      );
      if (!res.Body) return null;
      const detach = abortStreamOnSignal(res.Body, abortSignal);
      try {
        const bytes = await res.Body.transformToByteArray();
        if (abortSignal.aborted) {
          throw new StorageTimeoutError("GET", timeoutMs);
        }
        return {
          bytes,
          contentType: res.ContentType,
        };
      } finally {
        detach();
      }
    });
  } catch (err: unknown) {
    if (err instanceof StorageTimeoutError) throw err;
    const status = (err as { $metadata?: { httpStatusCode?: number }; name?: string })?.$metadata?.httpStatusCode;
    const name = (err as { name?: string })?.name;
    if (status === 404 || name === "NoSuchKey" || name === "NotFound") {
      return null;
    }
    throw err;
  }
}

/** Uploads private object bytes directly from the server into configured S3-compatible storage. */
export async function putPrivateObjectBytes(input: {
  objectKey: string;
  contentType: string;
  bytes: Uint8Array;
}): Promise<void> {
  assertPrivateObjectKey(input.objectKey);
  const { copyTimeoutMs } = getStorageTimeouts();
  await withStorageTimeout("PUT", copyTimeoutMs, (abortSignal, s3) =>
    s3.send(
      new PutObjectCommand({
        Bucket: env.STORAGE_BUCKET!,
        Key: input.objectKey,
        Body: input.bytes,
        ContentType: input.contentType,
        ContentLength: input.bytes.length,
      }),
      { abortSignal },
    ),
  );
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
  const { requestTimeoutMs } = getStorageTimeouts();
  try {
    return await withStorageTimeout("HEAD", requestTimeoutMs, async (abortSignal, s3) => {
      const res = await s3.send(
        new HeadObjectCommand({ Bucket: env.STORAGE_BUCKET!, Key: objectKey }),
        { abortSignal },
      );
      return {
        exists: true,
        contentLength: typeof res.ContentLength === "number" ? res.ContentLength : 0,
        contentType: res.ContentType,
        etag: typeof res.ETag === "string" ? res.ETag : undefined,
      };
    });
  } catch (err: unknown) {
    if (err instanceof StorageTimeoutError) throw err;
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
  const { requestTimeoutMs } = getStorageTimeouts();
  try {
    return await withStorageTimeout("RANGE_GET", requestTimeoutMs, async (abortSignal, s3) => {
      const res = await s3.send(
        new GetObjectCommand({
          Bucket: env.STORAGE_BUCKET!,
          Key: objectKey,
          Range: `bytes=${start}-${end}`,
        }),
        { abortSignal },
      );
      if (!res.Body) return null;
      const detach = abortStreamOnSignal(res.Body, abortSignal);
      try {
        const bytes = await res.Body.transformToByteArray();
        if (abortSignal.aborted) {
          throw new StorageTimeoutError("RANGE_GET", requestTimeoutMs);
        }
        return bytes;
      } finally {
        detach();
      }
    });
  } catch (err: unknown) {
    if (err instanceof StorageTimeoutError) throw err;
    const status = (err as { $metadata?: { httpStatusCode?: number }; name?: string })?.$metadata?.httpStatusCode;
    const name = (err as { name?: string })?.name;
    if (status === 404 || status === 416 || name === "NoSuchKey" || name === "NotFound") {
      return null;
    }
    throw err;
  }
}

/** Copies a staged object to a unique per-attempt immutable key inside the private bucket. */
export async function copyPrivateObject(
  sourceKey: string,
  destinationKey: string,
  options?: { sourceIfMatch?: string },
): Promise<void> {
  assertPrivateObjectKey(sourceKey);
  assertPrivateObjectKey(destinationKey);
  const encodedSource = sourceKey.split("/").map(encodeURIComponent).join("/");
  const { copyTimeoutMs } = getStorageTimeouts();
  const cmd = new CopyObjectCommand({
    Bucket: env.STORAGE_BUCKET!,
    CopySource: `${env.STORAGE_BUCKET!}/${encodedSource}`,
    Key: destinationKey,
    ...(options?.sourceIfMatch ? { CopySourceIfMatch: options.sourceIfMatch } : {}),
  });
  await withStorageTimeout("COPY", copyTimeoutMs, (abortSignal, s3) => s3.send(cmd, { abortSignal }));
}

/** Lists private object keys under a validated prefix with bounded pagination. */
export async function listPrivateObjectKeysByPrefixBounded(
  prefix: string,
  options?: { maxPages?: number; maxKeysPerPage?: number; deadlineMs?: number },
): Promise<{ keys: string[]; truncated: boolean; pagesListed: number }> {
  const normalizedPrefix = prefix.replace(/\/+$/, "");
  assertPrivateObjectKey(normalizedPrefix);
  const { requestTimeoutMs } = getStorageTimeouts();
  const maxPages = Math.min(20, Math.max(1, Math.trunc(options?.maxPages ?? 2)));
  const maxKeysPerPage = Math.min(1000, Math.max(1, Math.trunc(options?.maxKeysPerPage ?? 100)));
  const keys: string[] = [];
  let continuationToken: string | undefined;
  let truncated = false;
  let pagesListed = 0;

  for (let page = 0; page < maxPages; page += 1) {
    const remainingMs =
      options?.deadlineMs !== undefined ? options.deadlineMs - Date.now() : requestTimeoutMs;
    if (remainingMs <= 0) {
      throw new StorageTimeoutError("LIST", requestTimeoutMs);
    }
    const pageTimeoutMs = Math.max(50, Math.min(requestTimeoutMs, remainingMs));
    const res = await withStorageTimeout("LIST", pageTimeoutMs, (abortSignal, s3) =>
      s3.send(
        new ListObjectsV2Command({
          Bucket: env.STORAGE_BUCKET!,
          Prefix: `${normalizedPrefix}/`,
          ContinuationToken: continuationToken,
          MaxKeys: maxKeysPerPage,
        }),
        { abortSignal },
      ),
    );
    pagesListed += 1;
    for (const item of res.Contents ?? []) {
      if (item.Key) keys.push(item.Key);
    }
    if (!res.IsTruncated) {
      truncated = false;
      break;
    }
    if (!res.NextContinuationToken) {
      truncated = true;
      break;
    }
    continuationToken = res.NextContinuationToken;
    if (page === maxPages - 1) {
      truncated = true;
    }
  }

  return { keys, truncated, pagesListed };
}

/** Lists private object keys under a validated prefix for stale-attempt cleanup sweeps. */
export async function listPrivateObjectKeysByPrefix(prefix: string): Promise<string[]> {
  const result = await listPrivateObjectKeysByPrefixBounded(prefix, {
    maxPages: 10,
    maxKeysPerPage: 1000,
  });
  return result.keys;
}

/** Deletes a staged or superseded object key from the private bucket, ignoring already-absent keys. */
export async function deletePrivateObject(
  objectKey: string,
  options?: { deadlineMs?: number },
): Promise<void> {
  assertPrivateObjectKey(objectKey);
  const { requestTimeoutMs } = getStorageTimeouts();
  const remainingMs = options?.deadlineMs !== undefined ? options.deadlineMs - Date.now() : requestTimeoutMs;
  if (remainingMs <= 0) {
    throw new StorageTimeoutError("DELETE", requestTimeoutMs);
  }
  const deleteTimeoutMs = Math.max(50, Math.min(requestTimeoutMs, remainingMs));
  try {
    await withStorageTimeout("DELETE", deleteTimeoutMs, (abortSignal, s3) =>
      s3.send(
        new DeleteObjectCommand({
          Bucket: env.STORAGE_BUCKET!,
          Key: objectKey,
        }),
        { abortSignal },
      ),
    );
  } catch (err: unknown) {
    if (err instanceof StorageTimeoutError) throw err;
    const status = (err as { $metadata?: { httpStatusCode?: number }; name?: string })?.$metadata?.httpStatusCode;
    const name = (err as { name?: string })?.name;
    if (status === 404 || name === "NoSuchKey" || name === "NotFound") {
      return;
    }
    throw err;
  }
}
