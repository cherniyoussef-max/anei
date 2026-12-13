/**
 * Integration tests verifying finite S3/R2 client timeouts across every
 * operation executed inside completeR2VideoUpload while holding PostgreSQL's
 * per-asset FOR UPDATE row lock: HEAD, Range GET (headers and streaming body),
 * CopyObject before remote write, and CopyObject after remote write (timed-out
 * response) with PUT replay immutability on recovery.
 */
import http from "node:http";
import crypto from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "pg";

const dbUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

type StubStallMode =
  | null
  | "head"
  | "range_get_headers"
  | "range_get_body"
  | "copy_before_write"
  | "copy_after_write_timeout";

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

function makeMiddleGapMp4(durationSeconds: number, markerByte: number): Buffer {
  const timescale = 1000;
  const ftyp = makeBox("ftyp", Buffer.from("isom\0\0\x02\0isom"));
  const moov = makeBox("moov", makeMvhdV0(timescale, durationSeconds * timescale));
  const mdat = makeBox("mdat", new Uint8Array(140 * 1024).fill(markerByte));
  const free = makeBox("free", new Uint8Array(320 * 1024).fill(0x22));
  return Buffer.concat([ftyp, mdat, moov, free]);
}

function startStallingS3Stub() {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  let stallMode: StubStallMode = null;
  let copyRequestCount = 0;
  const abortedCounts = { head: 0, rangeGet: 0, copy: 0 };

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
        copyRequestCount += 1;
        if (stallMode === "copy_before_write") {
          res.on("close", () => {
            if (!res.writableEnded) abortedCounts.copy += 1;
          });
          return;
        }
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
        if (stallMode === "copy_after_write_timeout") {
          res.on("close", () => {
            if (!res.writableEnded) abortedCounts.copy += 1;
          });
          return;
        }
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

    if (req.method === "HEAD" && stallMode === "head") {
      res.on("close", () => {
        if (!res.writableEnded) abortedCounts.head += 1;
      });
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
        if (stallMode === "range_get_headers") {
          res.on("close", () => {
            if (!res.writableEnded) abortedCounts.rangeGet += 1;
          });
          return;
        }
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
        if (stallMode === "range_get_body") {
          res.write(slice.subarray(0, Math.min(4, slice.length)));
          res.on("close", () => {
            if (!res.writableEnded) abortedCounts.rangeGet += 1;
          });
          return;
        }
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
    setStallMode(mode: StubStallMode) {
      stallMode = mode;
    },
    getCopyRequestCount() {
      return copyRequestCount;
    },
    resetCopyRequestCount() {
      copyRequestCount = 0;
    },
    getAbortedCounts() {
      return { ...abortedCounts };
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

test(
  "Phase 09 R2 completion storage timeouts: stalled HEAD, Range GET, and CopyObject abort promptly, release FOR UPDATE lock, and recover safely",
  { skip: !dbUrl },
  async () => {
    const stub = startStallingS3Stub();
    const s3Endpoint = await stub.listen();
    const bucket = "anei-r2-timeout-test";

    // Set storage env vars BEFORE dynamic server imports so src/server/env parses stub endpoint.
    delete process.env.STORAGE_CONNECTION_TIMEOUT_MS;
    delete process.env.STORAGE_SOCKET_TIMEOUT_MS;
    delete process.env.STORAGE_REQUEST_TIMEOUT_MS;
    delete process.env.STORAGE_COPY_TIMEOUT_MS;
    process.env.STORAGE_PROVIDER = "s3-compatible";
    process.env.STORAGE_ENDPOINT = s3Endpoint;
    process.env.STORAGE_BUCKET = bucket;
    process.env.STORAGE_REGION = "us-east-1";
    process.env.STORAGE_FORCE_PATH_STYLE = "true";
    process.env.STORAGE_ACCESS_KEY_ID = "minioadmin";
    process.env.STORAGE_SECRET_ACCESS_KEY = "minioadmin";

    const db = new Client({ connectionString: dbUrl });
    await db.connect();

    const suffix = crypto.randomUUID().slice(0, 8);
    const adminId = crypto.randomUUID();
    const courseId = crypto.randomUUID();

    try {
      const { createDirectUploadSession, completeR2VideoUpload } = await import("@/server/media/cloudflare-stream");
      const { getStorageTimeouts, headPrivateObjectMetadata } = await import("@/server/storage");

      // Verify finite explicit default timeouts before applying short deterministic test deadlines.
      const defaults = getStorageTimeouts();
      assert.equal(defaults.connectionTimeoutMs, 3_000);
      assert.equal(defaults.socketTimeoutMs, 5_000);
      assert.equal(defaults.requestTimeoutMs, 5_000);
      assert.equal(defaults.copyTimeoutMs, 15_000);
      assert.equal(defaults.maxAttempts, 2);

      process.env.STORAGE_CONNECTION_TIMEOUT_MS = "250";
      process.env.STORAGE_SOCKET_TIMEOUT_MS = "250";
      process.env.STORAGE_REQUEST_TIMEOUT_MS = "200";
      process.env.STORAGE_COPY_TIMEOUT_MS = "250";

      await db.query(
        `INSERT INTO "user" (id, name, email, email_verified, role, locale, created_at, updated_at)
         VALUES ($1, 'Timeout Admin', $2, true, 'USER', 'fr', now(), now())`,
        [adminId, `r2-timeout-${suffix}@anei.test`],
      );
      await db.query(
        `INSERT INTO courses
          (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
           category, level, mode, trainer_name, duration_minutes, price_millimes, published, featured,
           objectives, created_at, updated_at)
         VALUES ($1,$2,'Cours Timeout','دورة','Sum','ملخص','Desc','وصف','test','beginner','online',
                 'ANEI',10,5000,true,false,'{"fr":[],"ar":[]}'::jsonb,now(),now())`,
        [courseId, `r2-timeout-${suffix}`],
      );

      async function createStagedAsset(durationSeconds: number, markerByte: number) {
        const bytes = makeMiddleGapMp4(durationSeconds, markerByte);
        const session = await createDirectUploadSession({
          filename: `stall-${durationSeconds}s.mp4`,
          fileSizeBytes: bytes.length,
          mimeType: "video/mp4",
          courseId,
          lessonId: null,
          adminId,
        });
        const putRes = await fetch(session.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": "video/mp4" },
          body: new Uint8Array(bytes),
        });
        assert.equal(putRes.ok, true);
        return { session, bytes, finalKey: session.objectKey!.slice("staging/".length) };
      }

      async function assertLockReleasedAndUploading(assetId: string) {
        const checkDb = new Client({ connectionString: dbUrl });
        await checkDb.connect();
        try {
          const row = await checkDb.query(
            `SELECT status FROM video_assets WHERE id = $1 FOR UPDATE NOWAIT`,
            [assetId],
          );
          assert.equal(row.rows[0].status, "UPLOADING");
        } finally {
          await checkDb.end();
        }
      }

      // 1. Stalled HEAD: aborts within deadline, cancels HTTP request, rolls back tx & releases
      //    FOR UPDATE lock so a queued concurrent waiter immediately acquires the lock and succeeds.
      const headCase = await createStagedAsset(17, 0x12);
      stub.setStallMode("head");
      const headStart = performance.now();
      const headStallPromise = completeR2VideoUpload({ assetId: headCase.session.assetId, adminId }).finally(() => {
        stub.setStallMode(null);
      });
      await new Promise((resolve) => setTimeout(resolve, 40));
      const headWaiter = completeR2VideoUpload({ assetId: headCase.session.assetId, adminId });

      const [headFirstOutcome, headSecondOutcome] = await Promise.allSettled([headStallPromise, headWaiter]);
      assert.equal(headFirstOutcome.status, "rejected");
      assert.match(String(headFirstOutcome.reason), /STORAGE_TIMEOUT/);
      assert.ok(performance.now() - headStart < 1_500);
      assert.ok(stub.getAbortedCounts().head >= 1, "Aborted HEAD request must close cleanly on wire");

      assert.equal(headSecondOutcome.status, "fulfilled");
      assert.equal(headSecondOutcome.value.durationSeconds, 17);
      assert.equal(headSecondOutcome.value.objectKey, headCase.finalKey);

      // 2. Stalled Range GET (both header stall & 206 stream body stall): aborts, releases lock, retry succeeds
      const rangeCase = await createStagedAsset(21, 0x24);
      stub.setStallMode("range_get_headers");
      const rangeHeaderStart = performance.now();
      await assert.rejects(
        () => completeR2VideoUpload({ assetId: rangeCase.session.assetId, adminId }),
        /STORAGE_TIMEOUT/,
      );
      assert.ok(performance.now() - rangeHeaderStart < 1_500);
      assert.ok(stub.getAbortedCounts().rangeGet >= 1);
      await assertLockReleasedAndUploading(rangeCase.session.assetId);

      const abortsBeforeBodyStall = stub.getAbortedCounts().rangeGet;
      stub.setStallMode("range_get_body");
      const rangeBodyStart = performance.now();
      await assert.rejects(
        () => completeR2VideoUpload({ assetId: rangeCase.session.assetId, adminId }),
        /STORAGE_TIMEOUT/,
      );
      assert.ok(performance.now() - rangeBodyStart < 1_500);
      assert.ok(stub.getAbortedCounts().rangeGet > abortsBeforeBodyStall, "Stalled 206 body stream must abort");
      await assertLockReleasedAndUploading(rangeCase.session.assetId);

      stub.setStallMode(null);
      const rangeRecovered = await completeR2VideoUpload({ assetId: rangeCase.session.assetId, adminId });
      assert.equal(rangeRecovered.durationSeconds, 21);

      // 3. Stalled CopyObject BEFORE remote copy writes finalKey -> aborts, finalKey absent, retry succeeds
      const copyPreCase = await createStagedAsset(37, 0x36);
      stub.setStallMode("copy_before_write");
      const copyPreStart = performance.now();
      await assert.rejects(
        () => completeR2VideoUpload({ assetId: copyPreCase.session.assetId, adminId }),
        /STORAGE_TIMEOUT/,
      );
      assert.ok(performance.now() - copyPreStart < 1_500);
      assert.ok(stub.getAbortedCounts().copy >= 1);
      await assertLockReleasedAndUploading(copyPreCase.session.assetId);
      stub.setStallMode(null);
      assert.equal((await headPrivateObjectMetadata(copyPreCase.finalKey)).exists, false);

      const copyPreRecovered = await completeR2VideoUpload({ assetId: copyPreCase.session.assetId, adminId });
      assert.equal(copyPreRecovered.durationSeconds, 37);

      // 4. Stalled CopyObject AFTER remote copy succeeded (response timed out):
      //    retry detects already-published 29s finalKey without copying replayed 11s staging payload.
      const copyPostCase = await createStagedAsset(29, 0x48);
      const abortsBeforePostCopy = stub.getAbortedCounts().copy;
      stub.setStallMode("copy_after_write_timeout");
      const copyPostStart = performance.now();
      await assert.rejects(
        () => completeR2VideoUpload({ assetId: copyPostCase.session.assetId, adminId }),
        /STORAGE_TIMEOUT/,
      );
      assert.ok(performance.now() - copyPostStart < 1_500);
      assert.ok(stub.getAbortedCounts().copy > abortsBeforePostCopy);
      await assertLockReleasedAndUploading(copyPostCase.session.assetId);

      stub.setStallMode(null);
      assert.equal((await headPrivateObjectMetadata(copyPostCase.finalKey)).exists, true);

      const tampered11s = makeMiddleGapMp4(11, 0x7a);
      assert.equal(tampered11s.length, copyPostCase.bytes.length);
      assert.equal(
        (
          await fetch(copyPostCase.session.uploadUrl, {
            method: "PUT",
            headers: { "Content-Type": "video/mp4" },
            body: new Uint8Array(tampered11s),
          })
        ).ok,
        true,
      );

      stub.resetCopyRequestCount();
      const postCopyRecovered = await completeR2VideoUpload({
        assetId: copyPostCase.session.assetId,
        adminId,
        durationSeconds: 11,
      });
      assert.equal(stub.getCopyRequestCount(), 0, "Retry must verify existing finalKey instead of re-copying");
      assert.equal(postCopyRecovered.objectKey, copyPostCase.finalKey);
      assert.equal(postCopyRecovered.durationSeconds, 29);
      assert.equal((await headPrivateObjectMetadata(copyPostCase.session.objectKey!)).exists, false);

      const finalRes = await fetch(postCopyRecovered.previewUrl!);
      assert.equal(finalRes.status, 200);
      assert.deepEqual(
        Buffer.from(await finalRes.arrayBuffer()),
        copyPostCase.bytes,
        "Recovered playback after timed-out CopyObject response must serve exact originally copied 29s bytes",
      );
    } finally {
      stub.setStallMode(null);
      await db.query(`DELETE FROM video_assets WHERE course_id = $1`, [courseId]);
      await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]);
      await db.query(`DELETE FROM "user" WHERE id = $1`, [adminId]);
      await db.end();
      await stub.close();
    }
  },
);
