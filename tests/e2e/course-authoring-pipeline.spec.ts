import "dotenv/config";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { Client } from "pg";

const database = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const localHost = (host: string) => ["localhost", "127.0.0.1", "[::1]"].includes(host);

async function signInFixture(page: Page, db: Client, role: "admin" | "learner", ids: string[]) {
  const id = randomUUID();
  const email = `course-qa-${id}@anei.local`;
  const sourceEmail = `${role}@anei.local`;
  const user = await db.query(
    `insert into "user" (id,name,email,email_verified,role,created_at,updated_at)
     select $1,'Local course QA',$2,true,role,now(),now() from "user" where email=$3`, [id, email, sourceEmail],
  );
  expect(user.rowCount, "seed the local ANEI test accounts before running authenticated journeys").toBe(1);
  ids.push(id);
  await db.query(
    `insert into account (id,account_id,provider_id,user_id,password,created_at,updated_at)
     select $1,$2,a.provider_id,$2,a.password,now(),now() from account a join "user" u on u.id=a.user_id
     where u.email=$3 and a.provider_id='credential'`, [randomUUID(), id, sourceEmail],
  );
  if (role === "learner") {
    await db.query(
      `insert into persona_membership(id,user_id,persona,status,is_primary,created_at,updated_at)
       values ($1,$2,'STUDENT','ACTIVE',true,now(),now())`, [randomUUID(), id],
    );
  }
  await page.goto("/fr/connexion");
  await page.locator("#login-email-input").fill(email);
  await page.locator("#login-password-input").fill(role === "admin" ? "DemoAdmin!!2026" : "DemoLearner!2026");
  await page.getByRole("button", { name: "Accéder à mon espace" }).click();
  const getSessionCookie = async () => (await page.context().cookies()).find(cookie => cookie.name.includes("session_token"));
  await expect.poll(async () => Boolean(await getSessionCookie())).toBe(true);
  const cookie = (await getSessionCookie())!;
  await db.query(
    `insert into auth_session_assurance (id,session_id,user_id,method,verified_at,completed_at,expires_at,created_at,updated_at)
     select gen_random_uuid()::text,id,user_id,'EMAIL',now(),now(),expires_at,now(),now() from session where token=$1
     on conflict(session_id) do update set verified_at=now(),completed_at=now(),expires_at=excluded.expires_at`,
    [decodeURIComponent(cookie.value).split(".")[0]],
  );
  return id;
}

test("a bilingual course goes from draft and real video upload to practice and a graded final", async ({ page, browser, baseURL, isMobile }, testInfo) => {
  test.skip(isMobile || !baseURL || !database || !localHost(new URL(baseURL).hostname) || !localHost(new URL(database).hostname), "Desktop authoring studio and isolated local app/PostgreSQL required (learner checks use 375px mobile context)");
  test.setTimeout(120_000);
  const origin = new URL(baseURL!).origin;
  const db = new Client({ connectionString: database });
  await db.connect();
  const users: string[] = [];
  const learnerContext = await browser.newContext({ baseURL, viewport: { width: 375, height: 820 }, hasTouch: true, isMobile: true });
  const slug = `course-qa-${randomUUID().slice(0, 8)}`;
  let courseId: string | undefined;
  let videoPath: string | undefined;

  async function mutate(api: APIRequestContext, method: string, path: string, status: number, data: object) {
    const response = await api.fetch(path, { method, headers: { origin }, data });
    expect(response.status(), `${method} ${path}: ${await response.text()}`).toBe(status);
    return response.json();
  }

  try {
    await signInFixture(page, db, "admin", users);
    await page.goto("/fr/admin/courses/editor");
    await page.getByText("Avancé (adresse web de la formation)").click();
    for (const [name, value] of Object.entries({
      titleFr: `Observer en classe ${slug}`, titleAr: "ملاحظة ما يحدث في القسم",
      summaryFr: "Décrire une situation en classe avant de proposer une adaptation.",
      summaryAr: "وصف ما يحدث داخل القسم قبل اقتراح تكييف.", trainerName: "Équipe pédagogique",
      category: "Pédagogie inclusive", duration: "2", slug,
    })) await page.locator(`[name="${name}"]`).fill(value);
    await page.screenshot({ path: testInfo.outputPath("draft-authoring-fr.png") });
    const draftResponse = page.waitForResponse(r => r.url().endsWith("/api/admin/courses") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Enregistrer le brouillon" }).click();
    const draft = await draftResponse;
    expect(draft.status()).toBe(201);
    const { course } = await draft.json();
    courseId = course.id;
    expect(course.published).toBe(false);
    await expect(page).toHaveURL(/section=programme/);
    const api = page.request;
    const courseEndpoint = `/api/admin/courses/${courseId}`;
    const draftPublication = await mutate(api, "PATCH", courseEndpoint, 409, { published: true });
    expect(draftPublication.error).toBe("COURSE_OBJECTIVES_REQUIRED");
    await mutate(api, "PATCH", courseEndpoint, 200, { objectives: { fr: ["Distinguer l’observation de l’interprétation"], ar: ["التمييز بين الملاحظة والتفسير"] } });
    expect((await mutate(api, "PATCH", courseEndpoint, 409, { published: true })).error).toBe("ASSESSMENT_QCM_REQUIRED");

    const lessonForm = page.locator("details[open] form").first();
    await lessonForm.locator('[name="titleFr"]').fill("Observer avant d’interpréter");
    await lessonForm.locator('[name="titleAr"]').fill("الملاحظة قبل التفسير");
    const lessonResponse = page.waitForResponse(r => r.url().endsWith("/api/admin/lessons") && r.request().method() === "POST");
    await lessonForm.getByRole("button", { name: "Ajouter la leçon" }).click();
    const lessonResult = await lessonResponse;
    expect(lessonResult.status()).toBe(201);
    const { lesson } = await lessonResult.json();

    // Opens directly into the single-page unified lesson studio
    await expect(page).toHaveURL(new RegExp(`/fr/admin/courses/editor/${courseId}/lessons/${lesson.id}$`));
    await expect(page.locator("#video")).toBeVisible();

    const video = await readFile("public/demo/inclusion-intro.mp4");
    const attachVideoSave = page.waitForResponse(
      r => r.url().endsWith(`/api/admin/lessons/${lesson.id}`) && r.request().method() === "PATCH",
    );
    await page.locator('#video input[type=file][accept^="video/"]').setInputFiles({
      name: "lesson.mp4", mimeType: "video/mp4", buffer: video,
    });
    await expect(page.locator('#video [name="videoUrl"]')).toHaveValue(/^(?:\/api\/storage\/files\/video\/|course\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]+\/(?:pub-[0-9a-f-]+\.mp4)|course\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]+\.mp4)/);
    expect((await attachVideoSave).status()).toBe(200);
    await expect(page.locator("#video").getByText("5 s", { exact: true }).first()).toBeVisible();
    videoPath = await page.locator('#video [name="videoUrl"]').inputValue();
    if (videoPath.startsWith("/api/storage/files/")) {
      const videoFile = await api.get(videoPath);
      expect(videoFile.status()).toBe(200);
      expect(await videoFile.body()).toEqual(video);
    } else {
      const { rows: [asset] } = await db.query(
        `select status, provider, playback_hls_url from video_assets where playback_hls_url = $1`,
        [videoPath],
      );
      expect(asset).toBeTruthy();
      expect(asset.status).toBe("READY");
      expect(asset.provider).toBe("CLOUDFLARE_R2");
    }
    await mutate(api, "PATCH", `/api/admin/lessons/${lesson.id}`, 200, { descriptionFr: "Une observation décrit un fait." });

    // Edit transcript, quiz, and flashcards inline on the same lesson studio page
    const transcriptPanel = page.locator("#transcript details").filter({ hasText: "Français" });
    if (!(await transcriptPanel.evaluate(el => (el as HTMLDetailsElement).open))) {
      await transcriptPanel.locator("summary").click();
    }
    const transcript = page.getByRole("textbox", { name: /Texte horodaté.*Français/ });
    await transcript.fill("WEBVTT\n\n00:00.000 --> 00:02.000\nDécrire ce que l’on voit.\n\n00:02.000 --> 00:04.900\nChoisir ensuite une adaptation.");
    await page.getByRole("button", { name: "Enregistrer la transcription" }).click();
    await expect(page.locator("#transcript").getByText("Enregistré.", { exact: true })).toBeVisible();

    const practice = page.locator("#quiz form").filter({ has: page.locator('[name="promptFr"]') });
    for (const [name, value] of Object.entries({
      promptFr: "Par quoi commencer ?", promptAr: "بماذا نبدأ؟",
      "fr-0": "Observer", "ar-0": "الملاحظة", "fr-1": "Interpréter", "ar-1": "التفسير",
      explanationFr: "L’observation fournit des faits.", explanationAr: "توفّر الملاحظة معلومات واقعية.",
    })) await practice.locator(`[name="${name}"]`).fill(value);
    await practice.locator('[name="correct"]').selectOption("0");
    await practice.getByRole("button", { name: "Ajouter la question" }).click();
    await expect(page.locator("#quiz").getByText("Par quoi commencer ?", { exact: true })).toBeVisible();

    const addFlashcardPanel = page.locator("#flashcards details").filter({ hasText: "Ajouter une fiche" });
    if (!(await addFlashcardPanel.evaluate(el => (el as HTMLDetailsElement).open))) {
      await addFlashcardPanel.locator("summary").click();
    }
    const flashcard = page.locator("#flashcards form").filter({ has: page.locator('[name="conceptFr"]') });
    for (const [name, value] of Object.entries({
      conceptFr: "Observation factuelle", conceptAr: "الملاحظة الموضوعية",
      definitionFr: "Une description factuelle.", definitionAr: "وصف دون تأويل.",
      contextScenarioFr: "L’élève ouvre son cahier.", contextScenarioAr: "يفتح التلميذ كراسه.",
    })) await flashcard.locator(`[name="${name}"]`).fill(value);
    await flashcard.getByRole("button", { name: "Enregistrer la fiche" }).click();
    const savedCard = page.locator("#flashcards details").filter({ has: page.getByText("Observation factuelle", { exact: true }) });
    await savedCard.locator("summary").click();
    await savedCard.getByRole("textbox", { name: "Réponse (FR)" }).fill("Une description sans interprétation.");
    const editedCard = page.waitForResponse(r => r.url().endsWith("/learning-material") && r.request().method() === "PATCH");
    await savedCard.getByRole("button", { name: "Enregistrer la fiche" }).click();
    expect((await editedCard).status()).toBe(200);

    await page.getByRole("link", { name: /Retour aux leçons/ }).click();
    await expect(page.getByRole("heading", { name: "Plan des leçons" })).toBeVisible();
    const studioLesson = page.locator(".studio-lesson").filter({ hasText: "Observer avant d’interpréter" });
    await expect(studioLesson.getByText("FR", { exact: true })).toBeVisible();
    await expect(studioLesson.locator(".studio-lesson-metadata")).toContainText("Quiz 1");
    await studioLesson.getByRole("link", { name: "Aperçu" }).click();
    await expect(page.getByRole("heading", { name: "Vue apprenant" })).toBeVisible();
    await expect.poll(() => page.locator("video").evaluate(el => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);
    await expect(page.getByText("Par quoi commencer ?", { exact: true })).toBeVisible();
    await expect(page.getByText("Observation factuelle", { exact: true })).toBeVisible();
    await expect(page.getByRole("radio")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("studio-preview-fr.png"), fullPage: true });

    const second = (await mutate(api, "POST", "/api/admin/lessons", 201, {
      courseId, position: 2, titleFr: "Choisir une adaptation", titleAr: "اختيار تكييف",
      durationSeconds: 5, videoUrl: videoPath,
    })).lesson;
    await mutate(api, "PATCH", `/api/admin/lessons/${second.id}/learning-material`, 200, {
      kind: "question", promptFr: "Quelle est l’étape suivante ?", promptAr: "ما الخطوة التالية؟",
      explanationFr: "Choisissez une adaptation qui répond à l’observation.", explanationAr: "اختر تكييفًا يستجيب للملاحظة.",
      options: [{ textFr: "Adapter l’activité", textAr: "تكييف النشاط" }, { textFr: "Ignorer le besoin", textAr: "تجاهل الحاجة" }], correctIndex: 0,
    });
    const temporary = (await mutate(api, "POST", "/api/admin/lessons", 201, {
      courseId, position: 3, titleFr: "Leçon à retirer", titleAr: "درس للحذف", durationSeconds: 0,
    })).lesson;
    await mutate(api, "DELETE", `/api/admin/lessons/${temporary.id}`, 200, {});

    const observationModule = (await mutate(api, "POST", "/api/admin/modules", 201, {
      courseId, position: 1, titleFr: "Observer", titleAr: "الملاحظة",
    })).module;
    const adaptationModule = (await mutate(api, "POST", "/api/admin/modules", 201, {
      courseId, position: 2, titleFr: "Adapter", titleAr: "التكييف",
    })).module;
    await mutate(api, "PATCH", `/api/admin/lessons/${lesson.id}`, 200, { moduleId: observationModule.id });
    await mutate(api, "PATCH", `/api/admin/lessons/${second.id}`, 200, { moduleId: observationModule.id });
    const outlinePath = `/fr/admin/courses/editor/${courseId}?section=lessons`;
    await page.goto(outlinePath);
    await expect(page.locator(".studio-lesson").first()).toContainText("Observer avant d’interpréter");
    const reorderSave = page.waitForResponse((r) => r.url().endsWith("/api/admin/lessons/reorder") && r.request().method() === "POST");
    await studioLesson.getByRole("button", { name: "Descendre" }).click();
    expect((await reorderSave).status()).toBe(200);
    await expect(page.locator(".studio-lesson").first()).toContainText("Choisir une adaptation");
    await mutate(api, "PATCH", `/api/admin/lessons/${second.id}`, 200, { moduleId: adaptationModule.id });
    for (const language of ["fr", "ar"]) {
      await page.goto(outlinePath.replace("/fr/", `/${language}/`));
      await expect(page.locator(".studio-lesson").first()).toContainText(language === "ar" ? "الملاحظة قبل التفسير" : "Observer avant d’interpréter");
      await expect(page.locator("html")).toHaveAttribute("dir", language === "ar" ? "rtl" : "ltr");
      for (const width of [375, 768, 1024, 1280, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (width === 375 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`studio-${language}-${width}.png`), fullPage: true });
      }
    }

    const assessment = (await mutate(api, "POST", "/api/admin/learning-assessments", 201, {
      courseId, titleFr: "Évaluation finale", titleAr: "التقييم النهائي", timeLimitSeconds: 300, passingScore: 60, maxAttempts: 2,
    })).assessment;
    const examPath = `/api/admin/learning-assessments/${assessment.id}`;
    const gradedQuestion = (await mutate(api, "POST", `${examPath}/questions`, 201, {
      promptFr: "Quel énoncé décrit un fait ?", promptAr: "أي عبارة تصف واقعة؟", type: "SINGLE_CHOICE", position: 1, points: 1,
      options: [{ textFr: "L’élève ouvre son cahier", textAr: "يفتح التلميذ كراسه", position: 1, isCorrect: true },
        { textFr: "L’élève semble toujours indifférent", textAr: "يبدو التلميذ غير مهتم", position: 2, isCorrect: false },
        { textFr: "L’élève veut éviter la tâche", textAr: "يريد التلميذ تفادي المهمة", position: 3, isCorrect: false }],
    })).question;
    await mutate(api, "POST", `${examPath}/publication`, 200, { published: true });
    await mutate(api, "PATCH", courseEndpoint, 200, { published: true });

    const learner = await learnerContext.newPage();
    const learnerId = await signInFixture(learner, db, "learner", users);
    await db.query(`insert into enrollments (id,user_id,course_id,source,enrolled_at) values ($1,$2,$3,'MANUAL',now())`,
      [randomUUID(), learnerId, courseId]);
    await learner.goto(`/fr/apprendre/${slug}`);
    await expect(learner.getByRole("heading", { name: "Observer avant d’interpréter" })).toBeVisible();
    await learner.locator("[data-focus-toggle]").click();
    await expect(learner).toHaveURL(/mode=focus/);
    await expect(learner.locator("#programme")).toBeHidden();
    await expect(learner.locator("#questions").first()).toBeHidden();
    await expect(learner.locator("#notes")).toBeHidden();
    await learner.locator('[data-stage-tab="recall"]').click();
    await learner.locator("#lesson-recall [data-recall-flip]").first().click();
    await expect(learner.getByText("Une description sans interprétation.")).toBeVisible();
    await learner.locator('[data-stage-tab="quiz"]').click();
    await expect(learner.getByRole("heading", { name: "S’exercer après la vidéo" })).toBeVisible();
    await learner.screenshot({ path: testInfo.outputPath("learner-focus-fr-375.png"), fullPage: true });
    await learner.locator("[data-focus-exit]").click();
    await learner.getByRole("tab", { name: "Plan du cours" }).click();
    await expect(learner.locator("#programme")).toBeVisible();
    await learner.getByRole("tab", { name: "Notes" }).click();
    await expect(learner.locator("#notes")).toBeVisible();
    await learner.getByRole("tab", { name: "Aperçu" }).click();
    await learner.locator('[data-stage-tab="video"]').click();
    const player = learner.locator("video");
    await expect.poll(() => player.evaluate(el => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);
    await learner.getByRole("button", { name: "Passer la vidéo", exact: true }).click();
    await expect(learner.locator("#lesson-recall")).toBeFocused();
    await learner.locator('[data-stage-tab="video"]').click();
    const { rows: [before] } = await db.query(
      `select coalesce(max(lp.watched_seconds),0)::int as seconds from lesson_progress lp
       join enrollments e on e.id=lp.enrollment_id where e.user_id=$1 and lp.lesson_id=$2`, [learnerId, lesson.id],
    );
    expect(before.seconds).toBe(0);
    // Speed and captions live in the in-player settings menu (the toolbar under the video was removed).
    await learner.locator("[data-player-settings-toggle]").first().click();
    const settings = learner.locator("[data-player-settings-sheet]");
    await settings.getByRole("group", { name: "Vitesse de lecture" }).getByRole("button", { name: "1.25×" }).click();
    await expect.poll(() => player.evaluate(el => (el as HTMLVideoElement).playbackRate)).toBe(1.25);
    await settings.locator("[data-settings-captions-toggle]").click();
    await learner.keyboard.press("Escape");
    await expect.poll(() => player.evaluate(el => (el as HTMLVideoElement).textTracks[0]?.mode)).toBe("showing");
    await learner.getByRole("tab", { name: "Transcription" }).click();
    await learner.getByRole("button", { name: "Aller à 0:02" }).click();
    await expect.poll(() => player.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(2);

    const videoControls = await learnerContext.newCDPSession(learner);
    await player.scrollIntoViewIfNeeded();
    const bounds = (await player.boundingBox())!;
    // Hold on open video, clear of the centre play and ±10 s buttons.
    await videoControls.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: bounds.x + bounds.width * 0.15, y: bounds.y + bounds.height / 2 }] });
    // Press and hold plays at 2x (the streaming-style "2x" pill), then returns to the chosen speed.
    await expect.poll(() => player.evaluate(el => (el as HTMLVideoElement).playbackRate)).toBe(2);
    await videoControls.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(() => player.evaluate(el => (el as HTMLVideoElement).playbackRate)).toBe(1.25);

    // Seeking to 0:02 and playing 2s..5s updates resume_seconds=5 while holding watched_seconds<5 and completed=false
    await expect.poll(async () => (await db.query(
      `select lp.resume_seconds from lesson_progress lp join enrollments e on e.id=lp.enrollment_id where e.user_id=$1 and lp.lesson_id=$2`,
      [learnerId, lesson.id],
    )).rows[0]?.resume_seconds).toBe(5);
    const { rows: [partialProgress] } = await db.query(
      `select lp.watched_seconds, lp.resume_seconds, lp.completed from lesson_progress lp join enrollments e on e.id=lp.enrollment_id where e.user_id=$1 and lp.lesson_id=$2`,
      [learnerId, lesson.id],
    );
    expect(partialProgress.resume_seconds).toBe(5);
    expect(partialProgress.watched_seconds).toBeLessThan(5);
    expect(partialProgress.completed).toBe(false);
    await expect(learner.getByText("Leçon terminée", { exact: true })).toHaveCount(0);

    // Rewind to 0:00 and watch the skipped start (~2.5s+) so cumulative server watch budget completes the lesson
    await learner.evaluate(() => window.dispatchEvent(new CustomEvent("anei:seek-video", { detail: { seconds: 0 } })));
    await expect.poll(async () => (await db.query(
      `select lp.completed from lesson_progress lp join enrollments e on e.id=lp.enrollment_id where e.user_id=$1 and lp.lesson_id=$2`,
      [learnerId, lesson.id],
    )).rows[0]?.completed, { timeout: 15_000 }).toBe(true);
    await expect(learner.getByText("Leçon terminée", { exact: true })).toBeVisible();

    await learner.locator('[data-stage-tab="quiz"]').click();
    await learner.getByRole("radio", { name: "Interpréter", exact: true }).check();
    const firstPractice = learner.waitForResponse(r => r.url().endsWith("/api/learning/quiz-attempt"));
    await learner.locator("#validation-quiz form button[type=submit]").click();
    expect((await (await firstPractice).json()).addedToReviewQueueCount).toBe(1);
    await expect(learner.getByRole("link", { name: "Voir mes révisions" })).toHaveAttribute("href", "/fr/dashboard#daily-review");
    await learner.getByRole("button", { name: "Retenter le quiz" }).click();
    await learner.getByRole("radio", { name: "Observer", exact: true }).check();
    const practiceResult = learner.waitForResponse(r => r.url().endsWith("/api/learning/quiz-attempt"));
    await learner.locator("#validation-quiz form button[type=submit]").click();
    expect((await (await practiceResult).json()).scorePercentage).toBe(100);
    await expect(learner.getByText("L’observation fournit des faits.")).toBeVisible();
    await learner.screenshot({ path: testInfo.outputPath("learner-mobile-practice.png"), fullPage: true });
    // A passed practice quiz auto-advances to the next lesson after its 5 s countdown.
    await expect(learner.getByRole("heading", { name: "Choisir une adaptation" })).toBeVisible({ timeout: 15_000 });
    await expect(learner).toHaveURL(new RegExp(`lesson=${second.id}`));
    // The auto-advanced lesson starts its video on its own (muted fallback if sound is blocked).
    await expect.poll(() => learner.locator("#lesson-video video").evaluate(el => {
      const v = el as HTMLVideoElement;
      return !v.paused || v.ended;
    })).toBe(true);
    await expect.poll(async () => (await db.query(
      `select lp.completed from lesson_progress lp join enrollments e on e.id=lp.enrollment_id where e.user_id=$1 and lp.lesson_id=$2`,
      [learnerId, second.id],
    )).rows[0]?.completed, { timeout: 15_000 }).toBe(true);
    await learner.locator('[data-stage-tab="quiz"]').click();
    await learner.getByRole("radio", { name: "Adapter l’activité" }).check();
    const practiceSecond = learner.waitForResponse(r => r.url().endsWith("/api/learning/quiz-attempt"));
    await learner.locator("#validation-quiz form button[type=submit]").click();
    expect((await (await practiceSecond).json()).scorePercentage).toBe(100);

    for (const language of ["fr", "ar"]) {
      await learner.goto(`/${language}/apprendre/${slug}?lesson=${lesson.id}`);
      await expect(learner.locator("html")).toHaveAttribute("dir", language === "ar" ? "rtl" : "ltr");
      for (const width of [375, 768, 1024, 1280, 1440]) {
        await learner.setViewportSize({ width, height: 900 });
        await expect.poll(() => learner.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (width === 375 || width === 1440) await learner.screenshot({ path: testInfo.outputPath(`learner-${language}-${width}.png`) });
      }
    }

    await learner.goto(`/fr/apprendre/${slug}/quiz/${assessment.id}`);
    await expect(learner.getByRole("heading", { name: "Évaluation finale" })).toBeVisible();
    const attempt = (await mutate(learner.request, "POST", `/api/learning/assessments/${assessment.id}/attempts`, 200, {})).attempt;
    const result = await mutate(learner.request, "POST", `/api/learning/attempts/${attempt.id}/submit`, 200, {
      answers: [{ questionId: gradedQuestion.id, optionIds: [gradedQuestion.options[0].id] }],
    });
    expect(result.attempt.passed).toBe(true);
    expect(result.courseCompleted).toBe(true);
    expect(result.certificateCode).toMatch(/^ANEI-/);
    await mutate(api, "POST", "/api/admin/sudo/verify", 200, { password: "DemoAdmin!!2026" });
    expect((await mutate(api, "DELETE", courseEndpoint, 200, {})).archived).toBe(true);
    expect((await db.query("select published from courses where id=$1", [courseId])).rows[0].published).toBe(false);
  } finally {
    if (courseId) await db.query("delete from courses where id=$1", [courseId]);
    if (videoPath?.startsWith("/api/storage/files/")) {
      await db.query("delete from app_storage_files where object_key=$1", [videoPath.replace("/api/storage/files/", "")]);
    } else if (videoPath) {
      await db.query("delete from video_assets where playback_hls_url=$1", [videoPath]);
    }
    await db.query('delete from "user" where id=any($1)', [users]);
    await db.end();
    await learnerContext.close();
  }
});
