/**
 * Integration tests for Phase 09 R2 cleanup execution budgets, lease safety,
 * daily Vercel cron grace-period handling, and backlog progression:
 * - Multiple due assets with storage operations timing out against configured
 *   R2_CLEANUP_TIME_BUDGET_MS + STORAGE_REQUEST_TIMEOUT_MS: GET /api/cron/media-cleanup
 *   returns promptly before timeout budget, records RETRY + sanitized timeout
 *   errors for attempted assets, leaves remaining unstarted due assets
 *   immediately claimable, and finishes draining on recovery.
 * - Late publish object appearing during the 30-minute grace period is caught
 *   and deleted under the deployed daily Vercel cron cadence (0 3 * * *) before
 *   marking cleanup CLEANED, while preserving READY playback winners.
 * - Multi-day backlog progression across bounded daily scheduler runs.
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

function makeSyntheticMp4(durationSeconds: number, markerByte = 0x22): Buffer {
  const timescale = 1000;
  const ftyp = makeBox("ftyp", Buffer.from("isom\0\0\x02\0isom"));
  const moov = makeBox("moov", makeMvhdV0(timescale, durationSeconds * timescale));
  const mdat = makeBox("mdat", new Uint8Array(256).fill(markerByte));
  return Buffer.concat([ftyp, moov, mdat]);
}

function startControllableStallingS3Stub() {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  let stallStorageCalls = false;
  let abortedRequests = 0;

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
    const isList = req.method === "GET" && reqUrl.searchParams.get("list-type") === "2";
    const isDelete = req.method === "DELETE";

    if (stallStorageCalls && (isList || isDelete)) {
      res.on("close", () => {
        if (!res.writableEnded) abortedRequests += 1;
      });
      return;
    }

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

    if (isDelete) {
      objects.delete(key);
      res.writeHead(204);
      res.end();
      return;
    }

    if (isList) {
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
    setStall(value: boolean) {
      stallStorageCalls = value;
    },
    getAbortedCount() {
      return abortedRequests;
    },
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
  "Phase 09 cron budget guard under storage timeouts, daily-cadence late publish cleanup, and backlog progression",
  { skip: !dbUrl },
  async () => {
    const stub = startControllableStallingS3Stub();
    const s3Endpoint = await stub.listen();
    const bucket = "anei-r2-cron-budget-test";

    const prevEnv = {
      STORAGE_PROVIDER: process.env.STORAGE_PROVIDER,
      STORAGE_ENDPOINT: process.env.STORAGE_ENDPOINT,
      STORAGE_BUCKET: process.env.STORAGE_BUCKET,
      STORAGE_REGION: process.env.STORAGE_REGION,
      STORAGE_FORCE_PATH_STYLE: process.env.STORAGE_FORCE_PATH_STYLE,
      STORAGE_ACCESS_KEY_ID: process.env.STORAGE_ACCESS_KEY_ID,
      STORAGE_SECRET_ACCESS_KEY: process.env.STORAGE_SECRET_ACCESS_KEY,
      STORAGE_REQUEST_TIMEOUT_MS: process.env.STORAGE_REQUEST_TIMEOUT_MS,
      R2_CLEANUP_TIME_BUDGET_MS: process.env.R2_CLEANUP_TIME_BUDGET_MS,
      R2_CLEANUP_MAX_OPS_PER_RUN: process.env.R2_CLEANUP_MAX_OPS_PER_RUN,
      R2_CLEANUP_LEASE_MS: process.env.R2_CLEANUP_LEASE_MS,
      R2_CLEANUP_DB_RESERVE_MS: process.env.R2_CLEANUP_DB_RESERVE_MS,
      CRON_SECRET: process.env.CRON_SECRET,
    };

    process.env.STORAGE_PROVIDER = "s3-compatible";
    process.env.STORAGE_ENDPOINT = s3Endpoint;
    process.env.STORAGE_BUCKET = bucket;
    process.env.STORAGE_REGION = "us-east-1";
    process.env.STORAGE_FORCE_PATH_STYLE = "true";
    process.env.STORAGE_ACCESS_KEY_ID = "minioadmin";
    process.env.STORAGE_SECRET_ACCESS_KEY = "minioadmin";
    process.env.STORAGE_REQUEST_TIMEOUT_MS = "250";
    process.env.R2_CLEANUP_TIME_BUDGET_MS = "750";
    process.env.R2_CLEANUP_MAX_OPS_PER_RUN = "40";
    process.env.R2_CLEANUP_LEASE_MS = "120000";
    process.env.R2_CLEANUP_DB_RESERVE_MS = "250";
    process.env.CRON_SECRET = "cron-budget-test-secret-123456";

    const db = new Client({ connectionString: dbUrl });
    await db.connect();
    await db.query(`SELECT pg_advisory_lock(9090909)`);

    const suffix = crypto.randomUUID().slice(0, 8);
    const adminId = crypto.randomUUID();
    const courseId = crypto.randomUUID();
    const lessonId = crypto.randomUUID();
    const mp4_10s = makeSyntheticMp4(10, 0x55);

    try {
      const {
        createDirectUploadSession,
        completeR2VideoUpload,
        cleanupR2AbandonedAndStaleAssets,
      } = await import("@/server/media/cloudflare-stream");
      const {
        copyPrivateObject,
        deletePrivateObject,
        headPrivateObjectMetadata,
        listPrivateObjectKeysByPrefix,
      } = await import("@/server/storage");
      const { GET: cronCleanupGet } = await import("@/app/api/cron/media-cleanup/route");

      await db.query(
        `INSERT INTO "user" (id, name, email, email_verified, role, locale, created_at, updated_at)
         VALUES ($1, 'Cron Budget Admin', $2, true, 'ADMIN', 'fr', now(), now())`,
        [adminId, `cron-budget-admin-${suffix}@anei.test`],
      );
      await db.query(
        `INSERT INTO courses
          (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
           category, level, mode, trainer_name, duration_minutes, price_millimes, published, featured,
           objectives, created_at, updated_at)
         VALUES ($1,$2,'Cron Budget','ميزانية','Sum','ملخص','Desc','وصف','test','beginner','online',
                 'ANEI',10,5000,true,false,'{"fr":[],"ar":[]}'::jsonb,now(),now())`,
        [courseId, `r2-budget-${suffix}`],
      );
      await db.query(
        `INSERT INTO lessons (id, course_id, position, title_fr, title_ar, description_fr, description_ar, media_provider, created_at)
         VALUES ($1, $2, 1, 'Lesson 1', 'درس 1', 'Desc', 'وصف', 'internal', now())`,
        [lessonId, courseId],
      );

      async function createStagedUpload(filename: string, attachLessonId: string | null = null) {
        const session = await createDirectUploadSession({
          filename,
          fileSizeBytes: mp4_10s.length,
          mimeType: "video/mp4",
          durationSeconds: 1,
          courseId,
          lessonId: attachLessonId,
          adminId,
        });
        const putRes = await fetch(session.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": "video/mp4" },
          body: new Uint8Array(mp4_10s),
        });
        assert.equal(putRes.ok, true);
        return session;
      }

      // -----------------------------------------------------------------------
      // 1. Multiple due assets with storage operations timing out:
      //    Cron finishes strictly within configured runtime (750ms budget),
      //    attempted assets record RETRY + timeout error, unattempted due assets
      //    stay unclaimed, and subsequent recovery completes cleanly.
      // -----------------------------------------------------------------------
      const timeoutAssets = await Promise.all([
        createStagedUpload("t1.mp4"),
        createStagedUpload("t2.mp4"),
        createStagedUpload("t3.mp4"),
        createStagedUpload("t4.mp4"),
        createStagedUpload("t5.mp4"),
      ]);
      const tReal = new Date();
      const eightHoursAgo = new Date(tReal.getTime() - 8 * 60 * 60 * 1000);
      await db.query(`UPDATE video_assets SET updated_at = $1 WHERE id = ANY($2)`, [
        eightHoursAgo,
        timeoutAssets.map((s) => s.assetId),
      ]);

      stub.setStall(true);
      const wallStart = Date.now();
      const timeoutRes = await cronCleanupGet(
        new Request("https://anei.test/api/cron/media-cleanup", {
          headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
        }),
      );
      const wallElapsed = Date.now() - wallStart;
      assert.equal(timeoutRes.status, 200);
      const timeoutJson = (await timeoutRes.json()) as {
        ok: boolean;
        claimedCount: number;
        failedCount: number;
        cleanedCount: number;
        retryScheduledCount: number;
        budgetExhausted: boolean;
        elapsedMs: number;
      };
      assert.equal(timeoutJson.ok, true);
      assert.equal(timeoutJson.budgetExhausted, true);
      assert.equal(timeoutJson.cleanedCount, 0);
      assert.equal(timeoutJson.claimedCount >= 1 && timeoutJson.claimedCount < timeoutAssets.length, true);
      assert.equal(timeoutJson.failedCount, timeoutJson.claimedCount);
      assert.equal(wallElapsed < 1400, true, `Expected cron to respect 750ms budget, took ${wallElapsed}ms`);
      assert.equal(stub.getAbortedCount() >= 1, true);

      const postTimeoutRows = (
        await db.query(
          `SELECT id, status, storage_cleanup_status, storage_cleanup_attempts, storage_cleanup_last_error
           FROM video_assets WHERE id = ANY($1)`,
          [timeoutAssets.map((s) => s.assetId)],
        )
      ).rows;
      const failedRows = postTimeoutRows.filter((row) => row.status === "ERROR");
      const untouchedRows = postTimeoutRows.filter((row) => row.status === "UPLOADING");
      assert.equal(failedRows.length, timeoutJson.claimedCount);
      assert.equal(untouchedRows.length, timeoutAssets.length - timeoutJson.claimedCount);
      for (const row of failedRows) {
        assert.equal(row.storage_cleanup_status, "RETRY");
        assert.equal(row.storage_cleanup_attempts, 1);
        assert.match(String(row.storage_cleanup_last_error), /^STORAGE_TIMEOUT:/);
      }
      for (const row of untouchedRows) {
        assert.equal(row.storage_cleanup_status, "PENDING");
      }

      // Recover storage and confirm remaining backlog + retried assets drain completely
      stub.setStall(false);
      await db.query(
        `UPDATE video_assets SET updated_at = $1, storage_cleanup_next_retry_at = $2 WHERE id = ANY($3)`,
        [
          new Date(tReal.getTime() - 25 * 60 * 60 * 1000),
          new Date(tReal.getTime() - 1000),
          timeoutAssets.map((s) => s.assetId),
        ],
      );
      const recoveryRes = await cronCleanupGet(
        new Request("https://anei.test/api/cron/media-cleanup", {
          headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
        }),
      );
      assert.equal(recoveryRes.status, 200);
      for (const s of timeoutAssets) {
        assert.equal((await headPrivateObjectMetadata(s.objectKey!)).exists, false);
      }

      // After late-commit grace window elapses on all newly expired rows -> CLEANED
      await db.query(
        `UPDATE video_assets SET updated_at = $1, storage_cleanup_next_retry_at = $2 WHERE id = ANY($3)`,
        [
          new Date(tReal.getTime() - 25 * 60 * 60 * 1000),
          new Date(tReal.getTime() - 1000),
          timeoutAssets.map((s) => s.assetId),
        ],
      );
      const finalizeRes = await cronCleanupGet(
        new Request("https://anei.test/api/cron/media-cleanup", {
          headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
        }),
      );
      assert.equal(finalizeRes.status, 200);
      for (const s of timeoutAssets) {
        const r = (await db.query(`SELECT storage_cleanup_status FROM video_assets WHERE id = $1`, [s.assetId])).rows[0];
        assert.equal(r.storage_cleanup_status, "CLEANED");
      }

      // -----------------------------------------------------------------------
      // 2. Late publish object during 30m grace removed under daily Vercel cron
      //    cadence (0 3 * * *), keeping READY winner intact & marking CLEANED after.
      // -----------------------------------------------------------------------
      const readySession = await createStagedUpload("daily-grace.mp4", lessonId);
      const readyResult = await completeR2VideoUpload({ assetId: readySession.assetId, adminId });
      const readyPrefix = prefixFromStagingKey(readySession.objectKey!);

      const day1At0300 = new Date(tReal.getTime() - 24 * 60 * 60 * 1000);
      const readyCommittedAt = new Date(day1At0300.getTime() - 5 * 60 * 1000); // 02:55 UTC (5m before Day 1 cron)
      await db.query(
        `UPDATE video_assets SET updated_at = $1, storage_cleanup_status = 'PENDING', storage_cleanup_next_retry_at = NULL WHERE id = $2`,
        [readyCommittedAt, readySession.assetId],
      );

      // Day 1 03:00 UTC cron run (age = 5m < 30m grace): MUST stay RETRY, not CLEANED
      const day1Sweep = await cleanupR2AbandonedAndStaleAssets({ now: day1At0300 });
      assert.equal(day1Sweep.retryScheduledCount, 1);
      assert.equal(day1Sweep.cleanedCount, 0);
      const day1Row = (
        await db.query(
          `SELECT storage_cleanup_status, storage_cleanup_next_retry_at FROM video_assets WHERE id = $1`,
          [readySession.assetId],
        )
      ).rows[0];
      assert.equal(day1Row.storage_cleanup_status, "RETRY");

      // Late delayed CopyObject arrives at Day 1 03:12 UTC (inside 30m grace)
      const lateDailyKey = `${readyPrefix}pub-${crypto.randomUUID()}.mp4`;
      await copyPrivateObject(readyResult.objectKey, lateDailyKey);
      assert.equal((await listPrivateObjectKeysByPrefix(readyPrefix)).includes(lateDailyKey), true);

      // Day 2 03:00 UTC daily cron (via real GET /api/cron/media-cleanup at now ≈ tReal, +24h after Day 1)
      const day2CronRes = await cronCleanupGet(
        new Request("https://anei.test/api/cron/media-cleanup", {
          headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
        }),
      );
      assert.equal(day2CronRes.status, 200);
      const day2Json = (await day2CronRes.json()) as { deletedObjectCount: number; cleanedCount: number };
      assert.equal(day2Json.deletedObjectCount >= 1, true);
      assert.equal(day2Json.cleanedCount >= 1, true);

      assert.equal((await headPrivateObjectMetadata(lateDailyKey)).exists, false);
      assert.equal((await headPrivateObjectMetadata(readyResult.objectKey)).exists, true);
      const lessonAfter = (await db.query(`SELECT video_url FROM lessons WHERE id = $1`, [lessonId])).rows[0];
      assert.equal(lessonAfter.video_url, readyResult.objectKey);
      const day2Row = (
        await db.query(
          `SELECT storage_cleanup_status, storage_cleanup_next_retry_at FROM video_assets WHERE id = $1`,
          [readySession.assetId],
        )
      ).rows[0];
      assert.equal(day2Row.storage_cleanup_status, "CLEANED");
      assert.equal(day2Row.storage_cleanup_next_retry_at, null);

      // -----------------------------------------------------------------------
      // 3. Backlog progression across successive daily cron invocations:
      //    5 due assets + one multi-orphan prefix drained fairly under strict
      //    per-run batchSize=2, maxStorageOperations=4, maxDeletesPerAsset=2.
      // -----------------------------------------------------------------------
      const backlogSessions = await Promise.all([
        createStagedUpload("q1.mp4"),
        createStagedUpload("q2.mp4"),
        createStagedUpload("q3.mp4"),
        createStagedUpload("q4.mp4"),
        createStagedUpload("q5.mp4"),
      ]);
      const multiPrefix = prefixFromStagingKey(backlogSessions[0].objectKey!);
      for (let i = 0; i < 4; i++) {
        await copyPrivateObject(readyResult.objectKey, `${multiPrefix}pub-${crypto.randomUUID()}.mp4`);
      }

      const fifteenDaysAgo = new Date(tReal.getTime() - 360 * 60 * 60 * 1000);
      await db.query(`UPDATE video_assets SET updated_at = $1 WHERE id = ANY($2)`, [
        fifteenDaysAgo,
        backlogSessions.map((s) => s.assetId),
      ]);

      let dailyRuns = 0;
      const dailyTrace: Array<{ day: number; claimed: number; cleaned: number; retry: number; ops: number; budgetExhausted: boolean }> = [];
      for (let day = 0; day < 12; day++) {
        const scheduledAt = new Date(tReal.getTime() - (11 - day) * 24 * 60 * 60 * 1000);
        const pass = await cleanupR2AbandonedAndStaleAssets({
          now: scheduledAt,
          batchSize: 2,
          maxStorageOperations: 4,
          maxDeletesPerAsset: 2,
          timeBudgetMs: 10_000,
        });
        dailyTrace.push({
          day,
          claimed: pass.claimedCount,
          cleaned: pass.cleanedCount,
          retry: pass.retryScheduledCount,
          ops: pass.storageOperationsCount,
          budgetExhausted: pass.budgetExhausted,
        });
        if (pass.claimedCount === 0) break;
        dailyRuns += 1;
      }
      assert.equal(dailyRuns >= 3, true, `Backlog should progress cleanly across multiple daily runs: ${JSON.stringify(dailyTrace)}`);

      const finalBacklogRows = (
        await db.query(
          `SELECT id, status, storage_cleanup_status, storage_cleanup_attempts, storage_cleanup_last_error, storage_cleanup_next_retry_at
           FROM video_assets WHERE id = ANY($1)`,
          [backlogSessions.map((s) => s.assetId)],
        )
      ).rows;
      for (const row of finalBacklogRows) {
        assert.equal(row.status, "ERROR", `Unexpected status for row ${JSON.stringify(row)} trace=${JSON.stringify(dailyTrace)}`);
        assert.equal(
          row.storage_cleanup_status,
          "CLEANED",
          `Unexpected cleanup status for row ${JSON.stringify(row)} trace=${JSON.stringify(dailyTrace)}`,
        );
      }
      assert.equal((await listPrivateObjectKeysByPrefix(multiPrefix)).length, 0);
      for (const s of backlogSessions) {
        assert.equal((await headPrivateObjectMetadata(s.objectKey!)).exists, false);
      }

      // -----------------------------------------------------------------------
      // 4. Stalled PostgreSQL Claim query (real PG statement_timeout via row
      //    BEFORE UPDATE trigger calling pg_sleep):
      //    Cron aborts cleanly within budget, releases all row locks (FOR UPDATE
      //    NOWAIT succeeds), keeps asset UPLOADING/PENDING, and recovers when clean.
      // -----------------------------------------------------------------------
      const claimStallSession = await createStagedUpload("pg-claim-stall.mp4");
      await db.query(`UPDATE video_assets SET updated_at = $1 WHERE id = $2`, [
        eightHoursAgo,
        claimStallSession.assetId,
      ]);

      const trigSuffix = suffix.replace(/[^a-z0-9]/gi, "");
      const claimSleepFn = `anei_p09_claim_sleep_${trigSuffix}`;
      const claimSleepTrig = `anei_p09_claim_sleep_trg_${trigSuffix}`;
      await db.query(`
        CREATE OR REPLACE FUNCTION ${claimSleepFn}() RETURNS trigger AS $$
        BEGIN
          IF NEW.id = '${claimStallSession.assetId}' THEN
            PERFORM pg_sleep(5);
          END IF;
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
      `);
      await db.query(`
        CREATE TRIGGER ${claimSleepTrig}
        BEFORE UPDATE ON video_assets
        FOR EACH ROW EXECUTE FUNCTION ${claimSleepFn}();
      `);

      try {
        const claimStart = Date.now();
        const claimStallRes = await cronCleanupGet(
          new Request("https://anei.test/api/cron/media-cleanup", {
            headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
          }),
        );
        const claimElapsed = Date.now() - claimStart;
        assert.equal(claimStallRes.status, 200);
        const claimStallJson = (await claimStallRes.json()) as {
          ok: boolean;
          claimedCount: number;
          cleanedCount: number;
          dbTimeoutCount: number;
          budgetExhausted: boolean;
        };
        assert.equal(claimStallJson.ok, true);
        assert.equal(claimStallJson.claimedCount, 0);
        assert.equal(claimStallJson.cleanedCount, 0);
        assert.equal(claimStallJson.dbTimeoutCount, 1);
        assert.equal(claimStallJson.budgetExhausted, true);
        assert.equal(claimElapsed < 1200, true, `Stalled PG claim must abort within budget, took ${claimElapsed}ms`);

        // Confirm PostgreSQL row locks are immediately released and row remained untouched
        await db.query("BEGIN");
        const nowaitClaimCheck = await db.query(
          `SELECT id, status, storage_cleanup_status FROM video_assets WHERE id = $1 FOR UPDATE NOWAIT`,
          [claimStallSession.assetId],
        );
        assert.equal(nowaitClaimCheck.rows[0].status, "UPLOADING");
        assert.equal(nowaitClaimCheck.rows[0].storage_cleanup_status, "PENDING");
        await db.query("ROLLBACK");
        assert.equal((await headPrivateObjectMetadata(claimStallSession.objectKey!)).exists, true);
      } finally {
        await db.query(`DROP TRIGGER IF EXISTS ${claimSleepTrig} ON video_assets`).catch(() => undefined);
        await db.query(`DROP FUNCTION IF EXISTS ${claimSleepFn}()`).catch(() => undefined);
      }

      // After DB clears, cron expires + deletes the asset cleanly (then finalize past grace)
      const claimRecovered = await cronCleanupGet(
        new Request("https://anei.test/api/cron/media-cleanup", {
          headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
        }),
      );
      assert.equal(claimRecovered.status, 200);
      assert.equal((await headPrivateObjectMetadata(claimStallSession.objectKey!)).exists, false);
      await db.query(
        `UPDATE video_assets SET updated_at = $1, storage_cleanup_next_retry_at = $2 WHERE id = $3`,
        [new Date(tReal.getTime() - 25 * 60 * 60 * 1000), new Date(tReal.getTime() - 1000), claimStallSession.assetId],
      );
      await cronCleanupGet(
        new Request("https://anei.test/api/cron/media-cleanup", {
          headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
        }),
      );
      assert.equal(
        (await db.query(`SELECT storage_cleanup_status FROM video_assets WHERE id = $1`, [claimStallSession.assetId])).rows[0]
          .storage_cleanup_status,
        "CLEANED",
      );

      // -----------------------------------------------------------------------
      // 5. Blocked/stalled PostgreSQL Finalization query (FOR UPDATE row lock
      //    held by another PG session during outcome persistence):
      //    Storage finishes within reserved budget, blocked Outcome TX times out
      //    inside dbReserveMs without marking CLEANED, row locks are absent after
      //    return, and Claim TX RETRY lease recovers safely once lease expires.
      // -----------------------------------------------------------------------
      const finalizeBlockSession = await createStagedUpload("pg-finalize-block.mp4");
      const tenDaysAgoFinalize = new Date(tReal.getTime() - 240 * 60 * 60 * 1000);
      const tFinalizeStart = new Date();
      // Pre-mark expired >grace so outcome TX would attempt transition to CLEANED
      await db.query(
        `UPDATE video_assets SET status = 'ERROR', updated_at = $1, storage_cleanup_status = 'PENDING' WHERE id = $2`,
        [tenDaysAgoFinalize, finalizeBlockSession.assetId],
      );

      const blockerClient = new Client({ connectionString: dbUrl });
      await blockerClient.connect();
      try {
        const finalizeStartMs = Date.now();
        const finalizeResult = await cleanupR2AbandonedAndStaleAssets({
          now: tFinalizeStart,
          timeBudgetMs: 750,
          dbReserveMs: 250,
          leaseMs: 120_000,
          storageOps: {
            deletePrivateObject: async (key, opts) => {
              await deletePrivateObject(key, opts);
              // Hold real PG row lock on this asset before outcome persistence TX runs
              await blockerClient.query("BEGIN");
              await blockerClient.query(`SELECT id FROM video_assets WHERE id = $1 FOR UPDATE`, [
                finalizeBlockSession.assetId,
              ]);
            },
          },
        });
        const finalizeElapsed = Date.now() - finalizeStartMs;
        assert.equal(finalizeResult.claimedCount, 1);
        assert.equal(finalizeResult.deletedObjectCount >= 1, true);
        assert.equal(finalizeResult.cleanedCount, 0, "Failed final persistence must never report CLEANED");
        assert.equal(finalizeResult.failedCount, 1);
        assert.equal(finalizeResult.dbTimeoutCount, 1);
        assert.equal(finalizeResult.budgetExhausted, true);
        assert.equal(finalizeElapsed < 1200, true, `Blocked finalization must return within budget, took ${finalizeElapsed}ms`);

        await blockerClient.query("ROLLBACK");

        // Confirm no lingering locks and row preserved Claim TX RETRY lease
        await db.query("BEGIN");
        const nowaitFinalizeCheck = await db.query(
          `SELECT status, storage_cleanup_status, storage_cleanup_next_retry_at
           FROM video_assets WHERE id = $1 FOR UPDATE NOWAIT`,
          [finalizeBlockSession.assetId],
        );
        await db.query("ROLLBACK");
        assert.equal(nowaitFinalizeCheck.rows[0].status, "ERROR");
        assert.equal(nowaitFinalizeCheck.rows[0].storage_cleanup_status, "RETRY");
        assert.equal(
          new Date(nowaitFinalizeCheck.rows[0].storage_cleanup_next_retry_at).getTime() > tFinalizeStart.getTime(),
          true,
        );

        // Inside lease window -> skipped cleanly; after lease expiry -> cron marks CLEANED
        const insideLease = await cleanupR2AbandonedAndStaleAssets({ now: tFinalizeStart });
        assert.equal(insideLease.claimedCount, 0);

        await db.query(
          `UPDATE video_assets SET storage_cleanup_next_retry_at = $1 WHERE id = $2`,
          [new Date(tFinalizeStart.getTime() - 1000), finalizeBlockSession.assetId],
        );
        const recoveredFinalizeRes = await cronCleanupGet(
          new Request("https://anei.test/api/cron/media-cleanup", {
            headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
          }),
        );
        assert.equal(recoveredFinalizeRes.status, 200);
        const recoveredRow = (
          await db.query(
            `SELECT storage_cleanup_status, storage_cleanup_next_retry_at FROM video_assets WHERE id = $1`,
            [finalizeBlockSession.assetId],
          )
        ).rows[0];
        assert.equal(recoveredRow.storage_cleanup_status, "CLEANED");
        assert.equal(recoveredRow.storage_cleanup_next_retry_at, null);
      } finally {
        await blockerClient.query("ROLLBACK").catch(() => undefined);
        await blockerClient.end().catch(() => undefined);
      }
    } finally {
      await db.query(`DELETE FROM video_assets WHERE course_id = $1`, [courseId]);
      await db.query(`DELETE FROM lessons WHERE id = $1`, [lessonId]);
      await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]);
      await db.query(`DELETE FROM "user" WHERE id = $1`, [adminId]);
      await db.query(`SELECT pg_advisory_unlock(9090909)`).catch(() => undefined);
      await db.end();
      await stub.close();
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  },
);
