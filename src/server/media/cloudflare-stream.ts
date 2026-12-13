import "server-only";
import crypto from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or } from "drizzle-orm";
import { db, DbBudgetTimeoutError, withBoundedDbTransaction } from "@/server/db";
import { lessons, videoAssets, type VideoAssetRow } from "@/server/db/schema";
import { env, cloudflareStreamConfigured } from "@/server/env";
import { logger } from "@/server/security/logger";
import {
  copyPrivateObject,
  deletePrivateObject,
  getPrivateObjectRange,
  headPrivateObjectMetadata,
  listPrivateObjectKeysByPrefix,
  listPrivateObjectKeysByPrefixBounded,
  signedMediaUrl,
  signedPutUploadUrl,
  StorageTimeoutError,
} from "@/server/storage";
import { inspectRemoteMp4DurationSeconds } from "@/server/media/mp4-duration";

export class MediaConfigurationError extends Error {}
export class MediaProviderError extends Error {}

const STREAM_UID_PATTERN = /^[a-f0-9]{32}$/;

export function isValidStreamUid(value: string): boolean {
  return STREAM_UID_PATTERN.test(value.trim());
}

export interface DirectUploadSessionOptions {
  filename?: string;
  fileSizeBytes?: number;
  mimeType?: string;
  durationSeconds?: number;
  maxDurationSeconds?: number;
  expiryMinutes?: number;
  lessonId?: string | null;
  courseId?: string | null;
  adminId?: string | null;
}

export interface DirectUploadSessionResult {
  assetId: string;
  uploadUrl: string;
  cloudflareUid: string;
  provider: "CLOUDFLARE_STREAM" | "CLOUDFLARE_R2" | "LOCAL_DEV";
  requireSignedUrls: boolean;
  objectKey?: string;
  method?: "POST" | "PUT";
  headers?: Record<string, string>;
}

/**
 * Creates a pre-signed Direct Upload Session for videos.
 * Intelligent Hybrid Mode:
 * - If Cloudflare Stream is configured, requests a direct creator upload URL from Cloudflare.
 * - If not configured, transparently routes to the local development stream engine.
 * Records the asset in PostgreSQL `video_assets` table.
 */
export async function createDirectUploadSession(
  options: DirectUploadSessionOptions = {},
): Promise<DirectUploadSessionResult> {
  const requestedDuration = Math.round(options.durationSeconds ?? 0);
  const maxDurationSeconds = Math.max(
    options.maxDurationSeconds ?? 28800, // 8 hours default (up to 24h supported)
    requestedDuration > 0 ? requestedDuration + 3600 : 28800,
  );
  const expiryMinutes = options.expiryMinutes ?? 60;
  const expiry = new Date(Date.now() + expiryMinutes * 60 * 1000).toISOString();
  const filename = (options.filename || "video.mp4").trim();
  const fileSizeBytes = options.fileSizeBytes ?? 0;
  const mimeType = options.mimeType || "video/mp4";

  // Hybrid Mode: Cloudflare Stream
  if (cloudflareStreamConfigured) {
    const apiToken = env.CLOUDFLARE_STREAM_API_TOKEN || env.CLOUDFLARE_API_TOKEN;
    let response: Response;
    try {
      response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/stream/direct_upload`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            maxDurationSeconds,
            expiry,
            requireSignedURLs: true,
            meta: {
              name: filename,
              lessonId: options.lessonId || undefined,
              courseId: options.courseId || undefined,
            },
          }),
          signal: AbortSignal.timeout(12_000),
        },
      );
    } catch (err) {
      logger.error("cloudflare_stream.direct_upload_network_error", { error: String(err) });
      throw new MediaProviderError("STREAM_DIRECT_UPLOAD_REQUEST_FAILED");
    }

    if (!response.ok) {
      logger.error("cloudflare_stream.direct_upload_api_error", { status: response.status });
      throw new MediaProviderError("STREAM_DIRECT_UPLOAD_REQUEST_FAILED");
    }

    const data = (await response.json().catch(() => null)) as {
      success?: boolean;
      result?: { uploadURL?: string; uid?: string };
    } | null;

    if (!data?.success || !data.result?.uploadURL || !data.result?.uid) {
      throw new MediaProviderError("STREAM_DIRECT_UPLOAD_REQUEST_FAILED");
    }

    const cloudflareUid = data.result.uid;
    const uploadUrl = data.result.uploadURL;

    // Record asset in DB
    const [asset] = await db
      .insert(videoAssets)
      .values({
        lessonId: options.lessonId || null,
        courseId: options.courseId || null,
        provider: "CLOUDFLARE_STREAM",
        cloudflareUid,
        originalFilename: filename,
        fileSizeBytes,
        mimeType,
        durationSeconds: requestedDuration,
        status: "UPLOADING",
        encodingProgressPercent: 0,
        requireSignedUrls: true,
        uploadedByAdminId: options.adminId || null,
      })
      .returning();

    return {
      assetId: asset.id,
      uploadUrl,
      cloudflareUid,
      provider: "CLOUDFLARE_STREAM",
      requireSignedUrls: true,
    };
  }

  // Hybrid Mode 2: Cloudflare R2 / S3-compatible direct presigned PUT (MP4 up to 500 MB)
  if (
    env.STORAGE_PROVIDER === "s3-compatible" &&
    (mimeType === "video/mp4" || filename.toLowerCase().endsWith(".mp4")) &&
    fileSizeBytes > 0 &&
    fileSizeBytes <= 500 * 1024 * 1024
  ) {
    const putSession = await signedPutUploadUrl({
      category: "course",
      contentType: "video/mp4",
      contentLength: fileSizeBytes,
      staging: true,
    });
    const r2Uid = crypto.randomUUID().replace(/-/g, "");
    const [asset] = await db
      .insert(videoAssets)
      .values({
        lessonId: options.lessonId || null,
        courseId: options.courseId || null,
        provider: "CLOUDFLARE_R2",
        cloudflareUid: r2Uid,
        originalFilename: filename,
        fileSizeBytes,
        mimeType: "video/mp4",
        durationSeconds: requestedDuration,
        status: "UPLOADING",
        encodingProgressPercent: 0,
        playbackHlsUrl: putSession.objectKey,
        requireSignedUrls: true,
        uploadedByAdminId: options.adminId || null,
      })
      .returning();

    return {
      assetId: asset.id,
      uploadUrl: putSession.uploadUrl,
      cloudflareUid: r2Uid,
      objectKey: putSession.objectKey,
      method: "PUT",
      headers: putSession.headers,
      provider: "CLOUDFLARE_R2",
      requireSignedUrls: true,
    };
  }

  // Hybrid Fallback: Local / PostgreSQL Chunked Stream Engine
  const localMockUid = crypto.randomUUID().replace(/-/g, "");
  const [asset] = await db
    .insert(videoAssets)
    .values({
      lessonId: options.lessonId || null,
      courseId: options.courseId || null,
      provider: "LOCAL_DEV",
      cloudflareUid: localMockUid,
      originalFilename: filename,
      fileSizeBytes,
      mimeType,
      durationSeconds: requestedDuration,
      status: "UPLOADING",
      encodingProgressPercent: 0,
      requireSignedUrls: false,
      uploadedByAdminId: options.adminId || null,
    })
    .returning();

  return {
    assetId: asset.id,
    uploadUrl: "/api/storage/chunked-upload",
    cloudflareUid: localMockUid,
    provider: "LOCAL_DEV",
    requireSignedUrls: false,
  };
}

export const R2_UPLOAD_EXPIRY_MS = env.R2_UPLOAD_EXPIRY_MS;
export const R2_LATE_COMMIT_GRACE_MS = env.R2_LATE_COMMIT_GRACE_MS;
export const R2_LATE_RESWEEP_DELAY_MS = 5 * 60 * 1000;
export const R2_CLEANUP_LEASE_MS = env.R2_CLEANUP_LEASE_MS;
export const R2_CLEANUP_TIME_BUDGET_MS = env.R2_CLEANUP_TIME_BUDGET_MS;
export const R2_CLEANUP_DB_RESERVE_MS = env.R2_CLEANUP_DB_RESERVE_MS;
export const R2_CLEANUP_MAX_OPS_PER_RUN = env.R2_CLEANUP_MAX_OPS_PER_RUN;
export const R2_CLEANUP_DEFAULT_BATCH_SIZE = env.R2_CLEANUP_BATCH_SIZE;
export const R2_CLEANUP_MAX_LIST_PAGES_PER_ASSET = 2;
export const R2_CLEANUP_MAX_KEYS_PER_PAGE = 100;
export const R2_CLEANUP_MAX_DELETES_PER_ASSET = 50;

export type R2CompletionStorageOps = {
  headPrivateObjectMetadata: typeof headPrivateObjectMetadata;
  getPrivateObjectRange: typeof getPrivateObjectRange;
  copyPrivateObject: typeof copyPrivateObject;
  listPrivateObjectKeysByPrefix: typeof listPrivateObjectKeysByPrefix;
  listPrivateObjectKeysByPrefixBounded: typeof listPrivateObjectKeysByPrefixBounded;
  deletePrivateObject: typeof deletePrivateObject;
  signedMediaUrl: typeof signedMediaUrl;
};

const defaultR2CompletionStorageOps: R2CompletionStorageOps = {
  headPrivateObjectMetadata,
  getPrivateObjectRange,
  copyPrivateObject,
  listPrivateObjectKeysByPrefix,
  listPrivateObjectKeysByPrefixBounded,
  deletePrivateObject,
  signedMediaUrl,
};

function resolveR2StorageOps(overrides?: Partial<R2CompletionStorageOps>): R2CompletionStorageOps {
  const merged: R2CompletionStorageOps = {
    ...defaultR2CompletionStorageOps,
    ...overrides,
  };
  if (overrides?.listPrivateObjectKeysByPrefix && !overrides.listPrivateObjectKeysByPrefixBounded) {
    const customList = overrides.listPrivateObjectKeysByPrefix;
    merged.listPrivateObjectKeysByPrefixBounded = async (prefix) => ({
      keys: await customList(prefix),
      truncated: false,
      pagesListed: 1,
    });
  }
  return merged;
}

function isPreconditionFailedError(err: unknown): boolean {
  const status = (err as { $metadata?: { httpStatusCode?: number }; name?: string; Code?: string })?.$metadata
    ?.httpStatusCode;
  const name = (err as { name?: string })?.name;
  const code = (err as { Code?: string })?.Code;
  return status === 412 || name === "PreconditionFailed" || code === "PreconditionFailed";
}

function sanitizeCleanupError(err: unknown): string {
  if (err instanceof StorageTimeoutError) {
    return `STORAGE_TIMEOUT:${err.operation}`;
  }
  if (err instanceof DbBudgetTimeoutError) {
    return `DB_TIMEOUT:${err.operation}`;
  }
  const code = (err as { Code?: string; name?: string })?.Code ?? (err as { name?: string })?.name;
  const raw = code || (err instanceof Error ? err.message : String(err));
  const cleaned = raw.replace(/https?:\/\/\S+/gi, "[url]").replace(/\s+/g, " ").trim();
  return cleaned.slice(0, 120) || "CLEANUP_FAILED";
}

function derivePublishPrefix(stagingKey: string, cloudflareUid: string): string {
  const withoutStaging = stagingKey.startsWith("staging/") ? stagingKey.slice("staging/".length) : stagingKey;
  const base = withoutStaging.replace(/\.mp4$/i, "");
  return base ? `${base}/` : `course/published/${cloudflareUid}/`;
}

function resolvePublishCleanupContext(
  objectKey: string,
  cloudflareUid: string,
): { stagingCleanupKey: string; publishPrefix: string | null } {
  const attemptMatch = /^(.*)\/pub-[0-9a-f-]+\.mp4$/i.exec(objectKey);
  if (attemptMatch) {
    const base = attemptMatch[1];
    const stagingKey = base.startsWith("staging/") ? `${base}.mp4` : `staging/${base}.mp4`;
    return { stagingCleanupKey: stagingKey, publishPrefix: `${base}/` };
  }
  const stagingCleanupKey = objectKey.startsWith("staging/") ? objectKey : `staging/${objectKey}`;
  return {
    stagingCleanupKey,
    publishPrefix: stagingCleanupKey.startsWith("staging/") ? derivePublishPrefix(stagingCleanupKey, cloudflareUid) : null,
  };
}

async function verifyFinalObjectMetadataAndDuration(
  storage: Pick<R2CompletionStorageOps, "getPrivateObjectRange">,
  finalKey: string,
  finalMeta: { exists: boolean; contentLength: number },
  expectedFileSizeBytes: number,
): Promise<{ contentLength: number; durationSeconds: number }> {
  if (
    !finalMeta.exists ||
    finalMeta.contentLength <= 0 ||
    (expectedFileSizeBytes > 0 && finalMeta.contentLength !== expectedFileSizeBytes)
  ) {
    throw new MediaProviderError("UPLOAD_SIZE_MISMATCH");
  }
  const durationSeconds = await inspectRemoteMp4DurationSeconds({
    contentLength: finalMeta.contentLength,
    readRange: (start, end) => storage.getPrivateObjectRange(finalKey, start, end),
  });
  if (durationSeconds === null || durationSeconds <= 0) {
    throw new MediaProviderError("INVALID_VIDEO_METADATA");
  }
  return { contentLength: finalMeta.contentLength, durationSeconds };
}

async function cleanupStaleAssetPublishObjects(input: {
  assetId: string;
  storage: R2CompletionStorageOps;
  winningObjectKey: string | null;
  stagingCleanupKey: string | null;
  publishPrefix: string | null;
  extraKeys?: string[];
  maxListPages?: number;
  maxKeysPerPage?: number;
  maxDeletes?: number;
  remainingOps?: number;
  deadlineMs?: number;
}): Promise<{
  deletedKeys: string[];
  failedCount: number;
  lastError: string | null;
  truncated: boolean;
  opsUsed: number;
  budgetExhausted: boolean;
}> {
  const maxListPages = Math.min(20, Math.max(1, Math.trunc(input.maxListPages ?? R2_CLEANUP_MAX_LIST_PAGES_PER_ASSET)));
  const maxKeysPerPage = Math.min(1000, Math.max(1, Math.trunc(input.maxKeysPerPage ?? R2_CLEANUP_MAX_KEYS_PER_PAGE)));
  const maxDeletes = Math.min(200, Math.max(1, Math.trunc(input.maxDeletes ?? R2_CLEANUP_MAX_DELETES_PER_ASSET)));
  const remainingOps = Math.max(0, Math.trunc(input.remainingOps ?? Number.MAX_SAFE_INTEGER));

  const targets = new Set<string>();
  const addTarget = (key: string | null | undefined) => {
    if (!key) return;
    if (input.winningObjectKey && key === input.winningObjectKey) return;
    targets.add(key);
  };

  addTarget(input.stagingCleanupKey);
  for (const key of input.extraKeys ?? []) {
    addTarget(key);
  }

  let opsUsed = 0;
  let budgetExhausted = false;
  let listError: string | null = null;
  let listTimedOut = false;
  let listTruncated = false;

  if (input.publishPrefix) {
    if (opsUsed >= remainingOps || (input.deadlineMs !== undefined && Date.now() >= input.deadlineMs)) {
      budgetExhausted = true;
    } else {
      const allowedPages = Math.min(maxListPages, remainingOps - opsUsed);
      try {
        const listed = await input.storage.listPrivateObjectKeysByPrefixBounded(input.publishPrefix, {
          maxPages: allowedPages,
          maxKeysPerPage,
          deadlineMs: input.deadlineMs,
        });
        opsUsed += Math.max(1, listed.pagesListed ?? 1);
        listTruncated = listed.truncated || (listed.truncated && allowedPages < maxListPages);
        for (const key of listed.keys) {
          addTarget(key);
        }
      } catch (err) {
        opsUsed += 1;
        listError = sanitizeCleanupError(err);
        listTimedOut = err instanceof StorageTimeoutError || listError.startsWith("STORAGE_TIMEOUT:");
        logger.warn("r2_stale_prefix_list.failed", {
          assetId: input.assetId,
          prefix: input.publishPrefix,
          error: listError,
        });
      }
    }
  }

  const allTargets = Array.from(targets);
  const deleteTruncated = allTargets.length > maxDeletes;
  const boundedTargets = allTargets.slice(0, maxDeletes);

  const deletedKeys: string[] = [];
  let failedCount = 0;
  let lastDeleteError: string | null = null;

  if (!listTimedOut && !budgetExhausted) {
    for (const key of boundedTargets) {
      if (opsUsed >= remainingOps || (input.deadlineMs !== undefined && Date.now() >= input.deadlineMs)) {
        budgetExhausted = true;
        break;
      }
      opsUsed += 1;
      try {
        await input.storage.deletePrivateObject(key, { deadlineMs: input.deadlineMs });
        deletedKeys.push(key);
      } catch (err) {
        failedCount += 1;
        lastDeleteError = sanitizeCleanupError(err);
        logger.warn("r2_staging_cleanup.failed", {
          assetId: input.assetId,
          key,
          error: lastDeleteError,
        });
        if (err instanceof StorageTimeoutError || lastDeleteError.startsWith("STORAGE_TIMEOUT:")) {
          if (input.deadlineMs !== undefined && Date.now() >= input.deadlineMs) {
            budgetExhausted = true;
          }
          break;
        }
      }
    }
  }

  const unfinishedTargets =
    deletedKeys.length + failedCount < boundedTargets.length || listTimedOut || budgetExhausted;

  return {
    deletedKeys,
    failedCount: failedCount + (listError ? 1 : 0),
    lastError: listError ?? lastDeleteError,
    truncated: listTruncated || deleteTruncated || unfinishedTargets,
    opsUsed,
    budgetExhausted: budgetExhausted || (input.deadlineMs !== undefined && Date.now() >= input.deadlineMs),
  };
}

export interface CleanupR2AssetsOptions {
  now?: Date;
  expiryMs?: number;
  lateCommitGraceMs?: number;
  lateResweepDelayMs?: number;
  batchSize?: number;
  timeBudgetMs?: number;
  dbReserveMs?: number;
  maxStorageOperations?: number;
  leaseMs?: number;
  maxListPagesPerAsset?: number;
  maxKeysPerPage?: number;
  maxDeletesPerAsset?: number;
  storageOps?: Partial<R2CompletionStorageOps>;
}

export interface CleanupR2AssetsResult {
  claimedCount: number;
  expiredCount: number;
  readyProcessedCount: number;
  errorProcessedCount: number;
  deletedObjectCount: number;
  deletedKeys: string[];
  cleanedCount: number;
  retryScheduledCount: number;
  failedCount: number;
  dbTimeoutCount: number;
  truncatedAssetIds: string[];
  storageOperationsCount: number;
  budgetExhausted: boolean;
  elapsedMs: number;
}

/**
 * Budget-bounded lifecycle sweep for Cloudflare R2 video assets:
 * 1. Claims one due asset at a time (`LIMIT 1 FOR UPDATE SKIP LOCKED`) inside
 *    a deadline-bounded PG transaction (`withBoundedDbTransaction`: PG
 *    `statement_timeout` + `lock_timeout` + client socket eviction) with a
 *    short processing lease (`leaseMs`), never holding DB locks across S3 I/O
 *    and never stranding unstarted backlog rows behind expired leases.
 * 2. Reserves `dbReserveMs` of `timeBudgetMs` exclusively for final state
 *    persistence so storage work stops cleanly ahead of final DB commits.
 * 3. Expires abandoned `UPLOADING` assets older than `expiryMs` to `'ERROR'`
 *    (so late completion attempts fail with `UPLOAD_EXPIRED` / HTTP 410).
 * 4. If final state persistence fails or times out, never reports `'CLEANED'`
 *    and relies on the committed Claim TX `'RETRY'` lease for recovery.
 */
export async function cleanupR2AbandonedAndStaleAssets(
  options: CleanupR2AssetsOptions = {},
): Promise<CleanupR2AssetsResult> {
  const startedAtMs = Date.now();
  const storage = resolveR2StorageOps(options.storageOps);
  const now = options.now ?? new Date(startedAtMs);
  const expiryMs = Math.min(7 * 86_400_000, Math.max(60_000, Math.trunc(options.expiryMs ?? env.R2_UPLOAD_EXPIRY_MS)));
  const lateCommitGraceMs = Math.min(
    86_400_000,
    Math.max(0, Math.trunc(options.lateCommitGraceMs ?? env.R2_LATE_COMMIT_GRACE_MS)),
  );
  const lateResweepDelayMs = Math.min(
    3_600_000,
    Math.max(5_000, Math.trunc(options.lateResweepDelayMs ?? R2_LATE_RESWEEP_DELAY_MS)),
  );
  const batchSize = Math.min(50, Math.max(1, Math.trunc(options.batchSize ?? env.R2_CLEANUP_BATCH_SIZE)));
  const timeBudgetMs = Math.min(
    120_000,
    Math.max(200, Math.trunc(options.timeBudgetMs ?? env.R2_CLEANUP_TIME_BUDGET_MS)),
  );
  const maxDbReserve = Math.max(50, Math.floor(timeBudgetMs * 0.4));
  const dbReserveMs = Math.min(
    maxDbReserve,
    Math.max(50, Math.trunc(options.dbReserveMs ?? env.R2_CLEANUP_DB_RESERVE_MS)),
  );
  const maxStorageOperations = Math.min(
    200,
    Math.max(1, Math.trunc(options.maxStorageOperations ?? env.R2_CLEANUP_MAX_OPS_PER_RUN)),
  );
  const leaseMs = Math.min(
    1_800_000,
    Math.max(1_000, Math.trunc(options.leaseMs ?? Math.max(env.R2_CLEANUP_LEASE_MS, timeBudgetMs * 2))),
  );
  const maxListPagesPerAsset = Math.min(
    20,
    Math.max(1, Math.trunc(options.maxListPagesPerAsset ?? R2_CLEANUP_MAX_LIST_PAGES_PER_ASSET)),
  );
  const maxKeysPerPage = Math.min(
    1000,
    Math.max(1, Math.trunc(options.maxKeysPerPage ?? R2_CLEANUP_MAX_KEYS_PER_PAGE)),
  );
  const maxDeletesPerAsset = Math.min(
    200,
    Math.max(1, Math.trunc(options.maxDeletesPerAsset ?? R2_CLEANUP_MAX_DELETES_PER_ASSET)),
  );

  const totalDeadlineMs = startedAtMs + timeBudgetMs;
  const storageDeadlineMs = totalDeadlineMs - dbReserveMs;
  const staleBefore = new Date(now.getTime() - expiryMs);
  const leaseUntil = new Date(now.getTime() + leaseMs);

  const result: CleanupR2AssetsResult = {
    claimedCount: 0,
    expiredCount: 0,
    readyProcessedCount: 0,
    errorProcessedCount: 0,
    deletedObjectCount: 0,
    deletedKeys: [],
    cleanedCount: 0,
    retryScheduledCount: 0,
    failedCount: 0,
    dbTimeoutCount: 0,
    truncatedAssetIds: [],
    storageOperationsCount: 0,
    budgetExhausted: false,
    elapsedMs: 0,
  };

  const seenAssetIds: string[] = [];

  while (result.claimedCount < batchSize) {
    const remainingForStorageMs = storageDeadlineMs - Date.now();
    const remainingTotalMs = totalDeadlineMs - Date.now();
    const minClaimStorageMs = Math.min(50, Math.floor(timeBudgetMs * 0.05));
    if (
      result.storageOperationsCount >= maxStorageOperations ||
      (result.claimedCount > 0 && remainingForStorageMs <= minClaimStorageMs) ||
      remainingForStorageMs <= 0 ||
      remainingTotalMs <= dbReserveMs
    ) {
      result.budgetExhausted = true;
      break;
    }

    const claimTimeoutMs = Math.max(25, Math.min(dbReserveMs, remainingForStorageMs));
    let claimedItem: {
      id: string;
      cloudflareUid: string;
      status: "READY" | "ERROR";
      wasExpired: boolean;
      playbackHlsUrl: string;
      storageCleanupAttempts: number;
      referenceTime: Date;
    } | null = null;

    try {
      claimedItem = await withBoundedDbTransaction(
        { operation: "r2_cleanup_claim", timeoutMs: claimTimeoutMs },
        async (tx) => {
          const [row] = await tx
            .select({
              id: videoAssets.id,
              cloudflareUid: videoAssets.cloudflareUid,
              status: videoAssets.status,
              playbackHlsUrl: videoAssets.playbackHlsUrl,
              storageCleanupAttempts: videoAssets.storageCleanupAttempts,
              storageCleanedAt: videoAssets.storageCleanedAt,
              updatedAt: videoAssets.updatedAt,
            })
            .from(videoAssets)
            .where(
              and(
                eq(videoAssets.provider, "CLOUDFLARE_R2"),
                isNotNull(videoAssets.playbackHlsUrl),
                seenAssetIds.length > 0 ? notInArray(videoAssets.id, seenAssetIds) : undefined,
                or(
                  and(eq(videoAssets.status, "UPLOADING"), lt(videoAssets.updatedAt, staleBefore)),
                  and(
                    inArray(videoAssets.status, ["READY", "ERROR"]),
                    or(
                      eq(videoAssets.storageCleanupStatus, "PENDING"),
                      and(
                        eq(videoAssets.storageCleanupStatus, "RETRY"),
                        or(
                          isNull(videoAssets.storageCleanupNextRetryAt),
                          lte(videoAssets.storageCleanupNextRetryAt, now),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            )
            .orderBy(asc(videoAssets.updatedAt), asc(videoAssets.id))
            .limit(1)
            .for("update", { skipLocked: true });

          if (!row || !row.playbackHlsUrl) return null;

          if (row.status === "UPLOADING") {
            await tx
              .update(videoAssets)
              .set({
                status: "ERROR",
                encodingProgressPercent: 0,
                storageCleanupStatus: "RETRY",
                storageCleanupNextRetryAt: leaseUntil,
                updatedAt: now,
              })
              .where(eq(videoAssets.id, row.id));
            return {
              id: row.id,
              cloudflareUid: row.cloudflareUid,
              status: "ERROR" as const,
              wasExpired: true,
              playbackHlsUrl: row.playbackHlsUrl,
              storageCleanupAttempts: row.storageCleanupAttempts,
              referenceTime: now,
            };
          }

          if (row.status === "READY" || row.status === "ERROR") {
            await tx
              .update(videoAssets)
              .set({
                storageCleanupStatus: "RETRY",
                storageCleanupNextRetryAt: leaseUntil,
              })
              .where(eq(videoAssets.id, row.id));
            return {
              id: row.id,
              cloudflareUid: row.cloudflareUid,
              status: row.status,
              wasExpired: false,
              playbackHlsUrl: row.playbackHlsUrl,
              storageCleanupAttempts: row.storageCleanupAttempts,
              referenceTime: row.updatedAt,
            };
          }

          return null;
        },
      );
    } catch (err) {
      if (err instanceof DbBudgetTimeoutError) {
        result.dbTimeoutCount += 1;
        result.budgetExhausted = true;
        logger.warn("r2_cleanup_claim.timeout", { error: sanitizeCleanupError(err) });
      } else {
        result.failedCount += 1;
        logger.warn("r2_cleanup_claim.failed", { error: sanitizeCleanupError(err) });
      }
      break;
    }

    if (!claimedItem) break;

    seenAssetIds.push(claimedItem.id);
    result.claimedCount += 1;
    if (claimedItem.wasExpired) result.expiredCount += 1;
    if (claimedItem.status === "READY") result.readyProcessedCount += 1;
    else result.errorProcessedCount += 1;

    const cleanup = resolvePublishCleanupContext(claimedItem.playbackHlsUrl, claimedItem.cloudflareUid);
    const winningObjectKey = claimedItem.status === "READY" ? claimedItem.playbackHlsUrl : null;
    const sweep = await cleanupStaleAssetPublishObjects({
      assetId: claimedItem.id,
      storage,
      winningObjectKey,
      stagingCleanupKey: cleanup.stagingCleanupKey,
      publishPrefix: cleanup.publishPrefix,
      extraKeys: winningObjectKey === null ? [claimedItem.playbackHlsUrl] : undefined,
      maxListPages: maxListPagesPerAsset,
      maxKeysPerPage,
      maxDeletes: maxDeletesPerAsset,
      remainingOps: maxStorageOperations - result.storageOperationsCount,
      deadlineMs: storageDeadlineMs,
    });

    result.storageOperationsCount += sweep.opsUsed;
    result.deletedObjectCount += sweep.deletedKeys.length;
    result.deletedKeys.push(...sweep.deletedKeys);
    if (sweep.truncated) {
      result.truncatedAssetIds.push(claimedItem.id);
    }
    if (sweep.budgetExhausted) {
      result.budgetExhausted = true;
    }

    const outcomeTimeoutMs = Math.max(25, Math.min(dbReserveMs, totalDeadlineMs - Date.now()));
    let outcomeType: "failed" | "retry" | "cleaned";
    let outcomeUpdate: Record<string, unknown>;

    if (sweep.failedCount > 0) {
      const nextAttempts = claimedItem.storageCleanupAttempts + 1;
      const backoffMs = Math.min(60 * 60 * 1000, 60_000 * 2 ** Math.min(nextAttempts - 1, 6));
      outcomeType = "failed";
      outcomeUpdate = {
        storageCleanupStatus: "RETRY",
        storageCleanupAttempts: nextAttempts,
        storageCleanupLastError: sweep.lastError ?? "CLEANUP_FAILED",
        storageCleanupNextRetryAt: new Date(now.getTime() + backoffMs),
        ...(sweep.deletedKeys.length > 0 ? { storageCleanedAt: now } : {}),
      };
    } else if (sweep.truncated || sweep.budgetExhausted) {
      outcomeType = "retry";
      outcomeUpdate = {
        storageCleanupStatus: "RETRY",
        storageCleanupLastError: null,
        storageCleanupNextRetryAt: now,
        ...(sweep.deletedKeys.length > 0 ? { storageCleanedAt: now } : {}),
      };
    } else {
      const ageMs = Math.max(0, now.getTime() - claimedItem.referenceTime.getTime());
      if (ageMs < lateCommitGraceMs) {
        outcomeType = "retry";
        outcomeUpdate = {
          storageCleanupStatus: "RETRY",
          storageCleanupLastError: null,
          storageCleanupNextRetryAt: new Date(now.getTime() + lateResweepDelayMs),
          ...(sweep.deletedKeys.length > 0 ? { storageCleanedAt: now } : {}),
        };
      } else {
        outcomeType = "cleaned";
        outcomeUpdate = {
          storageCleanupStatus: "CLEANED",
          storageCleanupLastError: null,
          storageCleanupNextRetryAt: null,
          storageCleanedAt: now,
        };
      }
    }

    try {
      await withBoundedDbTransaction(
        { operation: "r2_cleanup_outcome", timeoutMs: outcomeTimeoutMs },
        async (tx) => {
          await tx
            .update(videoAssets)
            .set(outcomeUpdate)
            .where(and(eq(videoAssets.id, claimedItem.id), eq(videoAssets.status, claimedItem.status)));
        },
      );
    } catch (err) {
      // Claim TX already persisted storageCleanupStatus='RETRY' with nextRetryAt=leaseUntil.
      // Never mark/report CLEANED when final persistence fails; let lease recovery handle retry.
      result.failedCount += 1;
      if (err instanceof DbBudgetTimeoutError) {
        result.dbTimeoutCount += 1;
        result.budgetExhausted = true;
        logger.warn("r2_cleanup_outcome.timeout", {
          assetId: claimedItem.id,
          error: sanitizeCleanupError(err),
        });
        break;
      }
      logger.warn("r2_cleanup_outcome.failed", {
        assetId: claimedItem.id,
        error: sanitizeCleanupError(err),
      });
      if (totalDeadlineMs - Date.now() <= minClaimStorageMs) {
        result.budgetExhausted = true;
        break;
      }
      continue;
    }

    if (outcomeType === "failed") {
      result.failedCount += 1;
      result.retryScheduledCount += 1;
    } else if (outcomeType === "retry") {
      result.retryScheduledCount += 1;
      if (sweep.budgetExhausted) break;
    } else {
      result.cleanedCount += 1;
    }
  }

  result.elapsedMs = Date.now() - startedAtMs;
  return result;
}

/**
 * Sweeps orphaned publish-attempt or staging objects for a single READY or ERROR
 * asset (for targeted cleanup calls and regression verification). Never modifies
 * or deletes an active UPLOADING/PROCESSING asset or a READY winning key.
 */
export async function sweepStaleR2PublishObjects(input: {
  assetId: string;
  storageOps?: Partial<R2CompletionStorageOps>;
}): Promise<{ deletedKeys: string[] }> {
  const storage = resolveR2StorageOps(input.storageOps);
  const [asset] = await db
    .select()
    .from(videoAssets)
    .where(and(eq(videoAssets.id, input.assetId), eq(videoAssets.provider, "CLOUDFLARE_R2")))
    .limit(1);
  if (!asset || !asset.playbackHlsUrl || (asset.status !== "READY" && asset.status !== "ERROR")) {
    return { deletedKeys: [] };
  }
  const winningObjectKey = asset.status === "READY" ? asset.playbackHlsUrl : null;
  const cleanup = resolvePublishCleanupContext(asset.playbackHlsUrl, asset.cloudflareUid);
  const sweep = await cleanupStaleAssetPublishObjects({
    assetId: asset.id,
    storage,
    winningObjectKey,
    stagingCleanupKey: cleanup.stagingCleanupKey,
    publishPrefix: cleanup.publishPrefix,
    extraKeys: winningObjectKey === null ? [asset.playbackHlsUrl] : undefined,
  });
  return { deletedKeys: sweep.deletedKeys };
}

/**
 * Verifies a direct-to-R2 video upload in staging storage while holding a
 * per-asset PostgreSQL FOR UPDATE row lock before any storage inspection or
 * publish copy. Each publish attempt copies to a fresh unique immutable key so
 * delayed remote CopyObject commits cannot overwrite a winning object on retry
 * and only the PostgreSQL-committed key is ever served to learners.
 */
export async function completeR2VideoUpload(input: {
  assetId: string;
  adminId?: string;
  durationSeconds?: number;
  storageOps?: Partial<R2CompletionStorageOps>;
}) {
  const storage = resolveR2StorageOps(input.storageOps);

  let attemptedFinalKey: string | null = null;
  let txResult: {
    objectKey: string;
    uid: string;
    durationSeconds: number;
    stagingCleanupKey: string;
    publishPrefix: string | null;
    idempotentReplay: boolean;
  };
  try {
    txResult = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(videoAssets)
        .where(and(eq(videoAssets.id, input.assetId), eq(videoAssets.provider, "CLOUDFLARE_R2")))
        .limit(1)
        .for("update");

      if (!locked || !locked.playbackHlsUrl) {
        throw new MediaProviderError("ASSET_NOT_FOUND");
      }
      if (locked.uploadedByAdminId && input.adminId && locked.uploadedByAdminId !== input.adminId) {
        throw new MediaProviderError("FORBIDDEN");
      }

      if (locked.status === "ERROR") {
        throw new MediaProviderError("UPLOAD_EXPIRED");
      }
      if (locked.status === "PROCESSING") {
        throw new MediaProviderError("VIDEO_PROCESSING");
      }

      if (locked.status === "READY") {
        const immutableKey = locked.playbackHlsUrl;
        const cleanup = resolvePublishCleanupContext(immutableKey, locked.cloudflareUid);
        return {
          objectKey: immutableKey,
          uid: locked.cloudflareUid,
          durationSeconds: locked.durationSeconds,
          stagingCleanupKey: cleanup.stagingCleanupKey,
          publishPrefix: cleanup.publishPrefix,
          idempotentReplay: true,
        };
      }

      const stagingKey = locked.playbackHlsUrl;
      const publishPrefix = derivePublishPrefix(stagingKey, locked.cloudflareUid);
      const finalKey = `${publishPrefix}pub-${crypto.randomUUID()}.mp4`;
      attemptedFinalKey = finalKey;

      const stagingMeta = await storage.headPrivateObjectMetadata(stagingKey);
      if (!stagingMeta.exists) {
        throw new MediaProviderError("R2_OBJECT_NOT_FOUND");
      }
      if (
        stagingMeta.contentLength <= 0 ||
        (locked.fileSizeBytes > 0 && stagingMeta.contentLength !== locked.fileSizeBytes)
      ) {
        throw new MediaProviderError("UPLOAD_SIZE_MISMATCH");
      }

      const stagingDuration = await inspectRemoteMp4DurationSeconds({
        contentLength: stagingMeta.contentLength,
        readRange: (start, end) => storage.getPrivateObjectRange(stagingKey, start, end),
      });
      if (stagingDuration === null || stagingDuration <= 0) {
        throw new MediaProviderError("INVALID_VIDEO_METADATA");
      }

      try {
        await storage.copyPrivateObject(stagingKey, finalKey, {
          sourceIfMatch: stagingMeta.etag,
        });
      } catch (err) {
        if (isPreconditionFailedError(err)) {
          throw new MediaProviderError("STAGING_OBJECT_MODIFIED");
        }
        throw err;
      }

      const publishedMeta = await storage.headPrivateObjectMetadata(finalKey);
      const verified = await verifyFinalObjectMetadataAndDuration(
        storage,
        finalKey,
        publishedMeta,
        locked.fileSizeBytes,
      );

      const completedAt = new Date();
      await tx
        .update(videoAssets)
        .set({
          status: "READY",
          encodingProgressPercent: 100,
          durationSeconds: verified.durationSeconds,
          fileSizeBytes: verified.contentLength,
          playbackHlsUrl: finalKey,
          storageCleanupStatus: "RETRY",
          storageCleanupAttempts: 0,
          storageCleanupLastError: null,
          storageCleanupNextRetryAt: new Date(completedAt.getTime() + R2_LATE_RESWEEP_DELAY_MS),
          storageCleanedAt: null,
          updatedAt: completedAt,
        })
        .where(eq(videoAssets.id, locked.id));

      if (locked.lessonId) {
        await tx
          .update(videoAssets)
          .set({ lessonId: null, updatedAt: completedAt })
          .where(and(eq(videoAssets.lessonId, locked.lessonId), ne(videoAssets.id, locked.id)));

        await tx
          .update(lessons)
          .set({
            mediaProvider: "internal",
            videoUrl: finalKey,
            mediaRef: locked.cloudflareUid,
            durationSeconds: verified.durationSeconds,
          })
          .where(eq(lessons.id, locked.lessonId));
      }

      return {
        objectKey: finalKey,
        durationSeconds: verified.durationSeconds,
        uid: locked.cloudflareUid,
        stagingCleanupKey: stagingKey,
        publishPrefix,
        idempotentReplay: false,
      };
    });
  } catch (err) {
    if (attemptedFinalKey) {
      await storage.deletePrivateObject(attemptedFinalKey).catch(() => undefined);
    }
    if (err instanceof StorageTimeoutError) {
      throw new MediaProviderError("STORAGE_TIMEOUT", { cause: err });
    }
    throw err;
  }

  const immediateSweep = await cleanupStaleAssetPublishObjects({
    assetId: input.assetId,
    storage,
    winningObjectKey: txResult.objectKey,
    stagingCleanupKey: txResult.stagingCleanupKey,
    publishPrefix: txResult.publishPrefix,
  });

  if (!txResult.idempotentReplay) {
    if (immediateSweep.failedCount > 0 || immediateSweep.truncated) {
      await db
        .update(videoAssets)
        .set({
          storageCleanupStatus: "RETRY",
          storageCleanupAttempts: immediateSweep.failedCount > 0 ? 1 : 0,
          storageCleanupLastError: immediateSweep.lastError,
          storageCleanupNextRetryAt: new Date(Date.now() + 60_000),
          ...(immediateSweep.deletedKeys.length > 0 ? { storageCleanedAt: new Date() } : {}),
        })
        .where(and(eq(videoAssets.id, input.assetId), eq(videoAssets.status, "READY")))
        .catch(() => undefined);
    } else if (immediateSweep.deletedKeys.length > 0) {
      await db
        .update(videoAssets)
        .set({
          storageCleanedAt: new Date(),
        })
        .where(and(eq(videoAssets.id, input.assetId), eq(videoAssets.status, "READY")))
        .catch(() => undefined);
    }
  }

  const previewUrl = await storage.signedMediaUrl(txResult.objectKey).catch(() => null);
  return {
    objectKey: txResult.objectKey,
    uid: txResult.uid,
    durationSeconds: txResult.durationSeconds,
    previewUrl,
    ...(txResult.idempotentReplay ? { idempotentReplay: true } : {}),
  };
}

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function findReadyVideoAssetInTx(
  tx: DbTransaction,
  input: {
    adminId: string;
    lessonId?: string | null;
    mediaProvider: string;
    videoUrl?: string | null;
    mediaRef?: string | null;
  },
): Promise<VideoAssetRow | null> {
  const mediaMatch =
    input.mediaProvider === "cloudflare_stream" && input.mediaRef
      ? eq(videoAssets.cloudflareUid, input.mediaRef)
      : input.mediaProvider === "internal" && input.videoUrl
        ? eq(videoAssets.playbackHlsUrl, input.videoUrl)
        : null;
  if (!mediaMatch) return null;

  const lessonOwnership = input.lessonId
    ? or(isNull(videoAssets.lessonId), eq(videoAssets.lessonId, input.lessonId))
    : isNull(videoAssets.lessonId);

  const [asset] = await tx
    .select()
    .from(videoAssets)
    .where(
      and(
        mediaMatch,
        eq(videoAssets.status, "READY"),
        or(isNull(videoAssets.uploadedByAdminId), eq(videoAssets.uploadedByAdminId, input.adminId)),
        lessonOwnership,
      ),
    )
    .orderBy(desc(videoAssets.updatedAt))
    .limit(1);

  return asset ?? null;
}

export async function linkLessonVideoAssetInTx(
  tx: DbTransaction,
  input: {
    lessonId: string;
    courseId: string;
    matchedAssetId: string | null;
    unlinkPrevious: boolean;
  },
) {
  if (input.unlinkPrevious) {
    await tx
      .update(videoAssets)
      .set({ lessonId: null, updatedAt: new Date() })
      .where(
        input.matchedAssetId
          ? and(eq(videoAssets.lessonId, input.lessonId), ne(videoAssets.id, input.matchedAssetId))
          : eq(videoAssets.lessonId, input.lessonId),
      );
  }
  if (input.matchedAssetId) {
    await tx
      .update(videoAssets)
      .set({ lessonId: input.lessonId, courseId: input.courseId, updatedAt: new Date() })
      .where(eq(videoAssets.id, input.matchedAssetId));
  }
}

/**
 * Synchronizes and updates the video asset status from Cloudflare Stream or local engine.
 * Automatically updates PostgreSQL database and attaches the video UID & duration to the lesson.
 */
export async function syncVideoAssetStatus(identifier: { assetId?: string; cloudflareUid?: string }) {
  let asset: VideoAssetRow | undefined;
  if (identifier.assetId) {
    const rows = await db.select().from(videoAssets).where(eq(videoAssets.id, identifier.assetId)).limit(1);
    asset = rows[0];
  } else if (identifier.cloudflareUid) {
    const rows = await db.select().from(videoAssets).where(eq(videoAssets.cloudflareUid, identifier.cloudflareUid)).limit(1);
    asset = rows[0];
  }

  if (!asset) {
    throw new MediaProviderError("ASSET_NOT_FOUND");
  }

  // If already marked READY and has duration, return cached state
  if (asset.status === "READY" && asset.durationSeconds > 0) {
    return {
      asset,
      isReady: true,
      progressPercent: 100,
      durationSeconds: asset.durationSeconds,
      thumbnailUrl: asset.thumbnailUrl,
      playbackHlsUrl: asset.playbackHlsUrl,
    };
  }

  // CLOUDFLARE STREAM POLLING
  if (asset.provider === "CLOUDFLARE_STREAM" && cloudflareStreamConfigured) {
    const apiToken = env.CLOUDFLARE_STREAM_API_TOKEN || env.CLOUDFLARE_API_TOKEN;
    try {
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/stream/${asset.cloudflareUid}`,
        {
          headers: { Authorization: `Bearer ${apiToken}` },
          signal: AbortSignal.timeout(10_000),
        },
      );

      if (response.ok) {
        const payload = (await response.json()) as {
          success?: boolean;
          result?: {
            status?: { state?: string; pctComplete?: string; errorReasonCode?: string };
            duration?: number;
            thumbnail?: string;
            playback?: { hls?: string; dash?: string };
          };
        };

        if (payload.success && payload.result) {
          const res = payload.result;
          const state = res.status?.state;

          const progress = res.status?.pctComplete === undefined ? null : Number(res.status.pctComplete);
          if (state === "ready" && (progress === null || progress >= 100) && (res.duration ?? 0) > 0) {
            const duration = Math.max(1, Math.round(res.duration ?? 0));
            const customerCode = env.CLOUDFLARE_STREAM_CUSTOMER_CODE || "customer";
            const thumbnail =
              res.thumbnail ||
              `https://customer-${customerCode}.cloudflarestream.com/${asset.cloudflareUid}/thumbnails/thumbnail.jpg`;
            const hls =
              res.playback?.hls ||
              `https://customer-${customerCode}.cloudflarestream.com/${asset.cloudflareUid}/manifest/video.m3u8`;
            const dash =
              res.playback?.dash ||
              `https://customer-${customerCode}.cloudflarestream.com/${asset.cloudflareUid}/manifest/video.mpd`;

            const [updatedAsset] = await db
              .update(videoAssets)
              .set({
                status: "READY",
                encodingProgressPercent: 100,
                durationSeconds: duration,
                thumbnailUrl: thumbnail,
                playbackHlsUrl: hls,
                playbackDashUrl: dash,
                updatedAt: new Date(),
              })
              .where(eq(videoAssets.id, asset.id))
              .returning();

            return {
              asset: updatedAsset,
              isReady: true,
              progressPercent: 100,
              durationSeconds: duration,
              thumbnailUrl: thumbnail,
              playbackHlsUrl: hls,
            };
          }

          if (state === "inprogress" || state === "queued" || state === "ready") {
            const pct = Math.min(99, Math.max(5, Math.round(Number(res.status?.pctComplete) || 50)));
            const [updatedAsset] = await db
              .update(videoAssets)
              .set({
                status: "PROCESSING",
                encodingProgressPercent: pct,
                updatedAt: new Date(),
              })
              .where(eq(videoAssets.id, asset.id))
              .returning();

            return {
              asset: updatedAsset,
              isReady: false,
              progressPercent: pct,
              durationSeconds: 0,
              thumbnailUrl: null,
              playbackHlsUrl: null,
            };
          }

          if (state === "error") {
            const [updatedAsset] = await db
              .update(videoAssets)
              .set({
                status: "ERROR",
                updatedAt: new Date(),
              })
              .where(eq(videoAssets.id, asset.id))
              .returning();

            return {
              asset: updatedAsset,
              isReady: false,
              progressPercent: 0,
              durationSeconds: 0,
              thumbnailUrl: null,
              playbackHlsUrl: null,
            };
          }
        }
      }
    } catch (err) {
      logger.warn("cloudflare_stream.sync_status_polling_failed", { error: String(err) });
    }
  }

  return {
    asset,
    isReady: asset.status === "READY",
    progressPercent: asset.encodingProgressPercent,
    durationSeconds: asset.durationSeconds,
    thumbnailUrl: asset.thumbnailUrl,
    playbackHlsUrl: asset.playbackHlsUrl,
  };
}

/**
 * Generates a signed playback token for a Cloudflare Stream video.
 * Validates against Cloudflare signing key or delegates to Cloudflare /token endpoint.
 * In local dev mode, generates a valid local playback token.
 */
export async function generateSignedPlaybackToken(
  cloudflareUid: string,
  viewerUserId: string,
  expiresInSeconds = 7200,
) {
  if (!isValidStreamUid(cloudflareUid)) {
    throw new MediaProviderError("INVALID_STREAM_UID");
  }

  // If Cloudflare Stream is configured:
  if (cloudflareStreamConfigured) {
    const customerCode = env.CLOUDFLARE_STREAM_CUSTOMER_CODE || "customer";
    const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;

    // Method A: If private RSA signing key is provided in .env
    if (env.CLOUDFLARE_STREAM_SIGNING_KEY_PEM && env.CLOUDFLARE_STREAM_SIGNING_KEY_ID) {
      try {
        const header = {
          alg: "RS256",
          kid: env.CLOUDFLARE_STREAM_SIGNING_KEY_ID,
        };
        const payload = {
          sub: cloudflareUid,
          kid: env.CLOUDFLARE_STREAM_SIGNING_KEY_ID,
          exp,
          nbf: Math.floor(Date.now() / 1000) - 30,
          downloadable: false,
          user: viewerUserId,
        };

        const b64Url = (obj: object) =>
          Buffer.from(JSON.stringify(obj)).toString("base64url");
        const unsignedToken = `${b64Url(header)}.${b64Url(payload)}`;

        const signer = crypto.createSign("RSA-SHA256");
        signer.update(unsignedToken);
        const signature = signer.sign(env.CLOUDFLARE_STREAM_SIGNING_KEY_PEM, "base64url");
        const token = `${unsignedToken}.${signature}`;

        return {
          provider: "cloudflare_stream" as const,
          token,
          iframeUrl: `https://customer-${customerCode}.cloudflarestream.com/${token}/iframe`,
          hlsUrl: `https://customer-${customerCode}.cloudflarestream.com/${token}/manifest/video.m3u8`,
          expiresAt: new Date(exp * 1000).toISOString(),
        };
      } catch (err) {
        logger.warn("cloudflare_stream.local_jwt_sign_failed_falling_back_to_api", { error: String(err) });
      }
    }

    // Method B: Cloudflare Token API delegation
    const apiToken = env.CLOUDFLARE_STREAM_API_TOKEN || env.CLOUDFLARE_API_TOKEN;
    let response: Response;
    try {
      response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/stream/${cloudflareUid}/token`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ exp }),
          signal: AbortSignal.timeout(10_000),
        },
      );
    } catch {
      throw new MediaProviderError("STREAM_TOKEN_REQUEST_FAILED");
    }

    if (!response.ok) throw new MediaProviderError("STREAM_TOKEN_REQUEST_FAILED");

    const data = (await response.json().catch(() => null)) as {
      success?: boolean;
      result?: { token?: string };
    } | null;

    if (!data?.success || !data.result?.token) {
      throw new MediaProviderError("STREAM_TOKEN_REQUEST_FAILED");
    }

    return {
      provider: "cloudflare_stream" as const,
      token: data.result.token,
      iframeUrl: `https://customer-${customerCode}.cloudflarestream.com/${data.result.token}/iframe`,
      hlsUrl: `https://customer-${customerCode}.cloudflarestream.com/${data.result.token}/manifest/video.m3u8`,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }

  throw new MediaConfigurationError("Cloudflare Stream is not configured");
}

/**
 * Backward-compatible helper for getStreamPlayback
 */
export async function getStreamPlayback(videoUid: string) {
  if (!cloudflareStreamConfigured) throw new MediaConfigurationError("Cloudflare Stream is not configured");
  return generateSignedPlaybackToken(videoUid, "learner", env.STORAGE_MEDIA_URL_TTL_SECONDS);
}

/**
 * Backward-compatible helper for createStreamDirectUpload
 */
export async function createStreamDirectUpload(options?: { maxDurationSeconds?: number; expiryMinutes?: number }) {
  const session = await createDirectUploadSession(options);
  return {
    uploadUrl: session.uploadUrl,
    uid: session.cloudflareUid,
  };
}

/**
 * Verifies the HMAC-SHA256 signature sent by Cloudflare Stream webhooks.
 * Header format: Webhook-Signature: time=123456789,sig1=abcdef...
 */
export function verifyStreamWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret?: string,
): boolean {
  const webhookSecret = secret || env.CLOUDFLARE_STREAM_WEBHOOK_SECRET;
  if (!webhookSecret || !signatureHeader) return false;

  const parts = signatureHeader.split(",");
  let time = "";
  let sig1 = "";

  for (const part of parts) {
    const [k, v] = part.trim().split("=");
    if (k === "time") time = v;
    if (k === "sig1") sig1 = v;
  }

  if (!time || !sig1) return false;

  // Cloudflare signature is HMAC-SHA256 of `${time}.${rawBody}`
  const expectedSignature = crypto
    .createHmac("sha256", webhookSecret)
    .update(`${time}.${rawBody}`)
    .digest("hex");

  const sigBuffer = Buffer.from(sig1, "hex");
  const expectedBuffer = Buffer.from(expectedSignature, "hex");

  if (sigBuffer.length !== expectedBuffer.length) return false;
  return crypto.timingSafeEqual(sigBuffer, expectedBuffer);
}
