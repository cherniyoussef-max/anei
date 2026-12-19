import crypto, { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test, expect, type APIRequestContext } from "@playwright/test";
import { Client } from "pg";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  verifyIsolatedRunDatabaseOwnership,
  type IsolatedUser,
} from "./fixtures/isolated-auth";

const hasIsolatedEnv =
  Boolean(process.env.TEST_DATABASE_URL) &&
  Boolean(process.env.ANEI_E2E_DB_NAME) &&
  Boolean(process.env.ANEI_E2E_RUN_ID);

function makeBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, out.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  return out;
}

function makeMvhdV0(timescale: number, durationUnits: number): Uint8Array {
  const mvhd = new Uint8Array(24);
  const view = new DataView(mvhd.buffer);
  mvhd[0] = 0;
  view.setUint32(12, timescale, false);
  view.setUint32(16, durationUnits, false);
  return makeBox("mvhd", mvhd);
}

function makeSyntheticMp4(
  durationSeconds: number,
  options?: { timescale?: number; totalLength?: number; markerByte?: number; middleGapLayout?: boolean },
): Buffer {
  const timescale = options?.timescale ?? 1000;
  const durationUnits = timescale > 0 ? durationSeconds * timescale : 10_000;
  const ftyp = makeBox("ftyp", Buffer.from("isom\0\0\x02\0isom"));
  const moov = makeBox("moov", makeMvhdV0(timescale, durationUnits));
  if (options?.middleGapLayout) {
    const mdat = makeBox("mdat", new Uint8Array(140 * 1024).fill(options?.markerByte ?? 0x11));
    const free = makeBox("free", new Uint8Array(320 * 1024).fill(0x22));
    return Buffer.concat([ftyp, mdat, moov, free]);
  }
  const fixedHeaderLen = ftyp.length + moov.length + 8;
  const mdatPayloadLen =
    options?.totalLength && options.totalLength > fixedHeaderLen ? options.totalLength - fixedHeaderLen : 256;
  const mdat = makeBox("mdat", new Uint8Array(mdatPayloadLen).fill(options?.markerByte ?? 0x11));
  return Buffer.concat([ftyp, moov, mdat]);
}

async function saveScreenshotCopy(fileName: string, buffer: Buffer) {
  const outDir = process.env.ANEI_P09_SCREENSHOT_DIR?.trim();
  if (!outDir) return;
  const target = path.join(outDir, fileName);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, buffer);
}

test("Phase 09 R2 staging->immutable publish, PUT replay immutability, strict MP4 metadata, staged replacement cancel/save, and FR/AR flip recall", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.skip(!baseURL || !hasIsolatedEnv, "Requires isolated E2E runner with MinIO, Redis, and disposable PostgreSQL");
  test.setTimeout(180_000);

  const origin = new URL(baseURL!).origin;
  const db = new Client({ connectionString: getTestDbUrl() });
  await db.connect();
  await verifyIsolatedRunDatabaseOwnership(db);

  const usersToCleanup: IsolatedUser[] = [];
  const slug = `phase09-r2-${randomUUID().slice(0, 8)}`;
  let courseId: string | undefined;
  const uploadedObjectKeys: string[] = [];
  const createdAssetIds: string[] = [];
  const consoleErrors: string[] = [];

  async function mutate(api: APIRequestContext, method: string, reqPath: string, expectedStatus: number, data: object) {
    const response = await api.fetch(reqPath, { method, headers: { origin }, data });
    expect(response.status(), `${method} ${reqPath}: ${await response.text()}`).toBe(expectedStatus);
    return response.json();
  }

  try {
    const adminA = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: "p09-admin-a",
    });
    const adminB = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: "p09-admin-b",
    });
    const entitledLearner = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "p09-learner",
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });
    const outsiderLearner = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "p09-outsider",
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });
    usersToCleanup.push(adminA, adminB, entitledLearner, outsiderLearner);

    // Non-admin learner cannot access upload-url or complete routes
    const outsiderCtx = await browser.newContext({ baseURL });
    const outsiderPage = await outsiderCtx.newPage();
    await signInWithIsolatedUser(outsiderPage, outsiderLearner, "DemoLearner!2026");
    await mutate(outsiderPage.request, "POST", "/api/admin/media/video/upload-url", 403, {
      filename: "unauth.mp4",
      fileSizeBytes: 1024,
      mimeType: "video/mp4",
    });
    await mutate(outsiderPage.request, "POST", `/api/admin/media/video/${crypto.randomUUID()}/complete`, 403, {
      durationSeconds: 10,
    });

    // Sign in Admin A
    await signInWithIsolatedUser(page, adminA, "DemoAdmin!!2026");
    const apiA = page.request;

    const course = (
      await mutate(apiA, "POST", "/api/admin/courses", 201, {
        titleFr: `Parcours R2 ${slug}`,
        titleAr: "مسار R2",
        summaryFr: "Vérification complète du lecteur vidéo et des cartes de révision.",
        summaryAr: "التحقق الكامل من مشغل الفيديو وبطاقات المراجعة.",
        descriptionFr: "Description détaillée du cours de vérification R2 et cartes de révision.",
        descriptionAr: "وصف تفصيلي لدورة التحقق من R2 وبطاقات المراجعة.",
        trainerName: "Équipe ANEI",
        category: "Pédagogie inclusive",
        durationMinutes: 5,
        priceMillimes: 0,
        mode: "online",
        objectives: {
          fr: ["Comprendre le rappel actif", "Valider les acquis"],
          ar: ["فهم الاسترجاع النشط", "تثبيت المكتسبات"],
        },
        slug,
      })
    ).course;
    courseId = course.id;

    // 1. Metadata & failure checks: missing object, truncated PUT, malformed MP4, zero-timescale MP4, and middle-gap moov MP4
    const middleGap42sMp4 = makeSyntheticMp4(42, { middleGapLayout: true, markerByte: 0x33 });
    const metaSession = await mutate(apiA, "POST", "/api/admin/media/video/upload-url", 201, {
      filename: "middle-gap-42s.mp4",
      fileSizeBytes: middleGap42sMp4.length,
      mimeType: "video/mp4",
      durationSeconds: 1,
      courseId,
    });
    createdAssetIds.push(metaSession.assetId);
    expect(metaSession.provider).toBe("CLOUDFLARE_R2");
    expect(metaSession.method).toBe("PUT");
    expect(metaSession.objectKey).toMatch(/^staging\/course\//);

    // Complete before PUT -> 404 R2_OBJECT_NOT_FOUND
    const missingComplete = await mutate(apiA, "POST", `/api/admin/media/video/${metaSession.assetId}/complete`, 404, {
      durationSeconds: 15,
    });
    expect(missingComplete.error).toBe("R2_OBJECT_NOT_FOUND");

    // Truncated Content-Length PUT is rejected by MinIO/SigV4, leaving asset UPLOADING
    const partialPut = await page.request.fetch(metaSession.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4" },
      data: middleGap42sMp4.subarray(0, 48),
    });
    expect(partialPut.ok()).toBe(false);

    // Malformed MP4 bytes with exact matching length -> 422 INVALID_VIDEO_METADATA (never trusts client duration!)
    const malformedBytes = Buffer.alloc(middleGap42sMp4.length, 0x58);
    expect(
      (
        await page.request.fetch(metaSession.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": "video/mp4" },
          data: malformedBytes,
        })
      ).ok(),
    ).toBe(true);
    const malformedComplete = await mutate(apiA, "POST", `/api/admin/media/video/${metaSession.assetId}/complete`, 422, {
      durationSeconds: 15,
    });
    expect(malformedComplete.error).toBe("INVALID_VIDEO_METADATA");
    expect(
      (await db.query(`SELECT status FROM video_assets WHERE id = $1`, [metaSession.assetId])).rows[0].status,
    ).toBe("UPLOADING");

    // Zero-timescale MP4 -> 422 INVALID_VIDEO_METADATA, still UPLOADING
    const zeroTimescaleMp4 = makeSyntheticMp4(42, { timescale: 0, middleGapLayout: true });
    expect(
      (
        await page.request.fetch(metaSession.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": "video/mp4" },
          data: zeroTimescaleMp4,
        })
      ).ok(),
    ).toBe(true);
    const zeroTsComplete = await mutate(apiA, "POST", `/api/admin/media/video/${metaSession.assetId}/complete`, 422, {
      durationSeconds: 15,
    });
    expect(zeroTsComplete.error).toBe("INVALID_VIDEO_METADATA");
    expect(
      (await db.query(`SELECT status FROM video_assets WHERE id = $1`, [metaSession.assetId])).rows[0].status,
    ).toBe("UPLOADING");

    // Valid middle-gap MP4 (moov outside first 64KB & last 256KB) -> cross-admin 403 -> complete publishes final key & 42s
    expect(
      (
        await page.request.fetch(metaSession.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": "video/mp4" },
          data: middleGap42sMp4,
        })
      ).ok(),
    ).toBe(true);

    const adminBCtx = await browser.newContext({ baseURL });
    const adminBPage = await adminBCtx.newPage();
    await signInWithIsolatedUser(adminBPage, adminB, "DemoAdmin!!2026");
    await mutate(adminBPage.request, "POST", `/api/admin/media/video/${metaSession.assetId}/complete`, 403, {
      durationSeconds: 42,
    });
    await adminBCtx.close();

    const completedMetaAsset = await mutate(apiA, "POST", `/api/admin/media/video/${metaSession.assetId}/complete`, 200, {
      durationSeconds: 1,
    });
    expect(completedMetaAsset.durationSeconds).toBe(42);
    expect(completedMetaAsset.objectKey).toMatch(/^course\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]+\/pub-[0-9a-f-]+\.mp4$/);
    uploadedObjectKeys.push(completedMetaAsset.objectKey);

    // 2. Upload real playable MP4 (inclusion-intro.mp4, 5s) -> complete -> test PUT URL replay immutability
    const initialPlayableMp4 = await readFile("public/demo/inclusion-intro.mp4");
    const sameLenTamperedMp4 = makeSyntheticMp4(2, {
      totalLength: initialPlayableMp4.length,
      markerByte: 0x6b,
    });
    expect(sameLenTamperedMp4.length).toBe(initialPlayableMp4.length);

    const session1 = await mutate(apiA, "POST", "/api/admin/media/video/upload-url", 201, {
      filename: "initial-playable.mp4",
      fileSizeBytes: initialPlayableMp4.length,
      mimeType: "video/mp4",
      durationSeconds: 1,
      courseId,
    });
    createdAssetIds.push(session1.assetId);
    expect(session1.objectKey).toMatch(/^staging\/course\//);

    expect(
      (
        await page.request.fetch(session1.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": "video/mp4" },
          data: initialPlayableMp4,
        })
      ).ok(),
    ).toBe(true);

    const completed1 = await mutate(apiA, "POST", `/api/admin/media/video/${session1.assetId}/complete`, 200, {
      durationSeconds: 1,
    });
    expect(completed1.durationSeconds).toBe(5);
    const session1PublishPrefix = `${session1.objectKey.slice("staging/".length).replace(/\.mp4$/, "")}/`;
    expect(completed1.objectKey.startsWith(session1PublishPrefix)).toBe(true);
    expect(completed1.objectKey).toMatch(/\/pub-[0-9a-f-]+\.mp4$/);
    expect(completed1.idempotentReplay).toBeUndefined();
    uploadedObjectKeys.push(completed1.objectKey);

    // Attach verified final asset to lesson (forged duration 1 overridden to 5)
    const createdLesson = (
      await mutate(apiA, "POST", "/api/admin/lessons", 201, {
        courseId,
        position: 1,
        titleFr: "Rappel actif et inclusion",
        titleAr: "الاسترجاع النشط والدمج",
        durationSeconds: 1,
        mediaProvider: "internal",
        videoUrl: completed1.objectKey,
      })
    ).lesson;
    expect(createdLesson.durationSeconds).toBe(5);
    expect(createdLesson.videoUrl).toBe(completed1.objectKey);

    // Immutability regression: reuse still-valid original PUT URL with same-length tampered bytes
    const replayPut = await page.request.fetch(session1.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4" },
      data: sameLenTamperedMp4,
    });
    expect(replayPut.ok()).toBe(true);

    const retryComplete = await mutate(apiA, "POST", `/api/admin/media/video/${session1.assetId}/complete`, 200, {
      durationSeconds: 2,
    });
    expect(retryComplete.idempotentReplay).toBe(true);
    expect(retryComplete.objectKey).toBe(completed1.objectKey);
    expect(retryComplete.durationSeconds).toBe(5);

    // Confirm staging key cannot be fetched directly unsigned and was cleaned up
    const bucketOriginAndPath = new URL(session1.uploadUrl);
    const stagingDirectUrl = `${bucketOriginAndPath.origin}${bucketOriginAndPath.pathname}`;
    expect((await page.request.get(stagingDirectUrl)).status()).toBe(403);

    // Publish course with bilingual flashcards & quiz so we can test learner playback after replay AND after cancel
    for (const card of [
      {
        conceptFr: "Observation neutre",
        conceptAr: "الملاحظة المحايدة",
        definitionFr: "Décrire les gestes observables sans interprétation hâtive.",
        definitionAr: "وصف السلوكات القابلة للملاحظة دون تأويل متسرع.",
        contextScenarioFr: "Notez l’heure et le déclencheur avant toute conclusion.",
        contextScenarioAr: "دوّن التوقيت والمحفّز قبل أي استنتاج.",
      },
      {
        conceptFr: "Adaptation ciblée",
        conceptAr: "التكييف الموجّه",
        definitionFr: "Ajuster la consigne ou le support selon le besoin repéré.",
        definitionAr: "تعديل التعليمة أو السند حسب الحاجة المحددة.",
        contextScenarioFr: "Découper la tâche en deux étapes visuelles.",
        contextScenarioAr: "تقسيم المهمة إلى مرحلتين بصريتين.",
      },
    ]) {
      await mutate(apiA, "PATCH", `/api/admin/lessons/${createdLesson.id}/learning-material`, 200, {
        kind: "flashcard",
        ...card,
      });
    }

    await mutate(apiA, "PATCH", `/api/admin/lessons/${createdLesson.id}/learning-material`, 200, {
      kind: "question",
      promptFr: "Que faire avant d’adapter une activité ?",
      promptAr: "ماذا نفعل قبل تكييف النشاط؟",
      explanationFr: "On observe objectivement la situation.",
      explanationAr: "نلاحظ الوضعية بموضوعية أولاً.",
      options: [
        { textFr: "Observer les faits", textAr: "ملاحظة الوقائع" },
        { textFr: "Supposer une intention", textAr: "افتراض النية" },
      ],
      correctIndex: 0,
    });

    const assessment = (
      await mutate(apiA, "POST", "/api/admin/learning-assessments", 201, {
        courseId,
        titleFr: "Évaluation finale R2",
        titleAr: "التقييم النهائي",
        timeLimitSeconds: 300,
        passingScore: 60,
        maxAttempts: 2,
      })
    ).assessment;
    const examPath = `/api/admin/learning-assessments/${assessment.id}`;
    const gradedQuestion = (
      await mutate(apiA, "POST", `${examPath}/questions`, 201, {
        promptFr: "Quelle démarche précède l’adaptation ?",
        promptAr: "أي خطوة تسبق التكييف؟",
        type: "SINGLE_CHOICE",
        position: 1,
        points: 1,
        options: [
          { textFr: "L’observation factuelle", textAr: "الملاحظة الموضوعية", position: 1, isCorrect: true },
          { textFr: "Le jugement rapide", textAr: "الحكم السريع", position: 2, isCorrect: false },
          { textFr: "L’évitement systématique", textAr: "التفادي المنهجي", position: 3, isCorrect: false },
        ],
      })
    ).question;
    await mutate(apiA, "POST", `${examPath}/publication`, 200, { published: true });
    await mutate(apiA, "PATCH", `/api/admin/courses/${courseId}`, 200, { published: true });

    // Non-entitled learner cannot open course room or read raw MinIO object
    await outsiderPage.goto(`/fr/apprendre/${slug}`);
    await expect(outsiderPage).not.toHaveURL(new RegExp(`/apprendre/${slug}$`));
    const rawFinalUrl = `${bucketOriginAndPath.origin}${bucketOriginAndPath.pathname.replace(
      session1.objectKey,
      completed1.objectKey,
    )}`;
    expect((await outsiderPage.request.get(rawFinalUrl)).status()).toBe(403);
    await outsiderCtx.close();

    // Enroll learner and prove playback serves originally verified bytes despite PUT replay
    const isMobileProject = testInfo.project.name === "mobile-chromium";
    const learnerCtx = await browser.newContext({
      baseURL,
      viewport: isMobileProject ? { width: 375, height: 820 } : { width: 1440, height: 900 },
      hasTouch: isMobileProject,
      isMobile: isMobileProject,
    });
    const learner = await learnerCtx.newPage();
    learner.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    await signInWithIsolatedUser(learner, entitledLearner, "DemoLearner!2026");

    await db.query(
      `INSERT INTO enrollments (id, user_id, course_id, source, enrolled_at) VALUES ($1, $2, $3, 'MANUAL', now())`,
      [randomUUID(), entitledLearner.userId, courseId],
    );

    await learner.goto(`/fr/apprendre/${slug}`, { waitUntil: "networkidle" });
    const player = learner.locator("video");
    await expect.poll(() => player.evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);
    const initialPlaybackSrc = await player.evaluate((el) => (el as HTMLVideoElement).currentSrc);
    expect(initialPlaybackSrc).toContain("X-Amz-Signature=");
    expect(initialPlaybackSrc).toContain(completed1.objectKey);
    const initialServedBytes = Buffer.from(await (await learner.request.get(initialPlaybackSrc)).body());
    expect(initialServedBytes.equals(initialPlayableMp4)).toBe(true);

    // 3. Staged video replacement: begin replacement in Admin UI -> Cancel -> verify old lesson & asset untouched
    const replacementMp4 = await readFile("public/demo/avs-practice.mp4");
    expect(replacementMp4.equals(initialPlayableMp4)).toBe(false);

    await page.goto(`/fr/admin/courses/editor/${courseId}?section=lessons`);
    const studioRow = page.locator(".studio-lesson").filter({ hasText: "Rappel actif et inclusion" });
    await studioRow.getByRole("button", { name: "Modifier" }).click();

    const editForm = page.locator("article form.admin-course-form").filter({ has: page.getByRole("button", { name: "Annuler" }) });
    await editForm.getByRole("button", { name: "Remplacer la vidéo" }).click();
    await editForm.locator('input[type=file][accept^="video/"]').setInputFiles({
      name: "staged-cancel.mp4",
      mimeType: "video/mp4",
      buffer: replacementMp4,
    });
    await expect(editForm.locator('[name="videoUrl"]')).toHaveValue(
      /^course\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]+\/pub-[0-9a-f-]+\.mp4$/,
    );
    const canceledStagedKey = await editForm.locator('[name="videoUrl"]').inputValue();
    expect(canceledStagedKey).not.toBe(completed1.objectKey);
    uploadedObjectKeys.push(canceledStagedKey);

    // Before Save or Cancel: persisted lesson row and old asset link must STILL point to initial asset
    const dbBeforeSave = await db.query(`SELECT video_url, duration_seconds FROM lessons WHERE id = $1`, [createdLesson.id]);
    expect(dbBeforeSave.rows[0].video_url).toBe(completed1.objectKey);
    expect(dbBeforeSave.rows[0].duration_seconds).toBe(5);
    expect(
      (await db.query(`SELECT lesson_id FROM video_assets WHERE id = $1`, [session1.assetId])).rows[0].lesson_id,
    ).toBe(createdLesson.id);
    expect(
      (await db.query(`SELECT lesson_id, status FROM video_assets WHERE playback_hls_url = $1`, [canceledStagedKey])).rows[0],
    ).toEqual({ lesson_id: null, status: "READY" });

    // Click Cancel: old lesson URL, duration, linked asset, and learner playback remain active
    await editForm.getByRole("button", { name: "Annuler" }).click();
    await expect(studioRow).toBeVisible();
    const dbAfterCancel = await db.query(`SELECT video_url, duration_seconds FROM lessons WHERE id = $1`, [createdLesson.id]);
    expect(dbAfterCancel.rows[0].video_url).toBe(completed1.objectKey);
    expect(dbAfterCancel.rows[0].duration_seconds).toBe(5);
    expect(
      (await db.query(`SELECT lesson_id FROM video_assets WHERE id = $1`, [session1.assetId])).rows[0].lesson_id,
    ).toBe(createdLesson.id);

    await learner.reload({ waitUntil: "networkidle" });
    const postCancelSrc = await learner.locator("video").evaluate((el) => (el as HTMLVideoElement).currentSrc);
    expect(postCancelSrc).toContain(completed1.objectKey);
    expect(Buffer.from(await (await learner.request.get(postCancelSrc)).body()).equals(initialPlayableMp4)).toBe(true);

    // 4. Reopen edit, replace with replacementMp4, Save -> atomic switch to new verified asset & unlink old one
    await studioRow.getByRole("button", { name: "Modifier" }).click();
    const editForm2 = page.locator("article form.admin-course-form").filter({ has: page.getByRole("button", { name: "Annuler" }) });
    await editForm2.getByRole("button", { name: "Remplacer la vidéo" }).click();
    await editForm2.locator('input[type=file][accept^="video/"]').setInputFiles({
      name: "replacement.mp4",
      mimeType: "video/mp4",
      buffer: replacementMp4,
    });
    await expect(editForm2.locator('[name="videoUrl"]')).toHaveValue(
      /^course\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]+\/pub-[0-9a-f-]+\.mp4$/,
    );
    const replacedKey = await editForm2.locator('[name="videoUrl"]').inputValue();
    expect(replacedKey).not.toBe(completed1.objectKey);
    uploadedObjectKeys.push(replacedKey);

    const savePatch = page.waitForResponse(
      (res) => res.url().endsWith(`/api/admin/lessons/${createdLesson.id}`) && res.request().method() === "PATCH",
    );
    await editForm2.getByRole("button", { name: "Enregistrer" }).click();
    expect((await savePatch).status()).toBe(200);

    const dbLessonAfterReplace = await db.query(
      `SELECT video_url, duration_seconds FROM lessons WHERE id = $1`,
      [createdLesson.id],
    );
    expect(dbLessonAfterReplace.rows[0].video_url).toBe(replacedKey);
    expect(dbLessonAfterReplace.rows[0].duration_seconds).toBe(5);
    expect(
      (await db.query(`SELECT lesson_id FROM video_assets WHERE id = $1`, [session1.assetId])).rows[0].lesson_id,
    ).toBeNull();
    expect(
      (await db.query(`SELECT lesson_id FROM video_assets WHERE playback_hls_url = $1`, [replacedKey])).rows[0].lesson_id,
    ).toBe(createdLesson.id);

    // 5. Learner now receives signed URL for the replacement video + progress + FR/AR flip recall + keyboard + reduced-motion + quiz/exam
    await learner.goto(`/fr/apprendre/${slug}`, { waitUntil: "networkidle" });
    await expect(learner.locator("html")).toHaveAttribute("dir", "ltr");
    await expect.poll(() => player.evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);
    const currentVideoSrc = await player.evaluate((el) => (el as HTMLVideoElement).currentSrc);
    expect(currentVideoSrc).toContain("X-Amz-Signature=");
    expect(currentVideoSrc).toContain(replacedKey);
    expect(Buffer.from(await (await learner.request.get(currentVideoSrc)).body()).equals(replacementMp4)).toBe(true);

    const forgedProgress = await mutate(learner.request, "PUT", "/api/progress", 200, {
      lessonId: createdLesson.id,
      positionSeconds: 0,
      watchedSeconds: 1,
      completed: true,
    });
    expect(forgedProgress.lessonCompleted).toBe(false);

    // Keyboard interaction on FR flip card (activate recall stage tab first)
    await learner.locator('[data-stage-tab="recall"]').click();
    await expect(learner.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");
    const flipButton = learner.locator("#lesson-recall [data-recall-flip]").first();
    await flipButton.focus();
    await flipButton.press("Enter");
    await expect(flipButton).toHaveAttribute("aria-pressed", "true");
    await expect(learner.getByText("Décrire les gestes observables sans interprétation hâtive.")).toBeVisible();

    await flipButton.press("Space");
    await expect(flipButton).toHaveAttribute("aria-pressed", "false");

    await flipButton.press("Enter");
    await expect(flipButton).toHaveAttribute("aria-pressed", "true");
    await learner.getByRole("button", { name: "Je savais", exact: true }).click();
    await expect(learner.locator("#lesson-recall .lesson-recall-counter")).toContainText("1 / 2");

    await learner.locator("[data-recall-more-menu-trigger]").click();
    await learner.getByRole("menuitem", { name: "Toutes les cartes" }).click();
    await expect(learner.locator("#lesson-recall .lesson-recall-mini-card")).toHaveCount(2);
    await expect(learner.getByText("Ajuster la consigne ou le support selon le besoin repéré.")).toBeVisible();
    await learner.getByRole("button", { name: "Mode carte" }).click();

    await expect
      .poll(() => learner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    const frShot = await learner.screenshot({
      path: testInfo.outputPath(`p09-fr-${testInfo.project.name}.png`),
      fullPage: true,
    });
    await saveScreenshotCopy(`p09-fr-${testInfo.project.name}.png`, frShot);

    // Reduced-motion + Arabic RTL check
    await learner.emulateMedia({ reducedMotion: "reduce" });
    await learner.goto(`/ar/apprendre/${slug}`, { waitUntil: "networkidle" });
    await expect(learner.locator("html")).toHaveAttribute("dir", "rtl");
    await expect.poll(() => learner.locator("video").evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);
    await learner.locator('[data-stage-tab="recall"]').click();
    await expect(learner.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");
    const reducedTransition = await learner
      .locator("#lesson-recall .lesson-recall-flipcard-inner")
      .evaluate((el) => Number.parseFloat(getComputedStyle(el).transitionDuration));
    expect(reducedTransition).toBeLessThanOrEqual(0.001);

    const arFlip = learner.locator("#lesson-recall [data-recall-flip]").first();
    await arFlip.focus();
    await arFlip.press("Enter");
    await expect(arFlip).toHaveAttribute("aria-pressed", "true");
    await expect(learner.getByText("وصف السلوكات القابلة للملاحظة دون تأويل متسرع.")).toBeVisible();
    await learner.getByRole("button", { name: "تحتاج مراجعة", exact: true }).click();
    await expect
      .poll(() => learner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    const arShot = await learner.screenshot({
      path: testInfo.outputPath(`p09-ar-rtl-${testInfo.project.name}.png`),
      fullPage: true,
    });
    await saveScreenshotCopy(`p09-ar-rtl-${testInfo.project.name}.png`, arShot);

    // Complete lesson playback budget + mini-quiz + final assessment in FR
    await learner.emulateMedia({ reducedMotion: "no-preference" });
    await learner.goto(`/fr/apprendre/${slug}?mode=focus`, { waitUntil: "networkidle" });
    await expect.poll(() => learner.locator("video").evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);
    await learner.getByRole("button", { name: "Lire la vidéo" }).click();
    await expect
      .poll(
        async () =>
          (
            await db.query(
              `SELECT lp.completed FROM lesson_progress lp JOIN enrollments e ON e.id = lp.enrollment_id WHERE e.user_id = $1 AND lp.lesson_id = $2`,
              [entitledLearner.userId, createdLesson.id],
            )
          ).rows[0]?.completed,
        { timeout: 15_000 },
      )
      .toBe(true);

    // Wrong quiz attempt then passing quiz attempt
    await learner.locator('[data-stage-tab="quiz"]').click();
    await expect(learner.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "quiz");
    await learner.getByRole("radio", { name: "Supposer une intention" }).check();
    const failQuiz = learner.waitForResponse((r) => r.url().endsWith("/api/learning/quiz-attempt"));
    await learner.locator("#validation-quiz form button[type=submit]").click();
    expect((await (await failQuiz).json()).passed).toBe(false);

    await learner.getByRole("button", { name: "Retenter le quiz" }).click();
    await learner.getByRole("radio", { name: "Observer les faits" }).check();
    const passQuiz = learner.waitForResponse((r) => r.url().endsWith("/api/learning/quiz-attempt"));
    await learner.locator("#validation-quiz form button[type=submit]").click();
    expect((await (await passQuiz).json()).passed).toBe(true);
    const examCta = learner.locator("#validation-quiz").getByRole("link", { name: /Évaluation finale/ });
    await expect(examCta).toBeVisible();
    await examCta.click();
    await expect(learner.getByRole("heading", { name: "Évaluation finale R2" })).toBeVisible();
    const attempt = (
      await mutate(learner.request, "POST", `/api/learning/assessments/${assessment.id}/attempts`, 200, {})
    ).attempt;
    const examResult = await mutate(learner.request, "POST", `/api/learning/attempts/${attempt.id}/submit`, 200, {
      answers: [{ questionId: gradedQuestion.id, optionIds: [gradedQuestion.options[0].id] }],
    });
    expect(examResult.attempt.passed).toBe(true);
    expect(examResult.courseCompleted).toBe(true);
    expect(examResult.certificateCode).toMatch(/^ANEI-/);
    expect(consoleErrors).toEqual([]);

    await learnerCtx.close();
  } finally {
    if (courseId) await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]);
    if (createdAssetIds.length > 0) {
      await db.query(`DELETE FROM video_assets WHERE id = ANY($1)`, [createdAssetIds]);
    }
    if (uploadedObjectKeys.length > 0) {
      await db.query(`DELETE FROM video_assets WHERE playback_hls_url = ANY($1)`, [uploadedObjectKeys]);
    }
    for (const user of usersToCleanup) {
      await user.cleanup();
    }
    await db.end();
  }
});

test("Phase 09 learner course-room and final evaluation FR/AR responsive QA matrix (375, 768, 1024, 1280, 1440px)", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.skip(!baseURL || !hasIsolatedEnv, "Requires isolated E2E runner with MinIO, Redis, and disposable PostgreSQL");
  test.setTimeout(180_000);

  const origin = new URL(baseURL!).origin;
  const db = new Client({ connectionString: getTestDbUrl() });
  await db.connect();
  await verifyIsolatedRunDatabaseOwnership(db);

  const usersToCleanup: IsolatedUser[] = [];
  const slug = `phase09-matrix-${randomUUID().slice(0, 8)}`;
  let courseId: string | undefined;
  const createdAssetIds: string[] = [];

  async function mutate(api: APIRequestContext, method: string, reqPath: string, expectedStatus: number, data: object) {
    const response = await api.fetch(reqPath, { method, headers: { origin }, data });
    expect(response.status(), `${method} ${reqPath}: ${await response.text()}`).toBe(expectedStatus);
    return response.json();
  }

  async function assertViewportIntegrity(
    targetPage: import("@playwright/test").Page,
    requiredSelectors: string[],
    contextLabel: string,
  ) {
    const report = await targetPage.evaluate((selectors) => {
      const vw = window.innerWidth;
      const scrollWidth = document.documentElement.scrollWidth;
      const clipped: string[] = [];
      const missingOrZero: string[] = [];
      for (const selector of selectors) {
        const nodes = Array.from(document.querySelectorAll(selector));
        if (nodes.length === 0) {
          missingOrZero.push(`${selector} (0 elements)`);
          continue;
        }
        for (let idx = 0; idx < nodes.length; idx += 1) {
          const el = nodes[idx] as HTMLElement;
          const style = getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
            missingOrZero.push(`${selector}[${idx}] hidden (${style.display}/${style.visibility}/${style.opacity})`);
            continue;
          }
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) {
            missingOrZero.push(`${selector}[${idx}] zero rect (${rect.width}x${rect.height})`);
            continue;
          }
          if (rect.left < -2 || rect.right > vw + 2) {
            clipped.push(
              `${selector}[${idx}] bounds=[${rect.left.toFixed(1)}, ${rect.right.toFixed(1)}] vw=${vw}`,
            );
          }
        }
      }
      return { vw, scrollWidth, overflow: scrollWidth > vw, clipped, missingOrZero };
    }, requiredSelectors);

    expect(report.overflow, `${contextLabel} horizontal overflow: scrollWidth=${report.scrollWidth} > vw=${report.vw}`).toBe(false);
    expect(report.missingOrZero, `${contextLabel} hidden/missing controls`).toEqual([]);
    expect(report.clipped, `${contextLabel} clipped controls`).toEqual([]);
  }

  try {
    const admin = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: "p09-mx-admin",
    });
    const learnerUser = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "p09-mx-learner",
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });
    usersToCleanup.push(admin, learnerUser);

    await signInWithIsolatedUser(page, admin, "DemoAdmin!!2026");
    const api = page.request;

    const course = (
      await mutate(api, "POST", "/api/admin/courses", 201, {
        titleFr: `Parcours Responsive ${slug}`,
        titleAr: "مسار الاستجابة الكامل",
        summaryFr: "Vérification multi-écrans du lecteur, des cartes et du quiz.",
        summaryAr: "التحقق من توافق المشغل والبطاقات والاختبار عبر المقاسات.",
        descriptionFr: "Validation complète FR et AR aux résolutions 375 à 1440px.",
        descriptionAr: "اختبار شامل باللغتين العربية والفرنسية عبر جميع المقاسات.",
        trainerName: "Équipe ANEI",
        category: "Pédagogie inclusive",
        durationMinutes: 5,
        priceMillimes: 0,
        mode: "online",
        objectives: {
          fr: ["Lire la vidéo", "Activer le rappel", "Valider le quiz"],
          ar: ["مشاهدة الفيديو", "تفعيل التذكر", "إتمام الاختبار"],
        },
        slug,
      })
    ).course;
    courseId = course.id;

    const sampleMp4 = await readFile("public/demo/inclusion-intro.mp4");
    const session = await mutate(api, "POST", "/api/admin/media/video/upload-url", 201, {
      filename: "responsive-matrix.mp4",
      fileSizeBytes: sampleMp4.length,
      mimeType: "video/mp4",
      durationSeconds: 5,
      courseId,
    });
    createdAssetIds.push(session.assetId);

    expect(
      (
        await page.request.fetch(session.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": "video/mp4" },
          data: sampleMp4,
        })
      ).ok(),
    ).toBe(true);
    const completed = await mutate(api, "POST", `/api/admin/media/video/${session.assetId}/complete`, 200, {
      durationSeconds: 5,
    });

    const lesson = (
      await mutate(api, "POST", "/api/admin/lessons", 201, {
        courseId,
        position: 1,
        titleFr: "Posture inclusive et rappel actif",
        titleAr: "المقاربة الدامجة والاسترجاع النشط",
        durationSeconds: completed.durationSeconds,
        mediaProvider: "internal",
        videoUrl: completed.objectKey,
      })
    ).lesson;

    for (const card of [
      {
        conceptFr: "Observation neutre",
        conceptAr: "الملاحظة المحايدة",
        definitionFr: "Décrire les faits observables avant toute interprétation.",
        definitionAr: "وصف الوقائع القابلة للملاحظة قبل أي تفسير.",
        contextScenarioFr: "Noter le contexte et l'horaire avant l'intervention.",
        contextScenarioAr: "تدوين السياق والتوقيت قبل التدخل.",
      },
      {
        conceptFr: "Adaptation ciblée",
        conceptAr: "التكييف الموجّه",
        definitionFr: "Adapter la consigne visuelle selon le profil d'apprentissage.",
        definitionAr: "تكييف التعليمة البصرية وفق حاجات المتعلم.",
        contextScenarioFr: "Segmenter l'activité en deux consignes courtes.",
        contextScenarioAr: "تقسيم النشاط إلى خطوتين قصيرتين.",
      },
    ]) {
      await mutate(api, "PATCH", `/api/admin/lessons/${lesson.id}/learning-material`, 200, {
        kind: "flashcard",
        ...card,
      });
    }

    await mutate(api, "PATCH", `/api/admin/lessons/${lesson.id}/learning-material`, 200, {
      kind: "question",
      promptFr: "Quel principe guide l’adaptation ?",
      promptAr: "ما المبدأ الموجّه للتكييف؟",
      explanationFr: "L'observation factuelle guide l'adaptation.",
      explanationAr: "الملاحظة الموضوعية توجّه التكييف.",
      options: [
        { textFr: "Observer les faits", textAr: "ملاحظة الوقائع" },
        { textFr: "Agir au hasard", textAr: "التصرف عشوائياً" },
      ],
      correctIndex: 0,
    });

    const assessment = (
      await mutate(api, "POST", "/api/admin/learning-assessments", 201, {
        courseId,
        titleFr: "Évaluation finale responsive",
        titleAr: "التقييم النهائي التفاعلي",
        timeLimitSeconds: 600,
        passingScore: 60,
        maxAttempts: 5,
      })
    ).assessment;
    await mutate(api, "POST", `/api/admin/learning-assessments/${assessment.id}/questions`, 201, {
      promptFr: "Quelle pratique favorise l'autonomie ?",
      promptAr: "أي ممارسة تدعم الاستقلالية؟",
      type: "SINGLE_CHOICE",
      position: 1,
      points: 1,
      options: [
        { textFr: "Un étayage progressif", textAr: "الدعم المتدرج", position: 1, isCorrect: true },
        { textFr: "L'absence de repères", textAr: "غياب المعالم", position: 2, isCorrect: false },
        { textFr: "Une consigne ambiguë", textAr: "تعليمة غامضة", position: 3, isCorrect: false },
      ],
    });
    await mutate(api, "POST", `/api/admin/learning-assessments/${assessment.id}/publication`, 200, { published: true });
    await mutate(api, "PATCH", `/api/admin/courses/${courseId}`, 200, { published: true });

    await db.query(
      `INSERT INTO enrollments (id, user_id, course_id, source, enrolled_at) VALUES ($1, $2, $3, 'MANUAL', now())`,
      [randomUUID(), learnerUser.userId, courseId],
    );

    const isMobileProject = testInfo.project.name === "mobile-chromium";
    const widths = isMobileProject ? [375] : [375, 768, 1024, 1280, 1440];
    const consoleErrors: string[] = [];

    const learnerCtx = await browser.newContext({
      baseURL,
      viewport: { width: widths[0], height: widths[0] === 375 ? 812 : 900 },
      hasTouch: isMobileProject,
      isMobile: isMobileProject,
    });
    const learner = await learnerCtx.newPage();
    learner.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    await signInWithIsolatedUser(learner, learnerUser, "DemoLearner!2026");

    for (const locale of ["fr", "ar"] as const) {
      await learner.emulateMedia({ reducedMotion: "reduce" });
      await learner.goto(`/${locale}/apprendre/${slug}`, { waitUntil: "load" });
      await expect(learner.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
      await expect.poll(() => learner.locator("video").evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);

      for (const width of widths) {
        const height = width <= 375 ? 812 : 900;
        await learner.setViewportSize({ width, height });
        await learner.locator('[data-stage-tab="video"]').click();
        await expect(learner.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "video");
        await learner.evaluate(
          () =>
            new Promise<void>((resolve) => {
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  window.scrollTo(0, 0);
                  resolve();
                });
              });
            }),
        );

        await expect(learner.locator(".lesson-playback-toolbar")).toHaveCount(0);
        // 1. Top check: header nav, video controls, focus ring, syllabus placement
        await assertViewportIntegrity(
          learner,
          [
            ".course-top-back-btn",
            ".course-focus-toggle",
            ".course-top-progress-bar",
            '.course-lesson-flow [role="tab"]',
            "#lesson-video video",
            ".lesson-video-hud button",
            "[data-player-settings-toggle]",
            ".course-room-tabs",
          ],
          `${locale} course-room top @ ${width}px`,
        );

        if (width <= 900) {
          await expect(learner.locator("#programme")).toBeHidden();
          await learner.locator("#section-tab-programme").click();
          await expect(learner.locator("#programme")).toBeVisible();
        }
        const layoutGeometry = await learner.evaluate((isRtl) => {
          const main = document.querySelector(".course-main-stage")?.getBoundingClientRect();
          const drawer = document.querySelector(".course-syllabus-drawer")?.getBoundingClientRect();
          const stripLeft = document.querySelector(".course-top-strip-left")?.getBoundingClientRect();
          const stripRight = document.querySelector(".course-top-strip-right")?.getBoundingClientRect();
          const topStripNoOverlap =
            Boolean(stripLeft && stripRight) &&
            (stripLeft!.bottom <= stripRight!.top + 2 ||
              stripRight!.bottom <= stripLeft!.top + 2 ||
              (isRtl ? stripRight!.right <= stripLeft!.left + 2 : stripLeft!.right <= stripRight!.left + 2));
          return main && drawer
            ? {
                isRtl,
                topStripNoOverlap,
                mainLeft: main.left,
                mainRight: main.right,
                mainBottom: main.bottom,
                drawerTop: drawer.top,
                drawerLeft: drawer.left,
                drawerRight: drawer.right,
              }
            : null;
        }, locale === "ar");
        expect(layoutGeometry).not.toBeNull();
        expect(layoutGeometry!.topStripNoOverlap, `${locale} @ ${width}px course-top-strip elements overlap`).toBe(true);
        if (width <= 900) {
          expect(
            layoutGeometry!.drawerTop,
            `${locale} @ ${width}px drawer must stack below main stage`,
          ).toBeGreaterThanOrEqual(layoutGeometry!.mainBottom - 4);
        } else {
          if (locale === "ar") {
            expect(layoutGeometry!.mainLeft).toBeGreaterThanOrEqual(layoutGeometry!.drawerRight - 4);
          } else {
            expect(layoutGeometry!.drawerLeft).toBeGreaterThanOrEqual(layoutGeometry!.mainRight - 4);
          }
        }

        if (width <= 900) await learner.locator("#section-tab-overview").click();
        // Keyboard focus verification at top
        const firstPlayControl = learner.locator(".lesson-video-hud button").first();
        await firstPlayControl.focus();
        await expect(firstPlayControl).toBeFocused();
        const topShot = await learner.screenshot({ path: testInfo.outputPath(`p09-matrix-room-${locale}-${width}-top-${testInfo.project.name}.png`), fullPage: false });
        await saveScreenshotCopy(`matrix/p09-room-${locale}-${width}-top-${testInfo.project.name}.png`, topShot);

        // 2. Stage checks: recall cards (flip + reduced motion), mini-quiz, evaluations
        await learner.locator('[data-stage-tab="recall"]').click();
        await expect(learner.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");
        const flipBtn = learner.locator("#lesson-recall [data-recall-flip]").first();
        await flipBtn.focus();
        await expect(flipBtn).toBeFocused();
        const reducedDuration = await learner
          .locator("#lesson-recall .lesson-recall-flipcard-inner")
          .evaluate((el) => Number.parseFloat(getComputedStyle(el).transitionDuration));
        expect(reducedDuration).toBeLessThanOrEqual(0.001);

        await flipBtn.press("Enter");
        await expect(flipBtn).toHaveAttribute("aria-pressed", "true");
        await assertViewportIntegrity(
          learner,
          [
            "#lesson-recall [data-recall-flip]",
            "#lesson-recall [data-recall-more-menu-trigger]",
            "#lesson-recall .lesson-recall-check-btn",
            "[data-stage-primary-cta]",
          ],
          `${locale} course-room recall @ ${width}px`,
        );
        await flipBtn.press("Space");
        await expect(flipBtn).toHaveAttribute("aria-pressed", "false");

        await learner.locator('[data-stage-tab="quiz"]').click();
        await expect(learner.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "quiz");
        await assertViewportIntegrity(
          learner,
          [
            "#validation-quiz input[type=radio]",
            "#validation-quiz button[type=submit]",
          ],
          `${locale} course-room quiz @ ${width}px`,
        );
        const scrolledShot = await learner.screenshot({ path: testInfo.outputPath(`p09-matrix-room-${locale}-${width}-scrolled-${testInfo.project.name}.png`), fullPage: false });
        await saveScreenshotCopy(`matrix/p09-room-${locale}-${width}-scrolled-${testInfo.project.name}.png`, scrolledShot);

        await learner.locator(".course-room-assessments").scrollIntoViewIfNeeded();
        await assertViewportIntegrity(
          learner,
          [".course-room-assessments .course-assessment-card", ".course-room-assessments .course-btn-primary"],
          `${locale} assessments section @ ${width}px`,
        );
      }

      // 3. Final evaluation page across all widths (top + scrolled)
      await learner.goto(`/${locale}/apprendre/${slug}/quiz/${assessment.id}`, { waitUntil: "load" });
      await expect(learner.locator(".assessment-player-shell")).toBeVisible();
      for (const width of widths) {
        const height = width <= 375 ? 812 : 900;
        await learner.setViewportSize({ width, height });
        await learner.evaluate(
          () =>
            new Promise<void>((resolve) => {
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  window.scrollTo(0, 0);
                  resolve();
                });
              });
            }),
        );
        await assertViewportIntegrity(
          learner,
          [
            ".course-room-back",
            ".assessment-player-header",
            ".assessment-timer",
            ".assessment-question-navigator",
            ".assessment-choice",
            ".assessment-player-footer button",
          ],
          `${locale} final-quiz top @ ${width}px`,
        );
        const firstChoice = learner.locator(".assessment-choice input[type=radio]").first();
        await firstChoice.focus();
        await expect(firstChoice).toBeFocused();
        const quizTopShot = await learner.screenshot({ path: testInfo.outputPath(`p09-matrix-quiz-${locale}-${width}-top-${testInfo.project.name}.png`), fullPage: false });
        await saveScreenshotCopy(`matrix/p09-quiz-${locale}-${width}-top-${testInfo.project.name}.png`, quizTopShot);

        await learner.locator(".assessment-player-footer").scrollIntoViewIfNeeded();
        await assertViewportIntegrity(
          learner,
          [".assessment-choice", ".assessment-player-footer button"],
          `${locale} final-quiz scrolled @ ${width}px`,
        );
        const quizScrolledShot = await learner.screenshot({ path: testInfo.outputPath(`p09-matrix-quiz-${locale}-${width}-scrolled-${testInfo.project.name}.png`), fullPage: false });
        await saveScreenshotCopy(`matrix/p09-quiz-${locale}-${width}-scrolled-${testInfo.project.name}.png`, quizScrolledShot);
      }
    }

    expect(consoleErrors).toEqual([]);
    await learnerCtx.close();
  } finally {
    if (courseId) await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]);
    if (createdAssetIds.length > 0) {
      await db.query(`DELETE FROM video_assets WHERE id = ANY($1)`, [createdAssetIds]);
    }
    for (const user of usersToCleanup) {
      await user.cleanup();
    }
    await db.end();
  }
});
