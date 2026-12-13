/**
 * Integration tests for Phase 09 R2 staging -> immutable publish pipeline,
 * upload/metadata failures (including malformed MP4, zero-timescale MP4, and
 * moov outside head-64KB/tail-256KB), presigned PUT replay immutability,
 * idempotent completion retries, staged replacement, unauthorized boundaries,
 * and learner progress/playback entitlement.
 *
 * Uses TEST_S3_ENDPOINT when provided (e.g. a disposable Docker MinIO service),
 * otherwise launches an in-process S3-compatible HTTP server on 127.0.0.1 so
 * real AWS SDK S3Client PUT / CopyObject / DeleteObject / HEAD / Range GET
 * wire calls run cleanly in CI.
 */
import http from "node:http";
import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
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

function makeSyntheticMp4(
  durationSeconds: number,
  options?: { timescale?: number; markerByte?: number; middleGapLayout?: boolean },
): Buffer {
  const timescale = options?.timescale ?? 1000;
  const durationUnits = timescale > 0 ? durationSeconds * timescale : 10_000;
  const ftyp = makeBox("ftyp", Buffer.from("isom\0\0\x02\0isom"));
  const moov = makeBox("moov", makeMvhdV0(timescale, durationUnits));
  if (options?.middleGapLayout) {
    // moov strictly outside first-64KB head sample and last-256KB tail sample
    const mdat = makeBox("mdat", new Uint8Array(140 * 1024).fill(options?.markerByte ?? 0x11));
    const free = makeBox("free", new Uint8Array(320 * 1024).fill(0x22));
    return Buffer.concat([ftyp, mdat, moov, free]);
  }
  const mdat = makeBox("mdat", new Uint8Array(256).fill(options?.markerByte ?? 0x11));
  return Buffer.concat([ftyp, moov, mdat]);
}

function startS3CompatibleStub() {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const authHeader = req.headers.authorization || "";
    const sigQuery = reqUrl.searchParams.get("X-Amz-Signature");
    const isSigned = authHeader.includes("AWS4-HMAC-SHA256") || Boolean(sigQuery);
    if (!isSigned) {
      res.writeHead(403, { "Content-Type": "application/xml" });
      res.end("<Error><Code>AccessDenied</Code></Error>");
      return;
    }

    const key = decodeURIComponent(reqUrl.pathname.replace(/^\/+/, ""));
    if (req.method === "PUT") {
      if (reqUrl.searchParams.has("x-amz-checksum-crc32") || reqUrl.searchParams.has("x-amz-sdk-checksum-algorithm")) {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end("Flexible checksum parameters unsupported");
        return;
      }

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
      const matchedKeys = [...objects.keys()]
        .filter((fullKey) => fullKey.startsWith(fullPrefix))
        .map((fullKey) => (bucketPrefix && fullKey.startsWith(bucketPrefix) ? fullKey.slice(bucketPrefix.length) : fullKey))
        .sort();
      const contentsXml = matchedKeys
        .map((itemKey) => `<Contents><Key>${itemKey}</Key></Contents>`)
        .join("");
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(
        `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${bucketName}</Name><Prefix>${listPrefix}</Prefix><KeyCount>${matchedKeys.length}</KeyCount><IsTruncated>false</IsTruncated>${contentsXml}</ListBucketResult>`,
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

test(
  "Phase 09 R2 pipeline: staging->immutable publish, replay immutability, strict MP4 metadata, staged replacement, and telemetry",
  { skip: !dbUrl },
  async () => {
    const stub = process.env.TEST_S3_ENDPOINT ? null : startS3CompatibleStub();
    const s3Endpoint = process.env.TEST_S3_ENDPOINT || (await stub!.listen());
    const bucket = process.env.TEST_S3_BUCKET || "anei-r2-integration-test";

    process.env.STORAGE_PROVIDER = "s3-compatible";
    process.env.STORAGE_ENDPOINT = s3Endpoint;
    process.env.STORAGE_BUCKET = bucket;
    process.env.STORAGE_REGION = "us-east-1";
    process.env.STORAGE_FORCE_PATH_STYLE = "true";
    process.env.STORAGE_ACCESS_KEY_ID = process.env.TEST_S3_ACCESS_KEY_ID || "minioadmin";
    process.env.STORAGE_SECRET_ACCESS_KEY = process.env.TEST_S3_SECRET_ACCESS_KEY || "minioadmin";

    const db = new Client({ connectionString: dbUrl });
    await db.connect();

    const suffix = crypto.randomUUID().slice(0, 8);
    const adminAId = crypto.randomUUID();
    const adminBId = crypto.randomUUID();
    const entitledLearnerId = crypto.randomUUID();
    const nonEntitledLearnerId = crypto.randomUUID();
    const courseId = crypto.randomUUID();
    const lessonId = crypto.randomUUID();
    const enrollmentId = crypto.randomUUID();

    try {
      const {
        createDirectUploadSession,
        completeR2VideoUpload,
        findReadyVideoAssetInTx,
        linkLessonVideoAssetInTx,
      } = await import("@/server/media/cloudflare-stream");
      const {
        copyPrivateObject,
        headPrivateObjectMetadata,
        listPrivateObjectKeysByPrefix,
      } = await import("@/server/storage");
      const { getPublishedCourse } = await import("@/server/queries/catalog");
      const { getLearningCourse, getLessonForPlayback } = await import("@/server/queries/account");
      const { updateLessonProgress } = await import("@/server/services/progress");
      const { db: drizzleDb } = await import("@/server/db");
      const { lessons } = await import("@/server/db/schema");
      const { eq } = await import("drizzle-orm");

      for (const [id, role, emailPrefix] of [
        [adminAId, "USER", "r2-admin-a"],
        [adminBId, "USER", "r2-admin-b"],
        [entitledLearnerId, "USER", "r2-entitled"],
        [nonEntitledLearnerId, "USER", "r2-outsider"],
      ] as const) {
        await db.query(
          `INSERT INTO "user" (id, name, email, email_verified, role, locale, created_at, updated_at)
           VALUES ($1, $2, $3, true, $4, 'fr', now(), now())`,
          [id, emailPrefix, `${emailPrefix}-${suffix}@anei.test`, role],
        );
      }

      const slug = `r2-pipeline-${suffix}`;
      await db.query(
        `INSERT INTO courses
          (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
           category, level, mode, trainer_name, duration_minutes, price_millimes, published, featured,
           objectives, created_at, updated_at)
         VALUES ($1,$2,'Cours R2','دورة','Sum','ملخص','Desc','وصف','test','beginner','online',
                 'ANEI',10,5000,true,false,'{"fr":[],"ar":[]}'::jsonb,now(),now())`,
        [courseId, slug],
      );
      await db.query(
        `INSERT INTO enrollments (id, user_id, course_id, status, source, progress_percent, enrolled_at)
         VALUES ($1, $2, $3, 'active', 'MANUAL', 0, now())`,
        [enrollmentId, entitledLearnerId, courseId],
      );

      // Middle-gap MP4 (~460KB) where moov/mvhd sits outside first-64KB and last-256KB samples
      const mp4_42s = makeSyntheticMp4(42, { markerByte: 0x33, middleGapLayout: true });
      const sameLenTamperedMp4 = makeSyntheticMp4(3, { markerByte: 0x77, middleGapLayout: true });
      assert.equal(sameLenTamperedMp4.length, mp4_42s.length);
      const mp4_5s = await readFile("public/demo/avs-practice.mp4");

      // 1. Upload session targets staging key (`staging/course/...`)
      const session1 = await createDirectUploadSession({
        filename: "first-42s.mp4",
        fileSizeBytes: mp4_42s.length,
        mimeType: "video/mp4",
        durationSeconds: 1, // forged short client duration
        courseId,
        adminId: adminAId,
      });
      assert.equal(session1.provider, "CLOUDFLARE_R2");
      assert.equal(session1.method, "PUT");
      assert.ok(session1.objectKey?.startsWith("staging/course/"), "Presigned PUT must target staging/");
      const publishPrefix1 = `${session1.objectKey!.slice("staging/".length).replace(/\.mp4$/i, "")}/`;
      const putUrl1 = new URL(session1.uploadUrl);
      assert.equal(putUrl1.searchParams.has("x-amz-checksum-crc32"), false);

      // 2. Interrupted upload A: complete before PUT -> R2_OBJECT_NOT_FOUND
      await assert.rejects(
        () => completeR2VideoUpload({ assetId: session1.assetId, adminId: adminAId, durationSeconds: 1 }),
        /R2_OBJECT_NOT_FOUND/,
      );

      // 3. Interrupted upload B: wrong-sized PUT is rejected by signed Content-Length on S3/MinIO,
      //    and a truncated object in staging triggers UPLOAD_SIZE_MISMATCH and remains UPLOADING
      const { S3Client, PutObjectCommand } = await import("@aws-sdk/client-s3");
      const s3Direct = new S3Client({
        region: "us-east-1",
        endpoint: s3Endpoint,
        forcePathStyle: true,
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
        credentials: {
          accessKeyId: process.env.STORAGE_ACCESS_KEY_ID!,
          secretAccessKey: process.env.STORAGE_SECRET_ACCESS_KEY!,
        },
      });
      await s3Direct.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: session1.objectKey!,
          Body: new Uint8Array(mp4_42s.subarray(0, 64)),
          ContentType: "video/mp4",
        }),
      );
      await assert.rejects(
        () => completeR2VideoUpload({ assetId: session1.assetId, adminId: adminAId, durationSeconds: 1 }),
        /UPLOAD_SIZE_MISMATCH/,
      );
      assert.equal((await db.query(`SELECT status FROM video_assets WHERE id = $1`, [session1.assetId])).rows[0].status, "UPLOADING");

      // 4. Reject malformed MP4 and zero-timescale MP4 without ever trusting client duration
      const malformedBytes = Buffer.alloc(mp4_42s.length, 0x58); // non-MP4 garbage with matching byte length
      assert.equal((await fetch(session1.uploadUrl, { method: "PUT", headers: { "Content-Type": "video/mp4" }, body: new Uint8Array(malformedBytes) })).ok, true);
      await assert.rejects(
        () => completeR2VideoUpload({ assetId: session1.assetId, adminId: adminAId, durationSeconds: 15 }),
        /INVALID_VIDEO_METADATA/,
      );
      assert.equal((await db.query(`SELECT status FROM video_assets WHERE id = $1`, [session1.assetId])).rows[0].status, "UPLOADING");
      assert.deepEqual(await listPrivateObjectKeysByPrefix(publishPrefix1), []);

      const zeroTimescaleMp4 = makeSyntheticMp4(42, { timescale: 0, middleGapLayout: true });
      assert.equal(zeroTimescaleMp4.length, mp4_42s.length);
      assert.equal((await fetch(session1.uploadUrl, { method: "PUT", headers: { "Content-Type": "video/mp4" }, body: new Uint8Array(zeroTimescaleMp4) })).ok, true);
      await assert.rejects(
        () => completeR2VideoUpload({ assetId: session1.assetId, adminId: adminAId, durationSeconds: 15 }),
        /INVALID_VIDEO_METADATA/,
      );
      assert.equal((await db.query(`SELECT status FROM video_assets WHERE id = $1`, [session1.assetId])).rows[0].status, "UPLOADING");
      assert.deepEqual(await listPrivateObjectKeysByPrefix(publishPrefix1), []);

      // 5. Retry upload with valid middle-gap 42s MP4 -> cross-admin 403 -> immutable publish to per-attempt final key
      const fullPut = await fetch(session1.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4" },
        body: new Uint8Array(mp4_42s),
      });
      assert.equal(fullPut.ok, true);

      await assert.rejects(
        () => completeR2VideoUpload({ assetId: session1.assetId, adminId: adminBId, durationSeconds: 42 }),
        /FORBIDDEN/,
      );

      const completed1 = await completeR2VideoUpload({
        assetId: session1.assetId,
        adminId: adminAId,
        durationSeconds: 1, // forged client claim must be ignored
      });
      assert.equal(completed1.objectKey.startsWith(publishPrefix1), true);
      assert.match(completed1.objectKey, /\/pub-[0-9a-f-]+\.mp4$/);
      assert.equal(completed1.durationSeconds, 42);
      assert.equal(completed1.idempotentReplay, undefined);
      assert.ok(completed1.previewUrl && completed1.previewUrl.includes("X-Amz-Signature="));
      assert.equal((await headPrivateObjectMetadata(session1.objectKey!)).exists, false, "Staging object must be deleted after publish");
      assert.equal((await headPrivateObjectMetadata(completed1.objectKey)).exists, true, "Immutable final key must exist");
      assert.deepEqual(await listPrivateObjectKeysByPrefix(publishPrefix1), [completed1.objectKey]);

      // 6. Attach immutable final asset to lesson with forged duration 1s -> overridden to 42s
      await drizzleDb.transaction(async (tx) => {
        const matched = await findReadyVideoAssetInTx(tx, {
          adminId: adminAId,
          mediaProvider: "internal",
          videoUrl: completed1.objectKey,
        });
        assert.ok(matched, "Expected READY video_asset to match immutable final objectKey");
        const [created] = await tx
          .insert(lessons)
          .values({
            id: lessonId,
            courseId,
            position: 1,
            titleFr: "Leçon R2",
            titleAr: "درس",
            durationSeconds: matched.durationSeconds > 0 ? matched.durationSeconds : 1,
            mediaProvider: "internal",
            videoUrl: completed1.objectKey,
            preview: false,
          })
          .returning();
        await linkLessonVideoAssetInTx(tx, {
          lessonId: created.id,
          courseId,
          matchedAssetId: matched.id,
          unlinkPrevious: false,
        });
      });

      // 7. Immutability regression: reuse the still-valid original staging PUT URL with same-length tampered bytes
      const replayPut = await fetch(session1.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4" },
        body: new Uint8Array(sameLenTamperedMp4),
      });
      assert.equal(replayPut.ok, true);

      const retry1 = await completeR2VideoUpload({
        assetId: session1.assetId,
        adminId: adminAId,
        durationSeconds: 3,
      });
      assert.equal(retry1.idempotentReplay, true);
      assert.equal(retry1.objectKey, completed1.objectKey);
      assert.equal(retry1.durationSeconds, 42);
      assert.equal((await headPrivateObjectMetadata(session1.objectKey!)).exists, false, "Replay staging copy must be cleaned up");

      // 8. Unauthorized vs entitled learner playback STILL serves the originally verified 42s bytes
      const outsiderCatalog = await getPublishedCourse(slug);
      assert.ok(outsiderCatalog);
      assert.equal(outsiderCatalog.lessons[0]?.videoUrl, null);
      assert.equal(await getLearningCourse(nonEntitledLearnerId, slug), null);
      assert.equal((await getLessonForPlayback(nonEntitledLearnerId, lessonId))?.entitled, false);

      const unsignedRes = await fetch(`${s3Endpoint}/${bucket}/${completed1.objectKey}`);
      assert.equal(unsignedRes.status, 403, "Raw private R2/MinIO object URL without signature must deny access");

      const workspace = await getLearningCourse(entitledLearnerId, slug);
      assert.ok(workspace);
      const signedVideoUrl = workspace.lessons[0]?.videoUrl;
      assert.ok(signedVideoUrl && signedVideoUrl.includes("X-Amz-Signature="));
      const fullDownloadRes = await fetch(signedVideoUrl);
      assert.equal(fullDownloadRes.status, 200);
      assert.deepEqual(
        Buffer.from(await fullDownloadRes.arrayBuffer()),
        mp4_42s,
        "Entitled learner playback must serve the originally verified bytes, never replayed staging bytes",
      );
      const rangeRes = await fetch(signedVideoUrl, { headers: { Range: "bytes=0-31" } });
      assert.equal(rangeRes.status, 206);
      assert.deepEqual(Buffer.from(await rangeRes.arrayBuffer()), mp4_42s.subarray(0, 32));

      // 9. Progress telemetry enforces 42s trusted duration against forged 2s completion
      const forgedProgress = await updateLessonProgress({
        userId: entitledLearnerId,
        lessonId,
        watchedSeconds: 2,
        completed: true,
      });
      assert.equal(forgedProgress.lessonCompleted, false);

      // 10. Staged video replacement (upload with lessonId: null does NOT mutate lesson before save)
      const session2 = await createDirectUploadSession({
        filename: "replacement-5s.mp4",
        fileSizeBytes: mp4_5s.length,
        mimeType: "video/mp4",
        durationSeconds: 1,
        courseId,
        lessonId: null,
        adminId: adminAId,
      });
      const put2 = await fetch(session2.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4" },
        body: new Uint8Array(mp4_5s),
      });
      assert.equal(put2.ok, true);

      const completed2 = await completeR2VideoUpload({
        assetId: session2.assetId,
        adminId: adminAId,
        durationSeconds: 1,
      });
      assert.equal(completed2.durationSeconds, 5);
      assert.ok(completed2.objectKey.startsWith("course/"));

      // Before save: lesson and old asset link remain active
      assert.equal((await db.query(`SELECT video_url, duration_seconds FROM lessons WHERE id = $1`, [lessonId])).rows[0].video_url, completed1.objectKey);
      assert.equal((await db.query(`SELECT duration_seconds FROM lessons WHERE id = $1`, [lessonId])).rows[0].duration_seconds, 42);
      assert.equal((await db.query(`SELECT lesson_id FROM video_assets WHERE id = $1`, [session1.assetId])).rows[0].lesson_id, lessonId);
      assert.equal((await db.query(`SELECT lesson_id FROM video_assets WHERE id = $1`, [session2.assetId])).rows[0].lesson_id, null);

      // Simulate explicit save transaction switching atomically to replacement asset
      await drizzleDb.transaction(async (tx) => {
        const matched = await findReadyVideoAssetInTx(tx, {
          adminId: adminAId,
          lessonId,
          mediaProvider: "internal",
          videoUrl: completed2.objectKey,
        });
        assert.ok(matched);
        await tx
          .update(lessons)
          .set({ videoUrl: completed2.objectKey, durationSeconds: matched.durationSeconds, mediaProvider: "internal", mediaRef: null })
          .where(eq(lessons.id, lessonId));
        await linkLessonVideoAssetInTx(tx, {
          lessonId,
          courseId,
          matchedAssetId: matched.id,
          unlinkPrevious: true,
        });
      });

      assert.equal((await db.query(`SELECT lesson_id FROM video_assets WHERE id = $1`, [session1.assetId])).rows[0].lesson_id, null);
      assert.equal((await db.query(`SELECT lesson_id FROM video_assets WHERE id = $1`, [session2.assetId])).rows[0].lesson_id, lessonId);
      const lessonAfterReplace = await db.query(`SELECT video_url, duration_seconds FROM lessons WHERE id = $1`, [lessonId]);
      assert.equal(lessonAfterReplace.rows[0].video_url, completed2.objectKey);
      assert.equal(lessonAfterReplace.rows[0].duration_seconds, 5);

      // 11. Progress completion now uses replaced 5s trusted duration
      await updateLessonProgress({ userId: entitledLearnerId, lessonId, positionSeconds: 0, playbackDeltaSeconds: 0, event: "play" });
      await db.query(
        `UPDATE lesson_progress SET last_telemetry_at = now() - interval '6 seconds' WHERE enrollment_id = $1 AND lesson_id = $2`,
        [enrollmentId, lessonId],
      );
      const doneAfterReplace = await updateLessonProgress({
        userId: entitledLearnerId,
        lessonId,
        positionSeconds: 5,
        playbackDeltaSeconds: 5,
        event: "ended",
        completed: true,
      });
      assert.equal(doneAfterReplace.lessonCompleted, true);

      // 12. Concurrent completion race regression: delayed copy barrier + competing same-length
      //     valid staged videos (19s vs 7s vs 31s) + still-valid presigned PUT replay.
      const mp4_19s = makeSyntheticMp4(19, { markerByte: 0x55, middleGapLayout: true });
      const mp4_7s = makeSyntheticMp4(7, { markerByte: 0x66, middleGapLayout: true });
      const mp4_31s = makeSyntheticMp4(31, { markerByte: 0x99, middleGapLayout: true });
      assert.equal(mp4_7s.length, mp4_19s.length);
      assert.equal(mp4_31s.length, mp4_19s.length);

      const concurrentSession = await createDirectUploadSession({
        filename: "concurrent-19s.mp4",
        fileSizeBytes: mp4_19s.length,
        mimeType: "video/mp4",
        durationSeconds: 3, // forged claim must be ignored
        courseId,
        lessonId: null,
        adminId: adminAId,
      });
      const concurrentPrefix = `${concurrentSession.objectKey!.slice("staging/".length).replace(/\.mp4$/i, "")}/`;
      const putConcurrentV1 = await fetch(concurrentSession.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4" },
        body: new Uint8Array(mp4_19s),
      });
      assert.equal(putConcurrentV1.ok, true);

      let notifyCopyEntered!: () => void;
      const copyEnteredPromise = new Promise<void>((resolve) => {
        notifyCopyEntered = resolve;
      });
      let releaseCopyBarrier!: () => void;
      const copyBarrierPromise = new Promise<void>((resolve) => {
        releaseCopyBarrier = resolve;
      });

      let c1CopyCalls = 0;
      let c2CopyCalls = 0;
      let c2Settled = false;

      const completion1Promise = completeR2VideoUpload({
        assetId: concurrentSession.assetId,
        adminId: adminAId,
        durationSeconds: 3,
        storageOps: {
          copyPrivateObject: async (src, dst, opts) => {
            c1CopyCalls += 1;
            await copyPrivateObject(src, dst, opts);
            notifyCopyEntered();
            await copyBarrierPromise;
          },
        },
      });

      await copyEnteredPromise;
      assert.equal(c1CopyCalls, 1, "Winner completion must hold lock and enter CopyObject once");

      // While completion1 holds FOR UPDATE and pauses inside CopyObject:
      // 1) Launch competing completion2 (claiming 7s)
      // 2) Replay still-valid presigned PUT URL with competing same-length 7s MP4 bytes
      const completion2Promise = completeR2VideoUpload({
        assetId: concurrentSession.assetId,
        adminId: adminAId,
        durationSeconds: 7,
        storageOps: {
          copyPrivateObject: async () => {
            c2CopyCalls += 1;
            throw new Error("UNEXPECTED_CONCURRENT_COPY");
          },
        },
      }).finally(() => {
        c2Settled = true;
      });

      const concurrentPutReplayV2 = await fetch(concurrentSession.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4" },
        body: new Uint8Array(mp4_7s),
      });
      assert.equal(concurrentPutReplayV2.ok, true);

      await new Promise((resolve) => setTimeout(resolve, 150));
      assert.equal(c2Settled, false, "Concurrent completion2 must block on FOR UPDATE while completion1 publishes");
      assert.equal(c2CopyCalls, 0, "Blocked completion2 must never call CopyObject before acquiring lock");

      releaseCopyBarrier();
      const [res1, res2] = await Promise.all([completion1Promise, completion2Promise]);

      assert.equal(res1.objectKey.startsWith(concurrentPrefix), true);
      assert.match(res1.objectKey, /\/pub-[0-9a-f-]+\.mp4$/);
      assert.equal(res1.durationSeconds, 19);
      assert.equal(res1.idempotentReplay, undefined);
      assert.equal(res2.objectKey, res1.objectKey);
      assert.equal(res2.durationSeconds, 19);
      assert.equal(res2.idempotentReplay, true);
      assert.equal(c2CopyCalls, 0, "Losing concurrent completion must not call CopyObject");

      // Replay still-valid PUT URL again AFTER completion with a 3rd same-length video (31s) + retry
      const postCompleteReplayV3 = await fetch(concurrentSession.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4" },
        body: new Uint8Array(mp4_31s),
      });
      assert.equal(postCompleteReplayV3.ok, true);
      const retry3 = await completeR2VideoUpload({
        assetId: concurrentSession.assetId,
        adminId: adminAId,
        durationSeconds: 31,
        storageOps: {
          copyPrivateObject: async () => {
            throw new Error("LOSING_RETRY_MUST_NOT_COPY");
          },
        },
      });
      assert.equal(retry3.idempotentReplay, true);
      assert.equal(retry3.objectKey, res1.objectKey);
      assert.equal(retry3.durationSeconds, 19);
      assert.equal((await headPrivateObjectMetadata(concurrentSession.objectKey!)).exists, false);
      assert.deepEqual(await listPrivateObjectKeysByPrefix(concurrentPrefix), [res1.objectKey]);

      const concurrentDbRow = await db.query(
        `SELECT status, duration_seconds, playback_hls_url FROM video_assets WHERE id = $1`,
        [concurrentSession.assetId],
      );
      assert.equal(concurrentDbRow.rows[0].status, "READY");
      assert.equal(concurrentDbRow.rows[0].duration_seconds, 19);
      assert.equal(concurrentDbRow.rows[0].playback_hls_url, res1.objectKey);

      // Attach published asset to a new lesson and confirm entitled playback serves exact original 19s bytes
      const concurrentLessonId = crypto.randomUUID();
      await drizzleDb.transaction(async (tx) => {
        const matched = await findReadyVideoAssetInTx(tx, {
          adminId: adminAId,
          mediaProvider: "internal",
          videoUrl: res1.objectKey,
        });
        assert.ok(matched);
        await tx.insert(lessons).values({
          id: concurrentLessonId,
          courseId,
          position: 2,
          titleFr: "Leçon R2 Concurrente",
          titleAr: "درس متزامن",
          durationSeconds: matched.durationSeconds,
          mediaProvider: "internal",
          videoUrl: res1.objectKey,
          preview: false,
        });
        await linkLessonVideoAssetInTx(tx, {
          lessonId: concurrentLessonId,
          courseId,
          matchedAssetId: matched.id,
          unlinkPrevious: false,
        });
      });

      const concurrentPlayback = await getLearningCourse(entitledLearnerId, slug);
      const concurrentLessonUrl = concurrentPlayback?.lessons.find((l) => l.id === concurrentLessonId)?.videoUrl;
      assert.ok(concurrentLessonUrl && concurrentLessonUrl.includes("X-Amz-Signature="));
      const concurrentPlayRes = await fetch(concurrentLessonUrl);
      assert.equal(concurrentPlayRes.status, 200);
      assert.deepEqual(
        Buffer.from(await concurrentPlayRes.arrayBuffer()),
        mp4_19s,
        "Entitled playback must return the exact winning 19s video bytes",
      );

      // 13. Object storage CopyObject succeeds, DB transaction fails before commit:
      //     catch deletes orphaned attempt object while DB remains UPLOADING; retry publishes
      //     a fresh unique key and sweeps any stale sibling objects on replay.
      const mp4_29s = makeSyntheticMp4(29, { markerByte: 0x44, middleGapLayout: true });
      const mp4_11s = makeSyntheticMp4(11, { markerByte: 0x88, middleGapLayout: true });
      assert.equal(mp4_11s.length, mp4_29s.length);

      const txFailSession = await createDirectUploadSession({
        filename: "tx-fail-29s.mp4",
        fileSizeBytes: mp4_29s.length,
        mimeType: "video/mp4",
        durationSeconds: 1,
        courseId,
        lessonId: null,
        adminId: adminAId,
      });
      const txFailPrefix = `${txFailSession.objectKey!.slice("staging/".length).replace(/\.mp4$/i, "")}/`;
      assert.equal(
        (
          await fetch(txFailSession.uploadUrl, {
            method: "PUT",
            headers: { "Content-Type": "video/mp4" },
            body: new Uint8Array(mp4_29s),
          })
        ).ok,
        true,
      );

      const triggerSuffix = suffix.replace(/[^a-zA-Z0-9_]/g, "");
      const fnName = `fail_ready_once_${triggerSuffix}`;
      const trigName = `trg_fail_ready_${triggerSuffix}`;
      await db.query(`
        CREATE OR REPLACE FUNCTION ${fnName}() RETURNS trigger AS $$
        BEGIN
          IF NEW.id = '${txFailSession.assetId}' AND NEW.status = 'READY' THEN
            RAISE EXCEPTION 'SIMULATED_DB_TX_FAILURE';
          END IF;
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
      `);
      await db.query(
        `CREATE TRIGGER ${trigName} BEFORE UPDATE ON video_assets FOR EACH ROW EXECUTE FUNCTION ${fnName}()`,
      );

      try {
        await assert.rejects(
          () => completeR2VideoUpload({ assetId: txFailSession.assetId, adminId: adminAId }),
          (err: unknown) => {
            const msg = String((err as { cause?: { message?: string }; message?: string })?.cause?.message ?? err);
            return msg.includes("SIMULATED_DB_TX_FAILURE");
          },
        );
      } finally {
        await db.query(`DROP TRIGGER IF EXISTS ${trigName} ON video_assets`);
        await db.query(`DROP FUNCTION IF EXISTS ${fnName}()`);
      }

      // Failed DB TX rolls back to UPLOADING and immediate catch cleanup removes orphaned attempt object
      assert.deepEqual(await listPrivateObjectKeysByPrefix(txFailPrefix), []);
      assert.equal(
        (await db.query(`SELECT status FROM video_assets WHERE id = $1`, [txFailSession.assetId])).rows[0].status,
        "UPLOADING",
      );

      // Competing PUT writes 11s payload before retry runs -> retry publishes fresh unique key with 11s bytes
      assert.equal(
        (
          await fetch(txFailSession.uploadUrl, {
            method: "PUT",
            headers: { "Content-Type": "video/mp4" },
            body: new Uint8Array(mp4_11s),
          })
        ).ok,
        true,
      );

      const recovered = await completeR2VideoUpload({
        assetId: txFailSession.assetId,
        adminId: adminAId,
        durationSeconds: 29, // forged/stale client claim ignored; reflects verified final 11s bytes
      });
      assert.equal(recovered.objectKey.startsWith(txFailPrefix), true);
      assert.equal(recovered.durationSeconds, 11);
      assert.equal((await headPrivateObjectMetadata(txFailSession.objectKey!)).exists, false);
      assert.deepEqual(await listPrivateObjectKeysByPrefix(txFailPrefix), [recovered.objectKey]);
      const recoveredSigned = recovered.previewUrl!;
      const recoveredPlayRes = await fetch(recoveredSigned);
      assert.equal(recoveredPlayRes.status, 200);
      assert.deepEqual(
        Buffer.from(await recoveredPlayRes.arrayBuffer()),
        mp4_11s,
        "Retry after DB transaction rollback must serve exact committed 11s bytes",
      );

      // Seed a simulated stale sibling inside txFailPrefix and confirm idempotent replay sweeps it
      const staleSiblingKey = `${txFailPrefix}pub-${crypto.randomUUID()}.mp4`;
      await copyPrivateObject(recovered.objectKey, staleSiblingKey);
      assert.equal((await listPrivateObjectKeysByPrefix(txFailPrefix)).length, 2);
      const replaySwept = await completeR2VideoUpload({ assetId: txFailSession.assetId, adminId: adminAId });
      assert.equal(replaySwept.idempotentReplay, true);
      assert.equal(replaySwept.objectKey, recovered.objectKey);
      assert.deepEqual(await listPrivateObjectKeysByPrefix(txFailPrefix), [recovered.objectKey]);

      // 14. Pre-copy TOCTOU barrier: if staging object changes via PUT replay AFTER inspection
      //     and BEFORE CopyObject reads stagingKey, CopySourceIfMatch aborts cleanly (409)
      //     and queued concurrent completion publishes the mutated 7s video consistently.
      const toctouSession = await createDirectUploadSession({
        filename: "toctou-19s.mp4",
        fileSizeBytes: mp4_19s.length,
        mimeType: "video/mp4",
        durationSeconds: 19,
        courseId,
        lessonId: null,
        adminId: adminAId,
      });
      assert.equal(
        (
          await fetch(toctouSession.uploadUrl, {
            method: "PUT",
            headers: { "Content-Type": "video/mp4" },
            body: new Uint8Array(mp4_19s),
          })
        ).ok,
        true,
      );

      let notifyBeforeCopy!: () => void;
      const beforeCopyPromise = new Promise<void>((resolve) => {
        notifyBeforeCopy = resolve;
      });
      let releaseBeforeCopy!: () => void;
      const waitBeforeCopy = new Promise<void>((resolve) => {
        releaseBeforeCopy = resolve;
      });

      const toctouFirstPromise = completeR2VideoUpload({
        assetId: toctouSession.assetId,
        adminId: adminAId,
        storageOps: {
          copyPrivateObject: async (src, dst, opts) => {
            notifyBeforeCopy();
            await waitBeforeCopy;
            return copyPrivateObject(src, dst, opts);
          },
        },
      });

      await beforeCopyPromise;
      const toctouSecondPromise = completeR2VideoUpload({
        assetId: toctouSession.assetId,
        adminId: adminAId,
      });
      assert.equal(
        (
          await fetch(toctouSession.uploadUrl, {
            method: "PUT",
            headers: { "Content-Type": "video/mp4" },
            body: new Uint8Array(mp4_7s),
          })
        ).ok,
        true,
      );
      releaseBeforeCopy();

      await assert.rejects(() => toctouFirstPromise, /STAGING_OBJECT_MODIFIED/);
      const toctouSecondResult = await toctouSecondPromise;
      assert.equal(toctouSecondResult.durationSeconds, 7);
      const toctouPlayRes = await fetch(toctouSecondResult.previewUrl!);
      assert.deepEqual(
        Buffer.from(await toctouPlayRes.arrayBuffer()),
        mp4_7s,
        "Queued winner must consistently pair duration 7s with final 7s bytes",
      );
    } finally {
      await db.query(`DELETE FROM lesson_progress_events WHERE enrollment_id = $1`, [enrollmentId]);
      await db.query(`DELETE FROM lesson_progress WHERE enrollment_id = $1`, [enrollmentId]);
      await db.query(`DELETE FROM enrollments WHERE id = $1`, [enrollmentId]);
      await db.query(`DELETE FROM video_assets WHERE course_id = $1`, [courseId]);
      await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]);
      await db.query(`DELETE FROM "user" WHERE id = ANY($1)`, [
        [adminAId, adminBId, entitledLearnerId, nonEntitledLearnerId],
      ]);
      await db.end();
      if (stub) await stub.close();
    }
  },
);
