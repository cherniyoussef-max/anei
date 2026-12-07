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
    expect(lastBurst.lessonCompleted).toBe(false);
    expect(lastBurst.watchedSeconds).toBeLessThanOrEqual(5);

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
