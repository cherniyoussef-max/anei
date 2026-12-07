import crypto, { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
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

function makeSyntheticMp4(durationSeconds: number): Buffer {
  const mkBox = (type: string, payload: Uint8Array) => {
    const out = new Uint8Array(8 + payload.length);
    new DataView(out.buffer).setUint32(0, out.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(payload, 8);
    return out;
  };
  const mvhd = new Uint8Array(24);
  const view = new DataView(mvhd.buffer);
  mvhd[0] = 0;
  view.setUint32(12, 1000, false);
  view.setUint32(16, durationSeconds * 1000, false);
  return Buffer.concat([
    mkBox("ftyp", Buffer.from("isom\0\0\x02\0isom")),
    mkBox("moov", mkBox("mvhd", mvhd)),
    mkBox("mdat", new Uint8Array(256)),
  ]);
}

test("Phase 09 R2 upload, interrupted/retry, replace video, unauthorized boundary, trusted duration, and FR/AR flip recall", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.skip(!baseURL || !hasIsolatedEnv, "Requires isolated E2E runner with MinIO, Redis, and disposable PostgreSQL");
  test.setTimeout(150_000);

  const origin = new URL(baseURL!).origin;
  const db = new Client({ connectionString: getTestDbUrl() });
  await db.connect();
  await verifyIsolatedRunDatabaseOwnership(db);

  const usersToCleanup: IsolatedUser[] = [];
  const slug = `phase09-r2-${randomUUID().slice(0, 8)}`;
  let courseId: string | undefined;
  const uploadedObjectKeys: string[] = [];
  const consoleErrors: string[] = [];

  async function mutate(api: APIRequestContext, method: string, path: string, expectedStatus: number, data: object) {
    const response = await api.fetch(path, { method, headers: { origin }, data });
    expect(response.status(), `${method} ${path}: ${await response.text()}`).toBe(expectedStatus);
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

    // Non-admin learner cannot access upload-url or lesson creation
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

    // 1. Interrupted upload, size mismatch, cross-admin 403, and completion retry with trusted mvhd duration
    const forgedDurationMp4 = makeSyntheticMp4(37);
    const sessionRes = await mutate(apiA, "POST", "/api/admin/media/video/upload-url", 201, {
      filename: "trusted-37s.mp4",
      fileSizeBytes: forgedDurationMp4.length,
      mimeType: "video/mp4",
      durationSeconds: 1,
      courseId,
    });
    expect(sessionRes.provider).toBe("CLOUDFLARE_R2");
    expect(sessionRes.method).toBe("PUT");
    uploadedObjectKeys.push(sessionRes.objectKey);

    // Complete before PUT -> 404 R2_OBJECT_NOT_FOUND
    const missingComplete = await mutate(apiA, "POST", `/api/admin/media/video/${sessionRes.assetId}/complete`, 404, {
      durationSeconds: 1,
    });
    expect(missingComplete.error).toBe("R2_OBJECT_NOT_FOUND");

    // Truncated / mismatched Content-Length PUT is rejected by MinIO/SigV4, leaving asset UPLOADING
    const partialPut = await page.request.fetch(sessionRes.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4" },
      data: forgedDurationMp4.subarray(0, 48),
    });
    expect(partialPut.ok()).toBe(false);
    const mismatchComplete = await mutate(apiA, "POST", `/api/admin/media/video/${sessionRes.assetId}/complete`, 404, {
      durationSeconds: 1,
    });
    expect(mismatchComplete.error).toBe("R2_OBJECT_NOT_FOUND");

    // Full PUT
    const fullPut = await page.request.fetch(sessionRes.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4" },
      data: forgedDurationMp4,
    });
    expect(fullPut.ok()).toBe(true);

    // Cross-admin B cannot complete Admin A's upload
    const adminBCtx = await browser.newContext({ baseURL });
    const adminBPage = await adminBCtx.newPage();
    await signInWithIsolatedUser(adminBPage, adminB, "DemoAdmin!!2026");
    await mutate(adminBPage.request, "POST", `/api/admin/media/video/${sessionRes.assetId}/complete`, 403, {
      durationSeconds: 37,
    });
    await adminBCtx.close();

    // First complete returns container duration 37s (ignoring forged 1s)
    const completed1 = await mutate(apiA, "POST", `/api/admin/media/video/${sessionRes.assetId}/complete`, 200, {
      durationSeconds: 1,
    });
    expect(completed1.durationSeconds).toBe(37);
    expect(completed1.idempotentReplay).toBeUndefined();

    // Retry complete is idempotent
    const retryComplete = await mutate(apiA, "POST", `/api/admin/media/video/${sessionRes.assetId}/complete`, 200, {
      durationSeconds: 99,
    });
    expect(retryComplete.idempotentReplay).toBe(true);
    expect(retryComplete.durationSeconds).toBe(37);

    // Create lesson with forged short durationSeconds=1 -> server attaches READY asset & overrides to 37s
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
    expect(createdLesson.durationSeconds).toBe(37);

    // 2. Replace existing lesson video via UI (`AdminLessonRow` -> `AdminCloudflareVideoUploader`)
    await page.goto(`/fr/admin/courses/editor/${courseId}?section=lessons`);
    const studioRow = page.locator(".studio-lesson").filter({ hasText: "Rappel actif et inclusion" });
    await studioRow.getByRole("button", { name: "Modifier" }).click();

    const replacementMp4 = await readFile("public/demo/avs-practice.mp4");
    const editForm = page.locator("article form.admin-course-form").filter({ has: page.getByRole("button", { name: "Annuler" }) });
    await editForm.getByRole("button", { name: "Remplacer la vidéo" }).click();
    await editForm.locator('input[type=file][accept^="video/"]').setInputFiles({
      name: "replacement.mp4",
      mimeType: "video/mp4",
      buffer: replacementMp4,
    });
    await expect(editForm.locator('[name="videoUrl"]')).toHaveValue(/^course\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]+\.mp4$/);
    const replacedKey = await editForm.locator('[name="videoUrl"]').inputValue();
    expect(replacedKey).not.toBe(completed1.objectKey);
    uploadedObjectKeys.push(replacedKey);

    const savePatch = page.waitForResponse(
      (res) => res.url().endsWith(`/api/admin/lessons/${createdLesson.id}`) && res.request().method() === "PATCH",
    );
    await editForm.getByRole("button", { name: "Enregistrer" }).click();
    expect((await savePatch).status()).toBe(200);

    const dbLessonAfterReplace = await db.query(
      `SELECT video_url, duration_seconds FROM lessons WHERE id = $1`,
      [createdLesson.id],
    );
    expect(dbLessonAfterReplace.rows[0].video_url).toBe(replacedKey);
    expect(dbLessonAfterReplace.rows[0].duration_seconds).toBe(5);
    const oldAssetRow = await db.query(`SELECT lesson_id FROM video_assets WHERE id = $1`, [sessionRes.assetId]);
    expect(oldAssetRow.rows[0].lesson_id).toBeNull();

    // Add bilingual flashcards (2 cards), mini-quiz, and final assessment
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

    // 3. Non-entitled learner cannot access private MinIO playback URL or workspace
    await outsiderPage.goto(`/fr/apprendre/${slug}`);
    await expect(outsiderPage).not.toHaveURL(new RegExp(`/apprendre/${slug}$`));
    const rawMinioUrl = `${new URL(sessionRes.uploadUrl).origin}${new URL(sessionRes.uploadUrl).pathname.replace(
      sessionRes.objectKey,
      replacedKey,
    )}`;
    const unsignedFetch = await outsiderPage.request.get(rawMinioUrl);
    expect(unsignedFetch.status()).toBe(403);
    await outsiderCtx.close();

    // 4. Entitled learner playback + progress + FR/AR flip revision cards + keyboard + reduced-motion + quiz + exam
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

    // FR check + R2/MinIO video playback + forged progress rejection
    await learner.goto(`/fr/apprendre/${slug}`, { waitUntil: "networkidle" });
    await expect(learner.locator("html")).toHaveAttribute("dir", "ltr");
    const player = learner.locator("video");
    await expect.poll(() => player.evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);
    const currentVideoSrc = await player.evaluate((el) => (el as HTMLVideoElement).currentSrc);
    expect(currentVideoSrc).toContain("X-Amz-Signature=");

    const forgedProgress = await mutate(learner.request, "PUT", "/api/progress", 200, {
      lessonId: createdLesson.id,
      positionSeconds: 0,
      watchedSeconds: 1,
      completed: true,
    });
    expect(forgedProgress.lessonCompleted).toBe(false);

    // Keyboard interaction on FR flip card (focus -> Enter -> Verso -> Space -> Recto -> Enter -> Compris)
    const flipButton = learner.locator("#lesson-recall [data-recall-flip]").first();
    await flipButton.focus();
    await flipButton.press("Enter");
    await expect(flipButton).toHaveAttribute("aria-pressed", "true");
    await expect(learner.getByText("Décrire les gestes observables sans interprétation hâtive.")).toBeVisible();

    await flipButton.press("Space");
    await expect(flipButton).toHaveAttribute("aria-pressed", "false");

    await flipButton.press("Enter");
    await expect(flipButton).toHaveAttribute("aria-pressed", "true");
    await learner.getByRole("button", { name: "Compris", exact: true }).click();
    await expect(learner.locator("#lesson-recall .lesson-recall-counter")).toContainText("1 / 2");

    // Toggle "Toutes les cartes" grid view and back
    await learner.getByRole("button", { name: "Toutes les cartes" }).click();
    await expect(learner.locator("#lesson-recall .lesson-recall-mini-card")).toHaveCount(2);
    await learner.locator("#lesson-recall .lesson-recall-mini-card").nth(1).click();
    await expect(learner.getByText("Ajuster la consigne ou le support selon le besoin repéré.")).toBeVisible();
    await learner.getByRole("button", { name: "Mode carte" }).click();

    await expect
      .poll(() => learner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    await learner.screenshot({ path: testInfo.outputPath(`p09-fr-${testInfo.project.name}.png`), fullPage: true });

    // Reduced-motion check + Arabic RTL check
    await learner.emulateMedia({ reducedMotion: "reduce" });
    await learner.goto(`/ar/apprendre/${slug}`, { waitUntil: "networkidle" });
    await expect(learner.locator("html")).toHaveAttribute("dir", "rtl");
    await expect.poll(() => learner.locator("video").evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);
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
    await learner.screenshot({ path: testInfo.outputPath(`p09-ar-rtl-${testInfo.project.name}.png`), fullPage: true });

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
    if (uploadedObjectKeys.length > 0) {
      await db.query(`DELETE FROM video_assets WHERE playback_hls_url = ANY($1)`, [uploadedObjectKeys]);
    }
    for (const user of usersToCleanup) {
      await user.cleanup();
    }
    await db.end();
  }
});
