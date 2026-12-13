/**
 * Integration tests for Phase 09 R2 abandoned-upload expiry & stale-object
 * cleanup:
 * - Preserves recent valid UPLOADING assets inside the 6h expiry window.
 * - Expires abandoned UPLOADING assets to ERROR, deletes staging + orphan keys,
 *   and causes late completeR2VideoUpload calls to fail cleanly with UPLOAD_EXPIRED.
 * - Preserves READY database-selected winning objects & lessons.videoUrl while
 *   sweeping sibling and staging objects, with idempotent repeated sweeps.
 * - Catches and deletes late delayed CopyObject commits arriving inside the 30m
 *   grace window before marking cleanup CLEANED.
 * - Skips active completions holding PostgreSQL FOR UPDATE row locks safely.
 * - Enforces bounded batches, bounded ListObjectsV2 pagination, bounded deletes,
 *   and retry backoff on transient LIST / DELETE failures.
 * - Verifies protected GET /api/cron/media-cleanup (401 unauth, 200 Bearer).
 */
import http from "node:http";
import crypto from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "pg";

const dbUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

function makeBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  return out;
}

function makeMvhdV0(timescale: number, duration: number): Uint8Array {
  const payload = new Uint8Array(24);
  const view = new DataView(payload.buffer);
  payload[0] = 0;
  view.setUint32(12, timescale, false);
  view.setUint32(16, duration, false);
  return makeBox("mvhd", payload);
}

function makeSyntheticMp4(durationSeconds: number, markerByte = 0x11): Buffer {
  const timescale = 1000;
  const ftyp = makeBox("ftyp", Buffer.from("isom\0\0\x02\0isom"));
  const moov = makeBox("moov", makeMvhdV0(timescale, durationSeconds * timescale));
  const mdat = makeBox("mdat", new Uint8Array(256).fill(markerByte));
  return Buffer.concat([ftyp, moov, mdat]);
}

function startPaginatedS3Stub() {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const authHeader = req.headers.authorization || "";
    const sigQuery = reqUrl.searchParams.get("X-Amz-Signature");
    if (!authHeader.includes("AWS4-HMAC-SHA256") && !sigQuery) {
      res.writeHead(403, { "Content-Type": "application/xml" });
      res.end("<Error><Code>AccessDenied</Code></Error>");
      return;
    }

    const key = decodeURIComponent(reqUrl.pathname.replace(/^\/+/, ""));
    if (req.method === "PUT") {
      const copySource = req.headers["x-amz-copy-source"];
      if (typeof copySource === "string" && copySource.length > 0) {
        const sourceKey = decodeURIComponent(copySource.replace(/^\/+/, ""));
        const sourceObj = objects.get(sourceKey);
        if (!sourceObj) {
          res.writeHead(404, { "Content-Type": "application/xml" });
          res.end("<Error><Code>NoSuchKey</Code></Error>");
          return;
        }
        const sourceEtag = `"${crypto.createHash("md5").update(sourceObj.body).digest("hex")}"`;
        const ifMatch = req.headers["x-amz-copy-source-if-match"];
        if (typeof ifMatch === "string" && ifMatch !== sourceEtag) {
          res.writeHead(412, { "Content-Type": "application/xml" });
          res.end("<Error><Code>PreconditionFailed</Code></Error>");
          return;
        }
        const copied = Buffer.from(sourceObj.body);
        objects.set(key, { body: copied, contentType: sourceObj.contentType });
        const etag = `"${crypto.createHash("md5").update(copied).digest("hex")}"`;
        res.writeHead(200, { "Content-Type": "application/xml" });
        res.end(`<CopyObjectResult><LastModified>${new Date().toISOString()}</LastModified><ETag>${etag}</ETag></CopyObjectResult>`);
        return;
      }

      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const body = Buffer.concat(chunks);
      objects.set(key, { body, contentType: String(req.headers["content-type"] || "application/octet-stream") });
      res.writeHead(200, { ETag: `"${crypto.createHash("md5").update(body).digest("hex")}"` });
      res.end();
      return;
    }

    if (req.method === "DELETE") {
      objects.delete(key);
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === "GET" && reqUrl.searchParams.get("list-type") === "2") {
      const bucketName = key.replace(/\/+$/, "");
      const bucketPrefix = bucketName ? `${bucketName}/` : "";
      const listPrefix = reqUrl.searchParams.get("prefix") || "";
      const fullPrefix = `${bucketPrefix}${listPrefix}`;
      const maxKeys = Math.max(1, Number(reqUrl.searchParams.get("max-keys") || "1000"));
      const offset = Math.max(0, Number(reqUrl.searchParams.get("continuation-token") || "0"));
      const matchedKeys = [...objects.keys()]
        .filter((fullKey) => fullKey.startsWith(fullPrefix))
        .map((fullKey) => (bucketPrefix && fullKey.startsWith(bucketPrefix) ? fullKey.slice(bucketPrefix.length) : fullKey))
        .sort();
      const pageKeys = matchedKeys.slice(offset, offset + maxKeys);
      const nextOffset = offset + pageKeys.length;
      const isTruncated = nextOffset < matchedKeys.length;
      const contentsXml = pageKeys.map((itemKey) => `<Contents><Key>${itemKey}</Key></Contents>`).join("");
      const nextTokenXml = isTruncated ? `<NextContinuationToken>${nextOffset}</NextContinuationToken>` : "";
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(
        `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${bucketName}</Name><Prefix>${listPrefix}</Prefix><KeyCount>${pageKeys.length}</KeyCount><MaxKeys>${maxKeys}</MaxKeys><IsTruncated>${isTruncated}</IsTruncated>${nextTokenXml}${contentsXml}</ListBucketResult>`,
      );
      return;
    }

    const stored = objects.get(key);
    if (!stored) {
      res.writeHead(404);
      res.end();
      return;
    }

    if (req.method === "HEAD") {
      const etag = `"${crypto.createHash("md5").update(stored.body).digest("hex")}"`;
      res.writeHead(200, {
        "Content-Length": String(stored.body.length),
        "Content-Type": stored.contentType,
        ETag: etag,
        "Accept-Ranges": "bytes",
      });
      res.end();
      return;
    }

    if (req.method === "GET") {
      const range = req.headers.range;
      if (range && range.startsWith("bytes=")) {
        const [rawStart, rawEnd] = range.replace("bytes=", "").split("-");
        const start = Number(rawStart);
        const end = rawEnd ? Math.min(Number(rawEnd), stored.body.length - 1) : stored.body.length - 1;
        const slice = stored.body.subarray(start, end + 1);
        res.writeHead(206, {
          "Content-Range": `bytes ${start}-${end}/${stored.body.length}`,
          "Content-Length": String(slice.length),
          "Content-Type": stored.contentType,
          "Accept-Ranges": "bytes",
        });
        res.end(slice);
        return;
      }
      res.writeHead(200, {
        "Content-Length": String(stored.body.length),
        "Content-Type": stored.contentType,
      });
      res.end(stored.body);
      return;
    }

    res.writeHead(405);
    res.end();
  });

  return {
    async listen() {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Failed to bind S3 stub");
      return `http://127.0.0.1:${address.port}`;
    },
    async close() {
      server.closeAllConnections?.();
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    },
  };
}

function prefixFromStagingKey(stagingKey: string): string {
  const withoutStaging = stagingKey.startsWith("staging/") ? stagingKey.slice("staging/".length) : stagingKey;
  return `${withoutStaging.replace(/\.mp4$/i, "")}/`;
}

test(
  "Phase 09 abandoned R2 upload expiry, late-commit cleanup, row-lock safety, bounded batches, retry backoff, and cron route",
  { skip: !dbUrl },
  async () => {
    const stub = process.env.TEST_S3_ENDPOINT ? null : startPaginatedS3Stub();
    const s3Endpoint = process.env.TEST_S3_ENDPOINT || (await stub!.listen());
    const bucket = process.env.TEST_S3_BUCKET || "anei-r2-cleanup-test";

    const previousCronSecret = process.env.CRON_SECRET;
    process.env.STORAGE_PROVIDER = "s3-compatible";
    process.env.STORAGE_ENDPOINT = s3Endpoint;
    process.env.STORAGE_BUCKET = bucket;
    process.env.STORAGE_REGION = "us-east-1";
    process.env.STORAGE_FORCE_PATH_STYLE = "true";
    process.env.STORAGE_ACCESS_KEY_ID = process.env.TEST_S3_ACCESS_KEY_ID || "minioadmin";
    process.env.STORAGE_SECRET_ACCESS_KEY = process.env.TEST_S3_SECRET_ACCESS_KEY || "minioadmin";
    process.env.CRON_SECRET = "cleanup-cron-test-secret-token-123456";

    if (process.env.TEST_S3_ENDPOINT) {
      const { S3Client, CreateBucketCommand } = await import("@aws-sdk/client-s3");
      const bootstrapS3 = new S3Client({
        region: "us-east-1",
        endpoint: s3Endpoint,
        forcePathStyle: true,
        credentials: {
          accessKeyId: process.env.STORAGE_ACCESS_KEY_ID,
          secretAccessKey: process.env.STORAGE_SECRET_ACCESS_KEY,
        },
      });
      await bootstrapS3
        .send(new CreateBucketCommand({ Bucket: bucket }))
        .catch(() => undefined);
    }

    const db = new Client({ connectionString: dbUrl });
    await db.connect();
    await db.query(`SELECT pg_advisory_lock(9090909)`);

    const suffix = crypto.randomUUID().slice(0, 8);
    const adminId = crypto.randomUUID();
    const courseId = crypto.randomUUID();
    const lessonId = crypto.randomUUID();

    const mp4_12s = makeSyntheticMp4(12, 0x31);
    const mp4_9s = makeSyntheticMp4(9, 0x42);

    try {
      const {
        createDirectUploadSession,
        completeR2VideoUpload,
        cleanupR2AbandonedAndStaleAssets,
        R2_UPLOAD_EXPIRY_MS,
        R2_LATE_COMMIT_GRACE_MS,
      } = await import("@/server/media/cloudflare-stream");
      const {
        copyPrivateObject,
        deletePrivateObject,
        headPrivateObjectMetadata,
        listPrivateObjectKeysByPrefix,
        listPrivateObjectKeysByPrefixBounded,
      } = await import("@/server/storage");
      const { GET: cronCleanupGet } = await import("@/app/api/cron/media-cleanup/route");

      assert.equal(R2_UPLOAD_EXPIRY_MS, 6 * 60 * 60 * 1000);
      assert.equal(R2_LATE_COMMIT_GRACE_MS, 30 * 60 * 1000);

      await db.query(
        `INSERT INTO "user" (id, name, email, email_verified, role, locale, created_at, updated_at)
         VALUES ($1, 'R2 Cleanup Admin', $2, true, 'ADMIN', 'fr', now(), now())`,
        [adminId, `r2-cleanup-admin-${suffix}@anei.test`],
      );
      await db.query(
        `INSERT INTO courses
          (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
           category, level, mode, trainer_name, duration_minutes, price_millimes, published, featured,
           objectives, created_at, updated_at)
         VALUES ($1,$2,'Cleanup Course','دورة','Sum','ملخص','Desc','وصف','test','beginner','online',
                 'ANEI',10,5000,true,false,'{"fr":[],"ar":[]}'::jsonb,now(),now())`,
        [courseId, `r2-cleanup-${suffix}`],
      );
      await db.query(
        `INSERT INTO lessons (id, course_id, position, title_fr, title_ar, description_fr, description_ar, media_provider, created_at)
         VALUES ($1, $2, 1, 'Lesson 1', 'درس 1', 'Desc', 'وصف', 'internal', now())`,
        [lessonId, courseId],
      );

      async function createStagedUpload(opts: { mp4: Buffer; filename: string; lessonId?: string | null }) {
        const session = await createDirectUploadSession({
          filename: opts.filename,
          fileSizeBytes: opts.mp4.length,
          mimeType: "video/mp4",
          durationSeconds: 1,
          courseId,
          lessonId: opts.lessonId ?? null,
          adminId,
        });
        assert.equal(session.provider, "CLOUDFLARE_R2");
        const putRes = await fetch(session.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": "video/mp4" },
          body: new Uint8Array(opts.mp4),
        });
        assert.equal(putRes.ok, true);
        return session;
      }

      // -----------------------------------------------------------------------
      // 1. Recent UPLOADING preserved; expired UPLOADING -> ERROR & cleaned;
      //    late completeR2VideoUpload fails with UPLOAD_EXPIRED.
      // -----------------------------------------------------------------------
      const freshSession = await createStagedUpload({ mp4: mp4_9s, filename: "fresh.mp4" });
      const abandonedSession = await createStagedUpload({ mp4: mp4_12s, filename: "abandoned.mp4" });
      const abandonedPrefix = prefixFromStagingKey(abandonedSession.objectKey!);
      const abandonedOrphanKey = `${abandonedPrefix}pub-${crypto.randomUUID()}.mp4`;
      await copyPrivateObject(abandonedSession.objectKey!, abandonedOrphanKey);

      const t0 = new Date();
      const sevenHoursAgo = new Date(t0.getTime() - 7 * 60 * 60 * 1000);
      await db.query(`UPDATE video_assets SET updated_at = $1 WHERE id = $2`, [sevenHoursAgo, abandonedSession.assetId]);

      const sweep1 = await cleanupR2AbandonedAndStaleAssets({ now: t0 });
      assert.equal(sweep1.expiredCount >= 1, true);
      assert.equal(sweep1.deletedKeys.includes(abandonedSession.objectKey!), true);
      assert.equal(sweep1.deletedKeys.includes(abandonedOrphanKey), true);

      // Fresh upload preserved and still completable
      assert.equal((await headPrivateObjectMetadata(freshSession.objectKey!)).exists, true);
      const freshCompleted = await completeR2VideoUpload({ assetId: freshSession.assetId, adminId });
      assert.equal(freshCompleted.durationSeconds, 9);

      // Expired upload transitioned to ERROR, storage deleted, and complete rejects
      const abandonedRow = (
        await db.query(
          `SELECT status, encoding_progress_percent, storage_cleanup_status, storage_cleanup_next_retry_at, updated_at
           FROM video_assets WHERE id = $1`,
          [abandonedSession.assetId],
        )
      ).rows[0];
      assert.equal(abandonedRow.status, "ERROR");
      assert.equal(abandonedRow.encoding_progress_percent, 0);
      assert.equal(abandonedRow.storage_cleanup_status, "RETRY"); // Inside 30m grace window
      assert.ok(abandonedRow.storage_cleanup_next_retry_at);
      assert.equal((await headPrivateObjectMetadata(abandonedSession.objectKey!)).exists, false);
      assert.equal((await headPrivateObjectMetadata(abandonedOrphanKey)).exists, false);

      await assert.rejects(
        () => completeR2VideoUpload({ assetId: abandonedSession.assetId, adminId }),
        /UPLOAD_EXPIRED/,
      );

      // -----------------------------------------------------------------------
      // 2. Late delayed object arriving AFTER sweep is caught inside grace window,
      //    and grace elapsed -> transitions cleanly to CLEANED with repeated sweeps safe.
      // -----------------------------------------------------------------------
      const lateOrphanKey = `${abandonedPrefix}pub-${crypto.randomUUID()}.mp4`;
      await copyPrivateObject(freshCompleted.objectKey, lateOrphanKey);
      assert.equal((await listPrivateObjectKeysByPrefix(abandonedPrefix)).includes(lateOrphanKey), true);

      // Move nextRetryAt due at t0 + 1ms to simulate cron/worker running 6m after expiry
      const pastDue = new Date(t0.getTime() - 1000);
      await db.query(
        `UPDATE video_assets SET storage_cleanup_next_retry_at = $1 WHERE id = $2`,
        [pastDue, abandonedSession.assetId],
      );

      const sweep2 = await cleanupR2AbandonedAndStaleAssets({ now: t0 });
      assert.equal(sweep2.deletedKeys.includes(lateOrphanKey), true);
      assert.equal((await headPrivateObjectMetadata(lateOrphanKey)).exists, false);

      // Repeat sweep immediately inside lease -> does NOT re-claim until due (safe/no-op)
      const immediateRepeat = await cleanupR2AbandonedAndStaleAssets({ now: t0 });
      assert.equal(immediateRepeat.deletedKeys.includes(lateOrphanKey), false);

      // Advance both assets past 30m late-commit grace (backdate updated_at + nextRetryAt)
      const fortyMinAgo = new Date(t0.getTime() - 40 * 60 * 1000);
      await db.query(
        `UPDATE video_assets SET updated_at = $1, storage_cleanup_next_retry_at = $2 WHERE id = ANY($3)`,
        [fortyMinAgo, pastDue, [abandonedSession.assetId, freshSession.assetId]],
      );
      await cleanupR2AbandonedAndStaleAssets({ now: t0 });

      for (const assetId of [abandonedSession.assetId, freshSession.assetId]) {
        const row = (
          await db.query(
            `SELECT storage_cleanup_status, storage_cleanup_next_retry_at, storage_cleaned_at
             FROM video_assets WHERE id = $1`,
            [assetId],
          )
        ).rows[0];
        assert.equal(row.storage_cleanup_status, "CLEANED");
        assert.equal(row.storage_cleanup_next_retry_at, null);
        assert.ok(row.storage_cleaned_at);
      }

      // Fresh winner still exists and plays after reaching CLEANED
      assert.equal((await headPrivateObjectMetadata(freshCompleted.objectKey)).exists, true);
      const idempotentThirdPass = await cleanupR2AbandonedAndStaleAssets({ now: t0 });
      assert.equal(idempotentThirdPass.claimedCount, 0);

      // -----------------------------------------------------------------------
      // 3. READY asset preserves winning playback object & lessons.videoUrl while
      //    deleting sibling & leftover staging objects.
      // -----------------------------------------------------------------------
      const readySession = await createStagedUpload({
        mp4: mp4_12s,
        filename: "ready-winner.mp4",
        lessonId,
      });
      const readyCompleted = await completeR2VideoUpload({ assetId: readySession.assetId, adminId });
      const readyPrefix = prefixFromStagingKey(readySession.objectKey!);
      const staleSiblingKey = `${readyPrefix}pub-${crypto.randomUUID()}.mp4`;
      await copyPrivateObject(readyCompleted.objectKey, staleSiblingKey);
      // Re-create staging leftover to verify both staging + sibling are cleaned while winner stays
      await copyPrivateObject(readyCompleted.objectKey, readySession.objectKey!);

      await db.query(
        `UPDATE video_assets SET updated_at = $1, storage_cleanup_next_retry_at = $2 WHERE id = $3`,
        [fortyMinAgo, pastDue, readySession.assetId],
      );
      const readySweep = await cleanupR2AbandonedAndStaleAssets({ now: t0 });
      assert.equal(readySweep.deletedKeys.includes(readySession.objectKey!), true);
      assert.equal(readySweep.deletedKeys.includes(staleSiblingKey), true);
      assert.equal(readySweep.deletedKeys.includes(readyCompleted.objectKey), false);

      assert.equal((await headPrivateObjectMetadata(readySession.objectKey!)).exists, false);
      assert.equal((await headPrivateObjectMetadata(staleSiblingKey)).exists, false);
      assert.equal((await headPrivateObjectMetadata(readyCompleted.objectKey)).exists, true);
      const lessonRow = (await db.query(`SELECT video_url FROM lessons WHERE id = $1`, [lessonId])).rows[0];
      assert.equal(lessonRow.video_url, readyCompleted.objectKey);

      // -----------------------------------------------------------------------
      // 4. Active completion concurrency safety: FOR UPDATE SKIP LOCKED skips an
      //    aged UPLOADING asset while completeR2VideoUpload is inside TX.
      // -----------------------------------------------------------------------
      const activeSession = await createStagedUpload({ mp4: mp4_12s, filename: "active-lock.mp4" });
      await db.query(`UPDATE video_assets SET updated_at = $1 WHERE id = $2`, [sevenHoursAgo, activeSession.assetId]);

      let notifyInsideLock!: () => void;
      const insideLockPromise = new Promise<void>((resolve) => {
        notifyInsideLock = resolve;
      });
      let releaseLock!: () => void;
      const waitReleaseLock = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });

      const completionPromise = completeR2VideoUpload({
        assetId: activeSession.assetId,
        adminId,
        storageOps: {
          copyPrivateObject: async (src, dst, opts) => {
            notifyInsideLock();
            await waitReleaseLock;
            return copyPrivateObject(src, dst, opts);
          },
        },
      });

      await insideLockPromise;
      const concurrentSweep = await cleanupR2AbandonedAndStaleAssets({ now: t0 });
      assert.equal(concurrentSweep.deletedKeys.includes(activeSession.objectKey!), false);
      assert.equal((await headPrivateObjectMetadata(activeSession.objectKey!)).exists, true);

      releaseLock();
      const activeResult = await completionPromise;
      assert.equal(activeResult.durationSeconds, 12);
      assert.equal((await headPrivateObjectMetadata(activeResult.objectKey)).exists, true);

      // Mark activeSession cleaned so subsequent assertions operate cleanly
      await db.query(
        `UPDATE video_assets SET storage_cleanup_status = 'CLEANED', storage_cleanup_next_retry_at = NULL WHERE id = $1`,
        [activeSession.assetId],
      );

      // -----------------------------------------------------------------------
      // 5. Transient LIST / DELETE failure records RETRY + backoff; recovery succeeds.
      //    Also verify bounded batchSize, maxListPagesPerAsset, and maxDeletesPerAsset.
      // -----------------------------------------------------------------------
      const failSession = await createStagedUpload({ mp4: mp4_9s, filename: "fail-retry.mp4" });
      await db.query(`UPDATE video_assets SET updated_at = $1 WHERE id = $2`, [sevenHoursAgo, failSession.assetId]);

      const failListSweep = await cleanupR2AbandonedAndStaleAssets({
        now: t0,
        storageOps: {
          listPrivateObjectKeysByPrefixBounded: async () => {
            throw new Error("Simulated S3 outage https://secret.example/bucket?X-Amz-Signature=topsecret");
          },
        },
      });
      assert.equal(failListSweep.expiredCount, 1);
      assert.equal(failListSweep.failedCount, 1);

      const failRow1 = (
        await db.query(
          `SELECT status, storage_cleanup_status, storage_cleanup_attempts, storage_cleanup_last_error, storage_cleanup_next_retry_at
           FROM video_assets WHERE id = $1`,
          [failSession.assetId],
        )
      ).rows[0];
      assert.equal(failRow1.status, "ERROR");
      assert.equal(failRow1.storage_cleanup_status, "RETRY");
      assert.equal(failRow1.storage_cleanup_attempts, 1);
      assert.ok(failRow1.storage_cleanup_last_error);
      assert.equal(String(failRow1.storage_cleanup_last_error).includes("X-Amz-Signature"), false);
      assert.equal(String(failRow1.storage_cleanup_last_error).includes("https://"), false);
      assert.ok(new Date(failRow1.storage_cleanup_next_retry_at).getTime() > t0.getTime());

      // Before retry due -> skipped
      const earlyRetry = await cleanupR2AbandonedAndStaleAssets({ now: t0 });
      assert.equal(earlyRetry.claimedCount, 0);

      // Re-create staging + 4 siblings; inject DELETE failure first to verify attempts increments to 2
      const failPrefix = prefixFromStagingKey(failSession.objectKey!);
      await copyPrivateObject(activeResult.objectKey, failSession.objectKey!);
      const multiOrphans: string[] = [];
      for (let i = 0; i < 4; i++) {
        const k = `${failPrefix}pub-${crypto.randomUUID()}.mp4`;
        multiOrphans.push(k);
        await copyPrivateObject(activeResult.objectKey, k);
      }

      await db.query(
        `UPDATE video_assets SET storage_cleanup_next_retry_at = $1 WHERE id = $2`,
        [pastDue, failSession.assetId],
      );
      const failDeleteSweep = await cleanupR2AbandonedAndStaleAssets({
        now: t0,
        storageOps: {
          deletePrivateObject: async () => {
            throw new Error("Transient S3 DELETE failure");
          },
        },
      });
      assert.equal(failDeleteSweep.failedCount, 1);
      const failRow2 = (
        await db.query(
          `SELECT storage_cleanup_attempts, storage_cleanup_last_error FROM video_assets WHERE id = $1`,
          [failSession.assetId],
        )
      ).rows[0];
      assert.equal(failRow2.storage_cleanup_attempts, 2);
      assert.match(String(failRow2.storage_cleanup_last_error), /Transient S3 DELETE failure|Error/);

      await db.query(
        `UPDATE video_assets SET updated_at = $1, storage_cleanup_next_retry_at = $2 WHERE id = $3`,
        [fortyMinAgo, pastDue, failSession.assetId],
      );

      // Bounded pass: maxListPages=1, maxKeysPerPage=2, maxDeletes=2
      const boundedPass1 = await cleanupR2AbandonedAndStaleAssets({
        now: t0,
        maxListPagesPerAsset: 1,
        maxKeysPerPage: 2,
        maxDeletesPerAsset: 2,
      });
      assert.equal(boundedPass1.truncatedAssetIds.includes(failSession.assetId), true);
      assert.equal(boundedPass1.deletedObjectCount <= 2, true);

      // Drain remaining passes safely
      for (let round = 0; round < 5; round++) {
        await db.query(
          `UPDATE video_assets SET storage_cleanup_next_retry_at = $1 WHERE id = $2 AND storage_cleanup_status = 'RETRY'`,
          [pastDue, failSession.assetId],
        );
        const pass = await cleanupR2AbandonedAndStaleAssets({ now: t0, maxDeletesPerAsset: 3 });
        if (pass.cleanedCount > 0) break;
      }
      const remainingUnderPrefix = await listPrivateObjectKeysByPrefix(failPrefix);
      assert.equal(remainingUnderPrefix.length, 0);
      assert.equal((await headPrivateObjectMetadata(failSession.objectKey!)).exists, false);
      const drainedRow = (
        await db.query(
          `SELECT storage_cleanup_status, storage_cleanup_last_error, storage_cleanup_next_retry_at
           FROM video_assets WHERE id = $1`,
          [failSession.assetId],
        )
      ).rows[0];
      assert.equal(drainedRow.storage_cleanup_status, "CLEANED");
      assert.equal(drainedRow.storage_cleanup_last_error, null);
      assert.equal(drainedRow.storage_cleanup_next_retry_at, null);

      // Bounded batchSize=2 over 3 expired assets
      const batchSessions = await Promise.all([
        createStagedUpload({ mp4: mp4_9s, filename: "b1.mp4" }),
        createStagedUpload({ mp4: mp4_9s, filename: "b2.mp4" }),
        createStagedUpload({ mp4: mp4_9s, filename: "b3.mp4" }),
      ]);
      await db.query(
        `UPDATE video_assets SET updated_at = $1 WHERE id = ANY($2)`,
        [sevenHoursAgo, batchSessions.map((s) => s.assetId)],
      );

      const batchPass1 = await cleanupR2AbandonedAndStaleAssets({ now: t0, batchSize: 2 });
      assert.equal(batchPass1.claimedCount, 2);
      assert.equal(batchPass1.expiredCount, 2);

      // -----------------------------------------------------------------------
      // 6. Protected cron endpoint GET /api/cron/media-cleanup (401 -> 200)
      //    picks up the 3rd aged asset and clears it with sanitized output.
      // -----------------------------------------------------------------------
      const unauthCron = await cronCleanupGet(new Request("https://anei.test/api/cron/media-cleanup"));
      assert.equal(unauthCron.status, 401);

      const authCron = await cronCleanupGet(
        new Request("https://anei.test/api/cron/media-cleanup", {
          headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
        }),
      );
      assert.equal(authCron.status, 200);
      const cronJson = (await authCron.json()) as Record<string, unknown>;
      assert.equal(cronJson.ok, true);
      assert.equal((cronJson.expiredCount as number) >= 1, true);
      assert.equal((cronJson.deletedObjectCount as number) >= 1, true);
      assert.equal(JSON.stringify(cronJson).includes("staging/"), false);

      // Sanity check bounded listing directly against MinIO/S3 stub
      const testListRes = await listPrivateObjectKeysByPrefixBounded("course/nonexistent", {
        maxPages: 1,
        maxKeysPerPage: 2,
      });
      assert.deepEqual(testListRes, { keys: [], truncated: false, pagesListed: 1 });

      // -----------------------------------------------------------------------
      // 7. Concurrent worker/cron calls do not reclaim leased rows, and an
      //    abandoned lease recovers automatically after leaseMs elapses.
      // -----------------------------------------------------------------------
      const concurrentA = await createStagedUpload({ mp4: mp4_9s, filename: "conc-a.mp4" });
      const concurrentB = await createStagedUpload({ mp4: mp4_9s, filename: "conc-b.mp4" });
      await db.query(`UPDATE video_assets SET updated_at = $1 WHERE id = $2`, [
        new Date(sevenHoursAgo.getTime() - 1000),
        concurrentA.assetId,
      ]);
      await db.query(`UPDATE video_assets SET updated_at = $1 WHERE id = $2`, [
        sevenHoursAgo,
        concurrentB.assetId,
      ]);

      let notifyLeaseHeld!: () => void;
      const leaseHeldPromise = new Promise<void>((resolve) => {
        notifyLeaseHeld = resolve;
      });
      let releaseFirstDelete!: () => void;
      const waitFirstDelete = new Promise<void>((resolve) => {
        releaseFirstDelete = resolve;
      });

      const workerOnePromise = cleanupR2AbandonedAndStaleAssets({
        now: t0,
        batchSize: 1,
        leaseMs: 120_000,
        storageOps: {
          deletePrivateObject: async (key, opts) => {
            notifyLeaseHeld();
            await waitFirstDelete;
            return deletePrivateObject(key, opts);
          },
        },
      });

      await leaseHeldPromise;
      // Concurrent cron/worker arrives while Worker 1 holds a 120s lease on concurrentA
      const workerTwoResult = await cleanupR2AbandonedAndStaleAssets({
        now: t0,
        batchSize: 2,
        leaseMs: 120_000,
      });
      assert.equal(workerTwoResult.claimedCount, 1);
      assert.equal(workerTwoResult.deletedKeys.includes(concurrentB.objectKey!), true);
      assert.equal(workerTwoResult.deletedKeys.includes(concurrentA.objectKey!), false);

      releaseFirstDelete();
      const workerOneResult = await workerOnePromise;
      assert.equal(workerOneResult.claimedCount, 1);
      assert.equal(workerOneResult.deletedKeys.includes(concurrentA.objectKey!), true);

      // Lease recovery after simulated worker crash: asset in RETRY with active 120s lease
      const crashedSession = await createStagedUpload({ mp4: mp4_9s, filename: "crashed-lease.mp4" });
      const tCrash = new Date();
      await db.query(
        `UPDATE video_assets
         SET status = 'ERROR',
             updated_at = $1,
             storage_cleanup_status = 'RETRY',
             storage_cleanup_next_retry_at = $2
         WHERE id = $3`,
        [new Date(tCrash.getTime() - 40 * 60 * 1000), new Date(tCrash.getTime() + 120_000), crashedSession.assetId],
      );
      const beforeLeaseExpiry = await cleanupR2AbandonedAndStaleAssets({
        now: tCrash,
      });
      assert.equal(beforeLeaseExpiry.deletedKeys.includes(crashedSession.objectKey!), false);
      assert.equal((await headPrivateObjectMetadata(crashedSession.objectKey!)).exists, true);

      // Simulate time passing beyond 120s lease by moving DB timestamps back relative to tCrash
      await db.query(
        `UPDATE video_assets
         SET storage_cleanup_next_retry_at = $1
         WHERE id = $2`,
        [new Date(tCrash.getTime() - 5_000), crashedSession.assetId],
      );
      const recoveredLease = await cleanupR2AbandonedAndStaleAssets({ now: tCrash });
      assert.equal(recoveredLease.deletedKeys.includes(crashedSession.objectKey!), true);
      assert.equal(recoveredLease.cleanedCount >= 1, true);
      assert.equal((await headPrivateObjectMetadata(crashedSession.objectKey!)).exists, false);

      // Remove winning test objects cleanly from MinIO
      await deletePrivateObject(freshCompleted.objectKey);
      await deletePrivateObject(readyCompleted.objectKey);
      await deletePrivateObject(activeResult.objectKey);
    } finally {
      await db.query(`DELETE FROM video_assets WHERE course_id = $1`, [courseId]);
      await db.query(`DELETE FROM lessons WHERE id = $1`, [lessonId]);
      await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]);
      await db.query(`DELETE FROM "user" WHERE id = $1`, [adminId]);
      await db.query(`SELECT pg_advisory_unlock(9090909)`).catch(() => undefined);
      await db.end();
      if (stub) await stub.close();
      if (previousCronSecret === undefined) {
        delete process.env.CRON_SECRET;
      } else {
        process.env.CRON_SECRET = previousCronSecret;
      }
    }
  },
);
