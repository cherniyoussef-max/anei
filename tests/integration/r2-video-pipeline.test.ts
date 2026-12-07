/**
 * Integration tests for Phase 09 R2 presigned PUT media pipeline, upload failures,
 * idempotent completion retries, container duration extraction, lesson attachment/replacement,
 * unauthorized access boundaries, and learner progress/playback entitlement.
 *
 * Uses TEST_S3_ENDPOINT when provided (e.g. a disposable Docker MinIO service),
 * otherwise launches an in-process S3-compatible HTTP server on 127.0.0.1 so
 * real AWS SDK S3Client PUT / HEAD / Range GET wire calls run cleanly in CI.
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

function makeSyntheticMp4(durationSeconds: number): Buffer {
  const mvhdPayload = new Uint8Array(24);
  const mvhdView = new DataView(mvhdPayload.buffer);
  mvhdPayload[0] = 0;
  mvhdView.setUint32(12, 1000, false);
  mvhdView.setUint32(16, durationSeconds * 1000, false);
  const ftyp = makeBox("ftyp", Buffer.from("isom\0\0\x02\0isom"));
  const moov = makeBox("moov", makeBox("mvhd", mvhdPayload));
  const mdat = makeBox("mdat", new Uint8Array(256));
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
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const body = Buffer.concat(chunks);
      objects.set(key, { body, contentType: String(req.headers["content-type"] || "application/octet-stream") });
      res.writeHead(200, { ETag: `"${crypto.createHash("md5").update(body).digest("hex")}"` });
      res.end();
      return;
    }

    const stored = objects.get(key);
    if (!stored) {
      res.writeHead(404);
      res.end();
      return;
    }

    if (req.method === "HEAD") {
      res.writeHead(200, {
        "Content-Length": String(stored.body.length),
        "Content-Type": stored.contentType,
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
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    },
  };
}

test(
  "Phase 09 R2 pipeline: upload -> failure/retry -> replace -> unauthorized -> trusted duration playback",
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
      const { getPublishedCourse } = await import("@/server/queries/catalog");
      const { getLearningCourse, getLessonForPlayback } = await import("@/server/queries/account");
      const { updateLessonProgress } = await import("@/server/services/progress");
      const { db: drizzleDb } = await import("@/server/db");
      const { lessons } = await import("@/server/db/schema");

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

      const mp4_42s = makeSyntheticMp4(42);
      const mp4_5s = await readFile("public/demo/avs-practice.mp4");

      // 1. Create R2 presigned PUT upload session (unattached to lesson yet, as on new lesson creation)
      const session1 = await createDirectUploadSession({
        filename: "first-42s.mp4",
        fileSizeBytes: mp4_42s.length,
        mimeType: "video/mp4",
        durationSeconds: 1, // Client lies with 1s
        courseId,
        adminId: adminAId,
      });
      assert.equal(session1.provider, "CLOUDFLARE_R2");
      assert.equal(session1.method, "PUT");
      const putUrl1 = new URL(session1.uploadUrl);
      assert.equal(putUrl1.searchParams.has("x-amz-checksum-crc32"), false);

      // 2. Interrupted upload A: complete before PUT -> R2_OBJECT_NOT_FOUND
      await assert.rejects(
        () => completeR2VideoUpload({ assetId: session1.assetId, adminId: adminAId, durationSeconds: 1 }),
        /R2_OBJECT_NOT_FOUND/,
      );

      // 3. Interrupted upload B: partial bytes -> UPLOAD_SIZE_MISMATCH, remains UPLOADING
      const partialPut = await fetch(session1.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4" },
        body: new Uint8Array(mp4_42s.subarray(0, 64)),
      });
      assert.equal(partialPut.ok, true);
      await assert.rejects(
        () => completeR2VideoUpload({ assetId: session1.assetId, adminId: adminAId, durationSeconds: 1 }),
        /UPLOAD_SIZE_MISMATCH/,
      );
      const midRow = await db.query(`SELECT status FROM video_assets WHERE id = $1`, [session1.assetId]);
      assert.equal(midRow.rows[0].status, "UPLOADING");

      // 4. Retry upload with full MP4 payload
      const fullPut = await fetch(session1.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4" },
        body: new Uint8Array(mp4_42s),
      });
      assert.equal(fullPut.ok, true);

      // 5. Unauthorized cross-admin completion is rejected
      await assert.rejects(
        () => completeR2VideoUpload({ assetId: session1.assetId, adminId: adminBId, durationSeconds: 42 }),
        /FORBIDDEN/,
      );

      // 6. Complete upload overrides forged duration (1s -> 42s via mvhd) and supports idempotent retry
      const completed1 = await completeR2VideoUpload({
        assetId: session1.assetId,
        adminId: adminAId,
        durationSeconds: 1,
      });
      assert.equal(completed1.durationSeconds, 42);
      assert.equal(completed1.idempotentReplay, undefined);
      assert.ok(completed1.previewUrl && completed1.previewUrl.includes("X-Amz-Signature="));

      const retry1 = await completeR2VideoUpload({
        assetId: session1.assetId,
        adminId: adminAId,
        durationSeconds: 99,
      });
      assert.equal(retry1.idempotentReplay, true);
      assert.equal(retry1.durationSeconds, 42);

      // 7. Attach asset on lesson creation with forged duration 1s -> synced to 42s & linked
      await drizzleDb.transaction(async (tx) => {
        const matched = await findReadyVideoAssetInTx(tx, {
          adminId: adminAId,
          mediaProvider: "internal",
          videoUrl: completed1.objectKey,
        });
        assert.ok(matched, "Expected READY video_asset to match objectKey");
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

      const lessonRow1 = await db.query(`SELECT duration_seconds FROM lessons WHERE id = $1`, [lessonId]);
      assert.equal(lessonRow1.rows[0].duration_seconds, 42);

      // 8. Unauthorized vs entitled learner playback URL & byte-range serving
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

      // 10. Replace existing video on lesson with 5s demo MP4 -> unlinks old asset and updates duration to 5s
      const session2 = await createDirectUploadSession({
        filename: "replacement-5s.mp4",
        fileSizeBytes: mp4_5s.length,
        mimeType: "video/mp4",
        durationSeconds: 1,
        courseId,
        lessonId,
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

      const oldAssetAfterReplace = await db.query(`SELECT lesson_id FROM video_assets WHERE id = $1`, [session1.assetId]);
      assert.equal(oldAssetAfterReplace.rows[0].lesson_id, null, "Superseded video_asset must be unlinked");
      const newAssetAfterReplace = await db.query(`SELECT lesson_id FROM video_assets WHERE id = $1`, [session2.assetId]);
      assert.equal(newAssetAfterReplace.rows[0].lesson_id, lessonId);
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
