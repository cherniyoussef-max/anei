import "dotenv/config";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

const database = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const localHost = (host: string) => ["localhost", "127.0.0.1", "[::1]"].includes(host);

async function createAndSignInLearner(page: Page, db: Client, ids: string[]) {
  const id = randomUUID();
  const email = `telemetry-qa-${id}@anei.local`;
  const user = await db.query(
    `insert into "user" (id,name,email,email_verified,role,created_at,updated_at)
     select $1,'Telemetry QA',$2,true,'USER',now(),now() from "user" where email='learner@anei.local'`,
    [id, email],
  );
  expect(user.rowCount, "seed the local ANEI test accounts before running E2E telemetry verification").toBe(1);
  ids.push(id);
  await db.query(
    `insert into account (id,account_id,provider_id,user_id,password,created_at,updated_at)
     select $1,$2,a.provider_id,$2,a.password,now(),now() from account a join "user" u on u.id=a.user_id
     where u.email='learner@anei.local' and a.provider_id='credential'`,
    [randomUUID(), id],
  );
  await db.query(
    `insert into persona_membership (id,user_id,persona,status,is_primary,created_at,updated_at)
     values ($1,$2,'STUDENT','ACTIVE',true,now(),now())`,
    [randomUUID(), id],
  );

  await page.goto("/fr/connexion");
  await page.locator("#login-email-input").fill(email);
  await page.locator("#login-password-input").fill("DemoLearner!2026");
  await page.getByRole("button", { name: "Accéder à mon espace" }).click();
  const getCookie = async () => (await page.context().cookies()).find((cookie) => cookie.name.includes("session_token"));
  await expect.poll(async () => Boolean(await getCookie())).toBe(true);
  const cookie = (await getCookie())!;
  await db.query(
    `insert into auth_session_assurance (id,session_id,user_id,method,verified_at,completed_at,expires_at,created_at,updated_at)
     select gen_random_uuid()::text,id,user_id,'EMAIL',now(),now(),expires_at,now(),now() from session where token=$1
     on conflict(session_id) do update set verified_at=now(),completed_at=now(),expires_at=excluded.expires_at`,
    [decodeURIComponent(cookie.value).split(".")[0]],
  );
  return id;
}

test("PUT /api/progress and browser video player enforce server budget, separate resume, preserve checkpoints, and sync rewards", async ({ page, request, baseURL }) => {
  test.skip(!baseURL || !database || !localHost(new URL(baseURL).hostname) || !localHost(new URL(database).hostname), "Isolated local app and PostgreSQL required");
  test.setTimeout(120_000);

  const origin = new URL(baseURL!).origin;
  const db = new Client({ connectionString: database });
  await db.connect();

  const createdUsers: string[] = [];
  const createdCourses: string[] = [];

  try {
    // 0. Unauthenticated PUT /api/progress must reject with 401
    const unauth = await request.put("/api/progress", {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: { lessonId: randomUUID(), watchedSeconds: 10 },
    });
    expect(unauth.status()).toBe(401);

    const learnerId = await createAndSignInLearner(page, db, createdUsers);
    const courseId = randomUUID();
    createdCourses.push(courseId);
    const slug = `telemetry-e2e-${randomUUID().slice(0, 8)}`;

    const videoLessonId = randomUUID();
    const textLessonId = randomUUID();
    const longApiVideoId = randomUUID();
    const untimedVideoId = randomUUID();
    const checkpointId = randomUUID();
    const optA = randomUUID();
    const optB = randomUUID();
    const enrollmentId = randomUUID();

    await db.query(
      `insert into courses (id,slug,title_fr,title_ar,summary_fr,summary_ar,description_fr,description_ar,category,level,mode,trainer_name,duration_minutes,objectives,published,price_millimes,created_at,updated_at)
       values ($1,$2,'Télémétrie Vidéo','قياس الفيديو','Résumé','ملخص','Description','وصف','inclusion','beginner','online','Formateur',10,'{"fr":[],"ar":[]}'::jsonb,true,0,now(),now())`,
      [courseId, slug],
    );

    await db.query(
      `insert into lessons (id,course_id,position,title_fr,title_ar,duration_seconds,video_url,media_provider,preview,created_at)
       values
         ($1,$5,1,'Vidéo 5s interactive','فيديو 5ث',5,'/demo/inclusion-intro.mp4','internal',false,now()),
         ($2,$5,2,'Leçon texte finale','درس نصي',0,null,'internal',false,now()),
         ($3,$5,3,'Vidéo API 240s','فيديو 240ث',240,'/demo/inclusion-intro.mp4','internal',false,now()),
         ($4,$5,4,'Vidéo sans durée API','بدون مدة',0,'/demo/inclusion-intro.mp4','internal',false,now())`,
      [videoLessonId, textLessonId, longApiVideoId, untimedVideoId, courseId],
    );

    await db.query(
      `insert into video_checkpoint (id,lesson_id,trigger_seconds,kind,prompt_fr,prompt_ar,options,correct_option_id,position,created_at,updated_at)
       values ($1,$2,5,'QUIZ','Quel réflexe privilégier en classe inclusive ?','ما هي الخطوة الأولى؟',$3::jsonb,$4,0,now(),now())`,
      [
        checkpointId,
        videoLessonId,
        JSON.stringify([
          { id: optA, textFr: "Observer les besoins", textAr: "ملاحظة الاحتياجات" },
          { id: optB, textFr: "Ignorer le signal", textAr: "تجاهل الإشارة" },
        ]),
        optA,
      ],
    );

    await db.query(
      `insert into enrollments (id,user_id,course_id,status,progress_percent,enrolled_at)
       values ($1,$2,$3,'active',0,now())`,
      [enrollmentId, learnerId, courseId],
    );

    // 1. Direct authenticated HTTP verification of PUT /api/progress
    const burstStartedAt = Date.now();
    const playRes = await page.request.put("/api/progress", {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: { lessonId: longApiVideoId, positionSeconds: 0, playbackDeltaSeconds: 0, event: "play" },
    });
    expect(playRes.status()).toBe(200);

    let lastBurst = await playRes.json() as { watchedSeconds: number; lessonCompleted: boolean };
    for (let i = 0; i < 20; i++) {
      const burstRes = await page.request.put("/api/progress", {
        headers: { Origin: origin, "Content-Type": "application/json" },
        data: { lessonId: longApiVideoId, positionSeconds: 240, playbackDeltaSeconds: 15, event: "heartbeat" },
      });
      expect(burstRes.status()).toBe(200);
      lastBurst = await burstRes.json() as { watchedSeconds: number; lessonCompleted: boolean };
    }
    const burstElapsedSec = (Date.now() - burstStartedAt) / 1000;
    expect(lastBurst.lessonCompleted).toBe(false);
    expect(lastBurst.watchedSeconds).toBeLessThanOrEqual(Math.max(5, Math.ceil(burstElapsedSec * 2.1) + 2));
    expect(lastBurst.watchedSeconds).toBeLessThan(30);

    const untimedSpoof = await page.request.put("/api/progress", {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: { lessonId: untimedVideoId, watchedSeconds: 1, completed: true },
    });
    expect(untimedSpoof.status()).toBe(200);
    expect((await untimedSpoof.json()).lessonCompleted).toBe(false);

    // Remove the two API-only lessons so the 2 UI lessons define 100% course completion & certificate issuance
    await db.query(`delete from lessons where id = any($1)`, [[longApiVideoId, untimedVideoId]]);

    await page.goto(`/fr/apprendre/${slug}?lesson=${videoLessonId}`);
    const videoEl = page.locator("video");
    await expect.poll(() => videoEl.evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);

    // Start playback via UI button (ensures React hydration and Chromium user gesture), then seek to 60% (~3s)
    const initialPlayPromise = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.request().method() === "PUT" && (r.request().postData() ?? "").includes('"play"'),
      { timeout: 10_000 },
    );
    await page.getByRole("button", { name: "Lire la vidéo", exact: true }).click();
    await initialPlayPromise;

    const seekSavePromise = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.request().method() === "PUT" && (r.request().postData() ?? "").includes('"seek"'),
      { timeout: 10_000 },
    );
    const seekBar = page.getByRole("slider", { name: "Barre de progression" });
    const seekBox = (await seekBar.boundingBox())!;
    await seekBar.click({ position: { x: Math.round(seekBox.width * 0.6), y: Math.round(seekBox.height / 2) } });
    await seekSavePromise;

    await expect(page.getByText("Quiz de compréhension", { exact: false })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Observer les besoins", exact: true }).click();
    await page.getByRole("button", { name: "Terminer le quiz", exact: true }).click();

    await expect(page.getByText("Quiz terminé — terminez le visionnage pour valider la leçon")).toBeVisible();
    await expect(page.getByText("Bravo, leçon et quiz validés !")).toHaveCount(0);
    await expect(page.getByText("Leçon terminée", { exact: true })).toHaveCount(0);

    const { rows: [afterSeekQuiz] } = await db.query(
      `select watched_seconds, resume_seconds, completed from lesson_progress where enrollment_id=$1 and lesson_id=$2`,
      [enrollmentId, videoLessonId],
    );
    expect(afterSeekQuiz.resume_seconds).toBe(5);
    expect(afterSeekQuiz.watched_seconds).toBeLessThan(5);
    expect(afterSeekQuiz.completed).toBe(false);

    const { rows: prePts } = await db.query(`select count(*)::int as cnt from points_ledger where user_id=$1`, [learnerId]);
    expect(prePts[0].cnt).toBe(0);

    // 3. Replay from 0:00, pause at ~1.5s, reload page to verify resumeSeconds restores position, then finish
    await page.getByRole("button", { name: "Revoir la vidéo", exact: true }).click();
    await expect.poll(() => videoEl.evaluate((el) => (el as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(1.2);

    const pauseReq = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.request().method() === "PUT" && (r.request().postData() ?? "").includes('"pause"'),
    );
    await videoEl.evaluate((el) => (el as HTMLVideoElement).pause());
    await pauseReq;

    const { rows: [pausedRow] } = await db.query(
      `select resume_seconds, watched_seconds, playback_active, completed from lesson_progress where enrollment_id=$1 and lesson_id=$2`,
      [enrollmentId, videoLessonId],
    );
    expect(pausedRow.playback_active).toBe(false);
    expect(pausedRow.resume_seconds).toBeGreaterThanOrEqual(1);
    expect(pausedRow.resume_seconds).toBeLessThan(5);
    expect(pausedRow.watched_seconds).toBeGreaterThanOrEqual(1);

    // Reload page: player must restore to resume_seconds while keeping watched progress intact
    await page.reload();
    const reloadedVideo = page.locator("video");
    await expect.poll(() => reloadedVideo.evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);
    await expect.poll(() => reloadedVideo.evaluate((el) => (el as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(
      Math.max(1, pausedRow.resume_seconds - 0.5),
    );

    // Play remainder to natural end -> server confirms lesson completion + LESSON_COMPLETE points!
    await page.getByRole("button", { name: "Lire la vidéo", exact: true }).click();

    await expect.poll(async () => (await db.query(
      `select completed from lesson_progress where enrollment_id=$1 and lesson_id=$2`,
      [enrollmentId, videoLessonId],
    )).rows[0]?.completed, { timeout: 15_000 }).toBe(true);

    const { rows: lessonPts } = await db.query(
      `select reason from points_ledger where user_id=$1`,
      [learnerId],
    );
    expect(lessonPts.map((r) => r.reason)).toEqual(["LESSON_COMPLETE"]);

    // 4. Complete text lesson 2 manually via UI -> triggers server-confirmed course completion + certificate
    await page.goto(`/fr/apprendre/${slug}?lesson=${textLessonId}`);
    const completeBtn = page.getByRole("button", { name: "Marquer comme terminée", exact: true });
    await completeBtn.click();

    await expect(page.getByText("Leçon validée", { exact: true })).toBeVisible({ timeout: 15_000 });

    const { rows: [certRow] } = await db.query(`select code from certificates where user_id=$1 and course_id=$2`, [learnerId, courseId]);
    expect(certRow?.code).toMatch(/^ANEI-/);
    const { rows: finalPts } = await db.query(
      `select reason, count(*)::int as cnt from points_ledger where user_id=$1 group by reason order by reason`,
      [learnerId],
    );
    expect(finalPts).toEqual([
      { reason: "COURSE_COMPLETE", cnt: 1 },
      { reason: "LESSON_COMPLETE", cnt: 2 },
    ]);

    await page.goto("/fr/dashboard/certificats");
    await expect(page.getByText(certRow.code, { exact: false })).toBeVisible({ timeout: 15_000 });
  } finally {
    await db.query(`delete from points_ledger where user_id = any($1)`, [createdUsers]);
    await db.query(`delete from certificates where user_id = any($1)`, [createdUsers]);
    for (const courseId of createdCourses) {
      await db.query(`delete from courses where id = $1`, [courseId]);
    }
    if (createdUsers.length > 0) {
      await db.query(`delete from "user" where id = any($1)`, [createdUsers]);
    }
    await db.end();
  }
});

test("Chromium retains unacknowledged pause events across temporary 503 failure and lost commit response, credits each interval once, and completes only on server confirmation", async ({ page, baseURL }) => {
  test.skip(!baseURL || !database || !localHost(new URL(baseURL).hostname) || !localHost(new URL(database).hostname), "Isolated local app and PostgreSQL required");
  test.setTimeout(120_000);

  const origin = new URL(baseURL!).origin;
  const db = new Client({ connectionString: database });
  await db.connect();

  const createdUsers: string[] = [];
  const createdCourses: string[] = [];

  try {
    const learnerId = await createAndSignInLearner(page, db, createdUsers);
    const courseId = randomUUID();
    createdCourses.push(courseId);
    const slug = `telemetry-retry-${randomUUID().slice(0, 8)}`;

    const lesson1Id = randomUUID();
    const lesson2Id = randomUUID();
    const enrollmentId = randomUUID();

    await db.query(
      `insert into courses (id,slug,title_fr,title_ar,summary_fr,summary_ar,description_fr,description_ar,category,level,mode,trainer_name,duration_minutes,objectives,published,price_millimes,created_at,updated_at)
       values ($1,$2,'Reprise Résiliente','استئناف مرن','Résumé','ملخص','Description','وصف','inclusion','beginner','online','Formateur',10,'{"fr":[],"ar":[]}'::jsonb,true,0,now(),now())`,
      [courseId, slug],
    );
    await db.query(
      `insert into lessons (id,course_id,position,title_fr,title_ar,duration_seconds,video_url,media_provider,preview,created_at)
       values
         ($1,$3,1,'Leçon 1 pause 503','درس 1',5,'/demo/inclusion-intro.mp4','internal',false,now()),
         ($2,$3,2,'Leçon 2 réponse perdue','درس 2',5,'/demo/inclusion-intro.mp4','internal',false,now())`,
      [lesson1Id, lesson2Id, courseId],
    );
    await db.query(
      `insert into enrollments (id,user_id,course_id,status,progress_percent,enrolled_at)
       values ($1,$2,$3,'active',0,now())`,
      [enrollmentId, learnerId, courseId],
    );

    // Part A: Pause -> temporary 503 failure -> Resume -> Natural end
    await page.goto(`/fr/apprendre/${slug}?lesson=${lesson1Id}`);
    const video1 = page.locator("video");
    await expect.poll(() => video1.evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);

    let failPause = true;
    await page.route("**/api/progress", async (route) => {
      const body = route.request().postDataJSON() as { event?: string } | null;
      if (failPause && body?.event === "pause") {
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "TEMPORARY_UNAVAILABLE" }) });
        return;
      }
      await route.continue();
    });

    const playOk = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.request().method() === "PUT" && (r.request().postData() ?? "").includes('"play"'),
      { timeout: 10_000 },
    );
    await page.getByRole("button", { name: "Lire la vidéo", exact: true }).click();
    await playOk;
    await expect.poll(() => video1.evaluate((el) => (el as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(2.0);

    const failedPauseRes = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.request().method() === "PUT" && r.status() === 503,
      { timeout: 10_000 },
    );
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await failedPauseRes;

    // UI warns about save error and has NOT shown false completion
    await expect(page.getByText("La progression n’a pas pu être enregistrée.")).toBeVisible();
    await expect(page.getByText("Leçon terminée", { exact: true })).toHaveCount(0);

    // Allow recovery on resume -> unacknowledged pause + play + natural end all commit cleanly
    failPause = false;
    await page.unroute("**/api/progress");

    await page.getByRole("button", { name: "Lire la vidéo", exact: true }).click();
    await expect(page.getByText("Leçon terminée", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("La progression n’a pas pu être enregistrée.")).toHaveCount(0);

    const { rows: [l1Row] } = await db.query(
      `select watched_budget_ms, watched_seconds, completed from lesson_progress where enrollment_id=$1 and lesson_id=$2`,
      [enrollmentId, lesson1Id],
    );
    expect(l1Row.completed).toBe(true);
    expect(l1Row.watched_budget_ms).toBeGreaterThanOrEqual(4500);
    expect(l1Row.watched_seconds).toBeGreaterThanOrEqual(4);

    // Part B: Lost HTTP response AFTER DB commit + exact captured browser payload replay (with playbackDeltaSeconds)
    await page.goto(`/fr/apprendre/${slug}?lesson=${lesson2Id}`);
    const video2 = page.locator("video");
    await expect.poll(() => video2.evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);

    let capturedPausePayload: { eventId?: string; lessonId: string; positionSeconds: number; playbackDeltaSeconds: number; event: string } | null = null;
    await page.route("**/api/progress", async (route) => {
      const payload = route.request().postDataJSON() as {
        eventId?: string;
        lessonId: string;
        positionSeconds: number;
        playbackDeltaSeconds: number;
        event: string;
      } | null;
      if (payload?.event === "pause" && !capturedPausePayload) {
        capturedPausePayload = payload;
        // Let the real Next.js + PostgreSQL server commit the interval, then drop the HTTP response!
        await route.fetch();
        await route.abort("failed");
        return;
      }
      await route.continue();
    });

    const l2PlayOk = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.request().method() === "PUT" && (r.request().postData() ?? "").includes('"play"'),
      { timeout: 10_000 },
    );
    await page.getByRole("button", { name: "Lire la vidéo", exact: true }).click();
    await l2PlayOk;
    await expect.poll(() => video2.evaluate((el) => (el as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(2.0);

    const abortedPause = page.waitForEvent(
      "requestfailed",
      {
        predicate: (req) => req.url().endsWith("/api/progress") && (req.postData() ?? "").includes('"pause"'),
        timeout: 10_000,
      },
    );
    const retryOk = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/progress") &&
        r.request().method() === "PUT" &&
        r.status() === 200 &&
        (r.request().postData() ?? "").includes('"pause"'),
      { timeout: 10_000 },
    );
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await abortedPause;

    expect(capturedPausePayload).not.toBeNull();
    expect(capturedPausePayload!.playbackDeltaSeconds).toBeGreaterThanOrEqual(1.5);
    expect(typeof capturedPausePayload!.eventId).toBe("string");

    // Automatic browser retry delivers the retained exact payload;
    // budget MUST NOT grow on retry (idempotentReplay: true).
    const retryBody = await (await retryOk).json() as { idempotentReplay?: boolean; acceptedBudgetMs: number };
    await page.unroute("**/api/progress");

    const { rows: [committedBeforeRetry] } = await db.query(
      `select watched_budget_ms from lesson_progress where enrollment_id=$1 and lesson_id=$2`,
      [enrollmentId, lesson2Id],
    );
    expect(committedBeforeRetry.watched_budget_ms).toBeGreaterThanOrEqual(1500);
    expect(retryBody.idempotentReplay).toBe(true);
    expect(retryBody.acceptedBudgetMs).toBe(committedBeforeRetry.watched_budget_ms);

    // Explicitly replay the exact captured browser payload with playbackDeltaSeconds one more time
    const manualReplay = await page.request.put("/api/progress", {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: capturedPausePayload,
    });
    expect(manualReplay.status()).toBe(200);
    const manualBody = await manualReplay.json() as { idempotentReplay?: boolean; acceptedBudgetMs: number };
    expect(manualBody.idempotentReplay).toBe(true);
    expect(manualBody.acceptedBudgetMs).toBe(committedBeforeRetry.watched_budget_ms);

    // Now resume & finish video 2 naturally -> server confirms lesson + course completion + certificate
    await page.getByRole("button", { name: "Lire la vidéo", exact: true }).click();
    await expect(page.getByText("Félicitations, formation terminée !")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Leçon terminée", { exact: true })).toBeVisible();

    const { rows: [cert] } = await db.query(`select code from certificates where user_id=$1 and course_id=$2`, [learnerId, courseId]);
    expect(cert?.code).toMatch(/^ANEI-/);
    const { rows: pts } = await db.query(
      `select reason, count(*)::int as cnt from points_ledger where user_id=$1 group by reason order by reason`,
      [learnerId],
    );
    expect(pts).toEqual([
      { reason: "COURSE_COMPLETE", cnt: 1 },
      { reason: "LESSON_COMPLETE", cnt: 2 },
    ]);
  } finally {
    await db.query(`delete from lesson_progress_events where enrollment_id in (select id from enrollments where user_id = any($1))`, [createdUsers]);
    await db.query(`delete from points_ledger where user_id = any($1)`, [createdUsers]);
    await db.query(`delete from certificates where user_id = any($1)`, [createdUsers]);
    for (const courseId of createdCourses) {
      await db.query(`delete from courses where id = $1`, [courseId]);
    }
    if (createdUsers.length > 0) {
      await db.query(`delete from "user" where id = any($1)`, [createdUsers]);
    }
    await db.end();
  }
});

test("Chromium queues >50 events during an outage, drains FIFO batches <=50 on recovery, credits intervals once, and confirms completion from server", async ({ page, baseURL }) => {
  test.skip(!baseURL || !database || !localHost(new URL(baseURL).hostname) || !localHost(new URL(database).hostname), "Isolated local app and PostgreSQL required");
  test.setTimeout(120_000);

  const db = new Client({ connectionString: database });
  await db.connect();

  const createdUsers: string[] = [];
  const createdCourses: string[] = [];

  try {
    const learnerId = await createAndSignInLearner(page, db, createdUsers);
    const courseId = randomUUID();
    createdCourses.push(courseId);
    const slug = `telemetry-fifo50-${randomUUID().slice(0, 8)}`;
    const lessonId = randomUUID();
    const enrollmentId = randomUUID();

    await db.query(
      `insert into courses (id,slug,title_fr,title_ar,summary_fr,summary_ar,description_fr,description_ar,category,level,mode,trainer_name,duration_minutes,objectives,published,price_millimes,created_at,updated_at)
       values ($1,$2,'Drain FIFO 50+','استئناف الدفعات','Résumé','ملخص','Description','وصف','inclusion','beginner','online','Formateur',10,'{"fr":[],"ar":[]}'::jsonb,true,0,now(),now())`,
      [courseId, slug],
    );
    await db.query(
      `insert into lessons (id,course_id,position,title_fr,title_ar,duration_seconds,video_url,media_provider,preview,created_at)
       values ($1,$2,1,'Leçon Drain FIFO 50+','درس',5,'/demo/inclusion-intro.mp4','internal',false,now())`,
      [lessonId, courseId],
    );
    await db.query(
      `insert into enrollments (id,user_id,course_id,status,progress_percent,enrolled_at)
       values ($1,$2,$3,'active',0,now())`,
      [enrollmentId, learnerId, courseId],
    );

    await page.goto(`/fr/apprendre/${slug}?lesson=${lessonId}`);
    const video = page.locator("video");
    await expect.poll(() => video.evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);

    type CapturedBatch = {
      status: number;
      events: Array<{ eventId?: string; event?: string; playbackDeltaSeconds?: number }>;
    };

    let outage = false;
    let captureDrain = false;
    let failSecondBatchOnce = false;
    let inFlightProgress = 0;
    const drainBatches: CapturedBatch[] = [];

    await page.route("**/api/progress", async (route) => {
      inFlightProgress += 1;
      try {
        const raw = route.request().postDataJSON() as {
          eventId?: string;
          event?: string;
          playbackDeltaSeconds?: number;
          events?: Array<{ eventId?: string; event?: string; playbackDeltaSeconds?: number }>;
        } | null;
        const normalizedEvents = raw?.events ?? (raw?.event ? [{ eventId: raw.eventId, event: raw.event, playbackDeltaSeconds: raw.playbackDeltaSeconds }] : []);

        if (outage) {
          await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "OUTAGE" }) });
          return;
        }

        if (captureDrain && failSecondBatchOnce && drainBatches.length === 1) {
          failSecondBatchOnce = false;
          drainBatches.push({ status: 503, events: normalizedEvents });
          await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "PARTIAL_BATCH_FAIL" }) });
          return;
        }

        const response = await route.fetch();
        if (captureDrain) {
          drainBatches.push({ status: response.status(), events: normalizedEvents });
        }
        await route.fulfill({ response });
      } finally {
        inFlightProgress -= 1;
      }
    });

    const playOk = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.status() === 200 && (r.request().postData() ?? "").includes('"play"'),
      { timeout: 10_000 },
    );
    await page.getByRole("button", { name: "Lire la vidéo", exact: true }).click();
    await playOk;
    await expect.poll(() => video.evaluate((el) => (el as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(2.1);

    // Outage starts: pause + 52 seeks queue 53 unacknowledged events while /api/progress returns 503.
    outage = true;
    const pauseFailed = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.status() === 503 && (r.request().postData() ?? "").includes('"pause"'),
      { timeout: 10_000 },
    );
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await pauseFailed;

    await video.evaluate(async (el) => {
      const v = el as HTMLVideoElement;
      for (let i = 0; i < 52; i += 1) {
        await new Promise<void>((resolve) => {
          v.addEventListener("seeked", () => resolve(), { once: true });
          v.currentTime = i % 2 === 0 ? 0.5 : 1.5;
        });
      }
    });
    await expect.poll(() => inFlightProgress).toBe(0);

    // Restore connection and capture FIFO drain batches; 2nd batch fails once to prove only batch 1 is removed.
    captureDrain = true;
    failSecondBatchOnce = true;
    outage = false;

    const endedOk = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.status() === 200 && (r.request().postData() ?? "").includes('"ended"'),
      { timeout: 20_000 },
    );
    await page.getByRole("button", { name: "Lire la vidéo", exact: true }).click();

    await expect.poll(() => drainBatches.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
    // Batch 1 is 50 FIFO events starting with the queued pause (credit >= 1.5s).
    expect(drainBatches[0]!.status).toBe(200);
    expect(drainBatches[0]!.events.length).toBe(50);
    expect(drainBatches[0]!.events[0]!.event).toBe("pause");
    expect(drainBatches[0]!.events[0]!.playbackDeltaSeconds).toBeGreaterThanOrEqual(1.5);

    // Batch 2 holds the 3 queued events left after batch 1 (pause + 52 seeks = 53). The play event from the
    // resume click joins it only when it is queued before the background retry timer drains, so it may come later.
    // Batch 2 fails once with 503, then retries automatically with identical eventIds.
    expect(drainBatches[1]!.status).toBe(503);
    expect(drainBatches[1]!.events.length).toBeLessThanOrEqual(50);
    expect(drainBatches[1]!.events.length).toBeGreaterThanOrEqual(3);
    expect(drainBatches[2]!.status).toBe(200);
    expect(drainBatches[2]!.events.map((e) => e.eventId)).toEqual(drainBatches[1]!.events.map((e) => e.eventId));

    const batch1Ids = new Set(drainBatches[0]!.events.map((e) => e.eventId));
    for (const evt of drainBatches[1]!.events) {
      expect(batch1Ids.has(evt.eventId)).toBe(false);
    }

    // Completion UI must not be visible before server confirms ended=true.
    await expect(page.getByText("Leçon terminée", { exact: true })).toHaveCount(0);
    const endedRes = await endedOk;
    const endedJson = await endedRes.json() as { lessonCompleted: boolean; courseCompleted: boolean; acceptedBudgetMs: number };
    expect(endedJson.lessonCompleted).toBe(true);
    expect(endedJson.courseCompleted).toBe(true);
    expect(endedJson.acceptedBudgetMs).toBeGreaterThanOrEqual(4000);

    await expect(page.getByText("Félicitations, formation terminée !")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Leçon terminée", { exact: true })).toBeVisible();

    const uniqueQueuedIds = new Set(drainBatches.flatMap((b) => b.events.map((e) => e.eventId).filter(Boolean)));
    const { rows: [evtRow] } = await db.query<{ cnt: number }>(
      `select count(*)::int as cnt from lesson_progress_events where enrollment_id=$1 and lesson_id=$2`,
      [enrollmentId, lessonId],
    );
    // Initial play (before captureDrain) + unique drained/ended events.
    expect(evtRow!.cnt).toBe(1 + uniqueQueuedIds.size);

    const { rows: [cert] } = await db.query(`select code from certificates where user_id=$1 and course_id=$2`, [learnerId, courseId]);
    expect(cert?.code).toMatch(/^ANEI-/);
    const { rows: pts } = await db.query(
      `select reason, count(*)::int as cnt from points_ledger where user_id=$1 group by reason order by reason`,
      [learnerId],
    );
    expect(pts).toEqual([
      { reason: "COURSE_COMPLETE", cnt: 1 },
      { reason: "LESSON_COMPLETE", cnt: 1 },
    ]);
  } finally {
    await db.query(`delete from lesson_progress_events where enrollment_id in (select id from enrollments where user_id = any($1))`, [createdUsers]);
    await db.query(`delete from points_ledger where user_id = any($1)`, [createdUsers]);
    await db.query(`delete from certificates where user_id = any($1)`, [createdUsers]);
    for (const courseId of createdCourses) {
      await db.query(`delete from courses where id = $1`, [courseId]);
    }
    if (createdUsers.length > 0) {
      await db.query(`delete from "user" where id = any($1)`, [createdUsers]);
    }
    await db.end();
  }
});

test("Chromium stops background retries on non-retryable 4xx, shows accessible recovery actions, and recovers cleanly", async ({ page, baseURL }) => {
  test.skip(!baseURL || !database || !localHost(new URL(baseURL).hostname) || !localHost(new URL(database).hostname), "Isolated local app and PostgreSQL required");
  test.setTimeout(120_000);

  const db = new Client({ connectionString: database });
  await db.connect();

  const createdUsers: string[] = [];
  const createdCourses: string[] = [];

  try {
    const learnerId = await createAndSignInLearner(page, db, createdUsers);
    const courseId = randomUUID();
    createdCourses.push(courseId);
    const slug = `telemetry-4xx-${randomUUID().slice(0, 8)}`;
    const lesson1Id = randomUUID();
    const lesson2Id = randomUUID();
    const enrollmentId = randomUUID();

    await db.query(
      `insert into courses (id,slug,title_fr,title_ar,summary_fr,summary_ar,description_fr,description_ar,category,level,mode,trainer_name,duration_minutes,objectives,published,price_millimes,created_at,updated_at)
       values ($1,$2,'Récupération 4xx','معالجة الأخطاء','Résumé','ملخص','Description','وصف','inclusion','beginner','online','Formateur',10,'{"fr":[],"ar":[]}'::jsonb,true,0,now(),now())`,
      [courseId, slug],
    );
    await db.query(
      `insert into lessons (id,course_id,position,title_fr,title_ar,duration_seconds,video_url,media_provider,preview,created_at)
       values
         ($1,$3,1,'Leçon 1 retry manuel 400','درس 1',5,'/demo/inclusion-intro.mp4','internal',false,now()),
         ($2,$3,2,'Leçon 2 ignorer lot bloqué','درس 2',5,'/demo/inclusion-intro.mp4','internal',false,now())`,
      [lesson1Id, lesson2Id, courseId],
    );
    await db.query(
      `insert into enrollments (id,user_id,course_id,status,progress_percent,enrolled_at)
       values ($1,$2,$3,'active',0,now())`,
      [enrollmentId, learnerId, courseId],
    );

    // Lesson 1: 400 halts automatic retries; visible recovery alert lets learner manually retry cleanly.
    await page.clock.install();
    await page.clock.resume();
    await page.goto(`/fr/apprendre/${slug}?lesson=${lesson1Id}`);
    const video1 = page.locator("video");
    await expect.poll(() => video1.evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);

    let reject400 = true;
    let rejectedRequests = 0;
    let captured400EventId: string | undefined;

    await page.route("**/api/progress", async (route) => {
      const body = route.request().postDataJSON() as { event?: string; eventId?: string; playbackDeltaSeconds?: number } | null;
      if (reject400 && body?.event === "pause") {
        rejectedRequests += 1;
        captured400EventId = body.eventId;
        await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "INVALID_INPUT" }) });
        return;
      }
      await route.continue();
    });

    const play1Ok = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.status() === 200 && (r.request().postData() ?? "").includes('"play"'),
      { timeout: 10_000 },
    );
    await page.getByRole("button", { name: "Lire la vidéo", exact: true }).click();
    await play1Ok;
    await expect.poll(() => video1.evaluate((el) => (el as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(2.0);

    const rejectedPauseRes = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.status() === 400,
      { timeout: 10_000 },
    );
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await rejectedPauseRes;

    const alertBanner = page.getByTestId("progress-non-retryable-alert");
    await expect(alertBanner).toBeVisible();
    await expect(alertBanner).toContainText("Le serveur a refusé cet envoi de progression.");

    // Prove automatic retries remain stopped (>1.8s > 1.5s retry delay).
    await page.clock.fastForward(2000);
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    expect(rejectedRequests).toBe(1);

    reject400 = false;
    const manualRetryOk = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.status() === 200 && (r.request().postData() ?? "").includes(captured400EventId ?? "__none__"),
      { timeout: 10_000 },
    );
    await page.getByRole("button", { name: "Réessayer la sauvegarde", exact: true }).click();
    await manualRetryOk;
    await expect(alertBanner).toHaveCount(0);

    const l1EndedOk = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.status() === 200 && (r.request().postData() ?? "").includes('"ended"'),
      { timeout: 15_000 },
    );
    await page.getByRole("button", { name: "Lire la vidéo", exact: true }).click();
    await l1EndedOk;
    await expect(page.getByText("Leçon terminée", { exact: true })).toBeVisible();

    // Lesson 2: Dismiss blocked batch clears alert and resumes progress tracking cleanly.
    await page.unroute("**/api/progress");
    await page.goto(`/fr/apprendre/${slug}?lesson=${lesson2Id}`);
    const video2 = page.locator("video");
    await expect.poll(() => video2.evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);

    let rejectPause2 = true;
    let pause2RejectedCount = 0;
    await page.route("**/api/progress", async (route) => {
      const body = route.request().postDataJSON() as { event?: string } | null;
      if (rejectPause2 && body?.event === "pause") {
        pause2RejectedCount += 1;
        await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "INVALID_INPUT" }) });
        return;
      }
      await route.continue();
    });

    const play2Ok = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.status() === 200 && (r.request().postData() ?? "").includes('"play"'),
      { timeout: 10_000 },
    );
    await page.getByRole("button", { name: "Lire la vidéo", exact: true }).click();
    await play2Ok;
    await expect.poll(() => video2.evaluate((el) => (el as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(1.1);

    const pause2Res = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.status() === 400,
      { timeout: 10_000 },
    );
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await pause2Res;
    expect(pause2RejectedCount).toBe(1);

    const alert2 = page.getByTestId("progress-non-retryable-alert");
    await expect(alert2).toBeVisible();

    rejectPause2 = false;
    await page.getByRole("button", { name: "Ignorer et continuer", exact: true }).click();
    await expect(alert2).toHaveCount(0);

    // Seek back to 0 so natural end accumulates full remaining >=4s watch and completes course.
    await video2.evaluate((el) => {
      (el as HTMLVideoElement).currentTime = 0;
    });
    await page.getByRole("button", { name: "Lire la vidéo", exact: true }).click();
    await expect(page.getByText("Félicitations, formation terminée !")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Leçon terminée", { exact: true })).toBeVisible();

    const { rows: pts } = await db.query(
      `select reason, count(*)::int as cnt from points_ledger where user_id=$1 group by reason order by reason`,
      [learnerId],
    );
    expect(pts).toEqual([
      { reason: "COURSE_COMPLETE", cnt: 1 },
      { reason: "LESSON_COMPLETE", cnt: 2 },
    ]);
  } finally {
    await db.query(`delete from lesson_progress_events where enrollment_id in (select id from enrollments where user_id = any($1))`, [createdUsers]);
    await db.query(`delete from points_ledger where user_id = any($1)`, [createdUsers]);
    await db.query(`delete from certificates where user_id = any($1)`, [createdUsers]);
    for (const courseId of createdCourses) {
      await db.query(`delete from courses where id = $1`, [courseId]);
    }
    if (createdUsers.length > 0) {
      await db.query(`delete from "user" where id = any($1)`, [createdUsers]);
    }
    await db.end();
  }
});

test("PUT /api/progress preserves 400/403, returns retryable 503 without leakage on DB storage faults, and Chromium auto-retries with preserved eventIds", async ({ page, baseURL }) => {
  test.skip(!baseURL || !database || !localHost(new URL(baseURL).hostname) || !localHost(new URL(database).hostname), "Isolated local app and PostgreSQL required");
  test.setTimeout(120_000);

  const origin = new URL(baseURL!).origin;
  const db = new Client({ connectionString: database });
  await db.connect();

  const createdUsers: string[] = [];
  const createdCourses: string[] = [];
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const trigFn = `fail_e2e_prog_${suffix}`;
  const trigName = `trg_fail_e2e_prog_${suffix}`;

  try {
    const learnerId = await createAndSignInLearner(page, db, createdUsers);
    const courseId = randomUUID();
    const unauthorizedCourseId = randomUUID();
    createdCourses.push(courseId, unauthorizedCourseId);
    const slug = `telemetry-route503-${suffix}`;
    const lessonId = randomUUID();
    const unauthorizedLessonId = randomUUID();
    const enrollmentId = randomUUID();

    await db.query(
      `insert into courses (id,slug,title_fr,title_ar,summary_fr,summary_ar,description_fr,description_ar,category,level,mode,trainer_name,duration_minutes,objectives,published,price_millimes,created_at,updated_at)
       values
         ($1,$2,'Panne Stockage 503','عطل تخزين','Résumé','ملخص','Description','وصف','inclusion','beginner','online','Formateur',10,'{"fr":[],"ar":[]}'::jsonb,true,0,now(),now()),
         ($3,$4,'Cours Non Inscrit','غير مسجل','Résumé','ملخص','Description','وصف','inclusion','beginner','online','Formateur',10,'{"fr":[],"ar":[]}'::jsonb,true,0,now(),now())`,
      [courseId, slug, unauthorizedCourseId, `unauth-${suffix}`],
    );
    await db.query(
      `insert into lessons (id,course_id,position,title_fr,title_ar,duration_seconds,video_url,media_provider,preview,created_at)
       values
         ($1,$2,1,'Leçon 5s route 503','درس',5,'/demo/inclusion-intro.mp4','internal',false,now()),
         ($3,$4,1,'Leçon non autorisée','غير مصرح',5,'/demo/inclusion-intro.mp4','internal',false,now())`,
      [lessonId, courseId, unauthorizedLessonId, unauthorizedCourseId],
    );
    await db.query(
      `insert into enrollments (id,user_id,course_id,status,progress_percent,enrolled_at)
       values ($1,$2,$3,'active',0,now())`,
      [enrollmentId, learnerId, courseId],
    );

    // 1. Preserve 400 invalid input and 403 unauthorized lesson access over real HTTP.
    const invalidRes = await page.request.put("/api/progress", {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: { lessonId: "not-a-uuid", positionSeconds: 1 },
    });
    expect(invalidRes.status()).toBe(400);
    expect(await invalidRes.json()).toEqual({ error: "INVALID_INPUT" });

    const forbiddenRes = await page.request.put("/api/progress", {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: { lessonId: unauthorizedLessonId, positionSeconds: 1, playbackDeltaSeconds: 0, event: "play" },
    });
    expect(forbiddenRes.status()).toBe(403);
    expect(await forbiddenRes.json()).toEqual({ error: "FORBIDDEN" });

    // 2. Open enrolled course in Chromium and watch play -> real DB storage trigger fault -> 503 -> automatic retry.
    await page.goto(`/fr/apprendre/${slug}?lesson=${lessonId}`);
    const video = page.locator("video");
    await expect.poll(() => video.evaluate((el) => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);

    const playOk = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.status() === 200 && (r.request().postData() ?? "").includes('"play"'),
      { timeout: 10_000 },
    );
    await page.getByRole("button", { name: "Lire la vidéo", exact: true }).click();
    await playOk;
    await expect.poll(() => video.evaluate((el) => (el as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(2.1);

    // Inject real PostgreSQL write fault scoped ONLY to this test lessonId.
    expect(lessonId).toMatch(/^[0-9a-f-]{36}$/);
    await db.query(`
      create or replace function ${trigFn}() returns trigger as $$
      begin
        raise exception 'simulated_pg_storage_fault_secret_detail' using errcode = 'P0001';
      end;
      $$ language plpgsql;
    `);
    await db.query(`
      create trigger ${trigName}
      before insert or update on lesson_progress
      for each row
      when (new.lesson_id = '${lessonId}')
      execute function ${trigFn}();
    `);

    const pause503Promise = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.status() === 503 && (r.request().postData() ?? "").includes('"pause"'),
      { timeout: 10_000 },
    );
    const pauseRetry200Promise = page.waitForResponse(
      (r) => r.url().endsWith("/api/progress") && r.status() === 200 && (r.request().postData() ?? "").includes('"pause"'),
      { timeout: 15_000 },
    );

    await page.getByRole("button", { name: "Pause", exact: true }).click();
    const pause503 = await pause503Promise;
    const raw503Text = await pause503.text();
    expect(JSON.parse(raw503Text)).toEqual({ error: "PROGRESS_STORAGE_UNAVAILABLE" });
    expect(raw503Text).not.toMatch(/simulated_pg_storage_fault|secret_detail|lesson_progress|P0001|select |update /i);

    const failedPausePayload = pause503.request().postDataJSON() as { eventId?: string; playbackDeltaSeconds?: number };
    expect(typeof failedPausePayload.eventId).toBe("string");
    expect(failedPausePayload.playbackDeltaSeconds).toBeGreaterThanOrEqual(1.5);

    // Non-retryable 4xx alert must NOT appear for temporary 503 storage failure.
    await expect(page.getByTestId("progress-non-retryable-alert")).toHaveCount(0);

    // Drop PostgreSQL fault so the browser's automatic background retry succeeds cleanly.
    await db.query(`drop trigger if exists ${trigName} on lesson_progress`);
    await db.query(`drop function if exists ${trigFn}()`);

    const pauseRetry200 = await pauseRetry200Promise;
    const retriedPausePayload = pauseRetry200.request().postDataJSON() as { eventId?: string; playbackDeltaSeconds?: number };
    expect(retriedPausePayload.eventId).toBe(failedPausePayload.eventId);
    expect(retriedPausePayload.playbackDeltaSeconds).toBe(failedPausePayload.playbackDeltaSeconds);

    // Resume and finish naturally -> completion confirmed server-side with each event credited once.
    await page.getByRole("button", { name: "Lire la vidéo", exact: true }).click();
    await expect(page.getByText("Félicitations, formation terminée !")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Leçon terminée", { exact: true })).toBeVisible();

    const { rows: [evtCount] } = await db.query<{ cnt: number }>(
      `select count(*)::int as cnt from lesson_progress_events where enrollment_id=$1 and lesson_id=$2`,
      [enrollmentId, lessonId],
    );
    expect(evtCount!.cnt).toBe(4);

    const { rows: [cert] } = await db.query(`select code from certificates where user_id=$1 and course_id=$2`, [learnerId, courseId]);
    expect(cert?.code).toMatch(/^ANEI-/);
    const { rows: pts } = await db.query(
      `select reason, count(*)::int as cnt from points_ledger where user_id=$1 group by reason order by reason`,
      [learnerId],
    );
    expect(pts).toEqual([
      { reason: "COURSE_COMPLETE", cnt: 1 },
      { reason: "LESSON_COMPLETE", cnt: 1 },
    ]);
  } finally {
    await db.query(`drop trigger if exists ${trigName} on lesson_progress`).catch(() => {});
    await db.query(`drop function if exists ${trigFn}() cascade`).catch(() => {});
    await db.query(`delete from lesson_progress_events where enrollment_id in (select id from enrollments where user_id = any($1))`, [createdUsers]);
    await db.query(`delete from points_ledger where user_id = any($1)`, [createdUsers]);
    await db.query(`delete from certificates where user_id = any($1)`, [createdUsers]);
    for (const courseId of createdCourses) {
      await db.query(`delete from courses where id = $1`, [courseId]);
    }
    if (createdUsers.length > 0) {
      await db.query(`delete from "user" where id = any($1)`, [createdUsers]);
    }
    await db.end();
  }
});


