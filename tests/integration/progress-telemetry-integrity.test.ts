import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Client } from "pg";

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

async function withClient<T>(fn: (client: Client) => Promise<T>) {
  if (!url) throw new Error("TEST_DATABASE_URL or DATABASE_URL is required");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

test("progress telemetry: frequency-invariant cumulative budget, short videos, pauses, seeking, untimed policy, and manual text completion", { skip: !url }, async () => {
  await withClient(async (client) => {
    const { updateLessonProgress, UNTIMED_VIDEO_MIN_WATCH_SECONDS } = await import("@/server/services/progress");

    const suffix = crypto.randomUUID().slice(0, 8);
    const userId = crypto.randomUUID();
    const courseId = crypto.randomUUID();
    const shortVideo5sId = crypto.randomUUID();
    const shortVideo2xId = crypto.randomUUID();
    const longVideo240sId = crypto.randomUUID();
    const untimedVideoId = crypto.randomUUID();
    const assetBackedVideoId = crypto.randomUUID();
    const textLessonId = crypto.randomUUID();
    const enrollmentId = crypto.randomUUID();

    await client.query(
      `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
       values ($1, 'Progress QA', $2, true, 'USER', 'learner', 'fr', now(), now())`,
      [userId, `progress-qa-${suffix}@example.test`],
    );
    await client.query(
      `insert into courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, objectives, published, price_millimes, created_at, updated_at)
       values ($1, $2, 'Cours Progress QA', 'دورة', 'Resume', 'ملخص', 'Desc FR', 'Desc AR', 'inclusion', 'beginner', 'online', 'Formateur', 30, '{"fr":[],"ar":[]}'::jsonb, true, 0, now(), now())`,
      [courseId, `progress-qa-${suffix}`],
    );
    await client.query(
      `insert into lessons (id, course_id, position, title_fr, title_ar, duration_seconds, video_url, media_provider, preview, created_at)
       values
         ($1, $7, 1, 'Courte 5s (1x)', 'قصير 5', 5, '/demo/inclusion-intro.mp4', 'internal', false, now()),
         ($2, $7, 2, 'Courte 5s (2x)', 'قصير 2x', 5, '/demo/inclusion-intro.mp4', 'internal', false, now()),
         ($3, $7, 3, 'Longue 240s', 'طويل 240', 240, '/demo/inclusion-intro.mp4', 'internal', false, now()),
         ($4, $7, 4, 'Vidéo sans durée', 'بدون مدة', 0, '/demo/inclusion-intro.mp4', 'internal', false, now()),
         ($5, $7, 5, 'Vidéo durée asset', 'مدة أصل', 0, null, 'cloudflare_stream', false, now()),
         ($6, $7, 6, 'Leçon texte', 'نص', 0, null, 'internal', false, now())`,
      [shortVideo5sId, shortVideo2xId, longVideo240sId, untimedVideoId, assetBackedVideoId, textLessonId, courseId],
    );
    await client.query(
      `update lessons set media_ref = 'cf-uid-test-' || $2 where id = $1`,
      [assetBackedVideoId, suffix],
    );
    await client.query(
      `insert into video_assets (id, lesson_id, course_id, provider, cloudflare_uid, status, duration_seconds, created_at, updated_at)
       values ($1, $2, $3, 'CLOUDFLARE_STREAM', $4, 'READY', 20, now(), now())`,
      [crypto.randomUUID(), assetBackedVideoId, courseId, `cf-uid-asset-${suffix}`],
    );
    await client.query(
      `insert into enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
       values ($1, $2, $3, 'active', 0, now() - interval '2 hours')`,
      [enrollmentId, userId, courseId],
    );

    try {
      // 1. Cold unstarted request without "play" earns 0s even with 2h old enrollment
      const coldSpoof = await updateLessonProgress({
        userId,
        lessonId: longVideo240sId,
        watchedSeconds: 240,
        completed: true,
      });
      assert.equal(coldSpoof.lessonCompleted, false);
      assert.equal(coldSpoof.watchedSeconds, 0);
      assert.equal(coldSpoof.acceptedBudgetMs, 0);

      // 2. Seeking stores resumeSeconds independently without crediting watchedSeconds
      const seekRes = await updateLessonProgress({
        userId,
        lessonId: longVideo240sId,
        positionSeconds: 225,
        playbackDeltaSeconds: 0,
        event: "seek",
      });
      assert.equal(seekRes.resumeSeconds, 225);
      assert.equal(seekRes.watchedSeconds, 0);
      assert.equal(seekRes.acceptedBudgetMs, 0);
      assert.equal(seekRes.lessonCompleted, false);

      // 3. Request burst invariance: 60 rapid calls in ~100ms after "play" cannot inflate budget
      await updateLessonProgress({
        userId,
        lessonId: longVideo240sId,
        positionSeconds: 0,
        playbackDeltaSeconds: 0,
        event: "play",
      });
      const burstStart = Date.now();
      let burstLast = seekRes;
      for (let i = 1; i <= 60; i++) {
        burstLast = await updateLessonProgress({
          userId,
          lessonId: longVideo240sId,
          positionSeconds: Math.min(240, i * 4),
          playbackDeltaSeconds: 15,
          event: "heartbeat",
        });
      }
      const burstElapsedMs = Date.now() - burstStart + 25;
      assert.equal(burstLast.lessonCompleted, false);
      assert.ok(
        burstLast.acceptedBudgetMs <= Math.ceil(burstElapsedMs * 2.1),
        `Burst credit ${burstLast.acceptedBudgetMs}ms exceeded 2.1x real elapsed ${burstElapsedMs}ms`,
      );
      assert.ok(burstLast.watchedSeconds <= 2, `Burst watchedSeconds must remain tiny, got ${burstLast.watchedSeconds}`);

      // Reset budget cleanly for deterministic long-pause, duplicate-save, and 1x-2x tests
      await client.query(
        `update lesson_progress
         set watched_seconds = 0, resume_seconds = 0, watched_budget_ms = 0, playback_active = true, last_telemetry_at = now() - interval '10 seconds'
         where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, longVideo240sId],
      );

      // 4. Duplicate saves (same position / 0 delta) earn 0 and do not bank idle time
      const tenSecSave = await updateLessonProgress({
        userId,
        lessonId: longVideo240sId,
        positionSeconds: 10,
        playbackDeltaSeconds: 10,
        event: "heartbeat",
      });
      assert.equal(tenSecSave.watchedSeconds, 10);
      assert.equal(tenSecSave.acceptedBudgetMs, 10_000);

      await client.query(
        `update lesson_progress set last_telemetry_at = now() - interval '30 seconds'
         where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, longVideo240sId],
      );
      const duplicateSave = await updateLessonProgress({
        userId,
        lessonId: longVideo240sId,
        positionSeconds: 10,
        event: "heartbeat",
      });
      assert.equal(duplicateSave.watchedSeconds, 10);
      assert.equal(duplicateSave.acceptedBudgetMs, 10_000, "Duplicate position must earn 0ms extra");

      // 5. Long pause: pause event disables active playback; 2h pause + resume spoof earns 0ms
      const paused = await updateLessonProgress({
        userId,
        lessonId: longVideo240sId,
        positionSeconds: 10,
        playbackDeltaSeconds: 0,
        event: "pause",
      });
      assert.equal(paused.playbackActive, false);
      await client.query(
        `update lesson_progress set last_telemetry_at = now() - interval '2 hours', updated_at = now() - interval '2 hours'
         where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, longVideo240sId],
      );
      const afterPauseSpoof = await updateLessonProgress({
        userId,
        lessonId: longVideo240sId,
        positionSeconds: 240,
        playbackDeltaSeconds: 230,
        event: "ended",
        completed: true,
      });
      assert.equal(afterPauseSpoof.watchedSeconds, 10, "Paused 2h interval must earn 0s");
      assert.equal(afterPauseSpoof.lessonCompleted, false);

      // Even if tab hibernated without pause (playback_active = true, 2h old), gap cap prevents 240s completion
      await client.query(
        `update lesson_progress set playback_active = true, last_telemetry_at = now() - interval '2 hours'
         where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, longVideo240sId],
      );
      const hibernatedGap = await updateLessonProgress({
        userId,
        lessonId: longVideo240sId,
        positionSeconds: 240,
        playbackDeltaSeconds: 230,
        event: "heartbeat",
      });
      assert.ok(hibernatedGap.watchedSeconds <= 105, `Single orphaned gap should stay capped <= 45s*2.1, got ${hibernatedGap.watchedSeconds}`);
      assert.equal(hibernatedGap.lessonCompleted, false);

      // 6. Normal 1x-2x progressive playback finishes 240s video (2x: 35s wall -> ~65s media per heartbeat)
      for (const delta of [60, 55]) {
        await client.query(
          `update lesson_progress set last_telemetry_at = now() - interval '35 seconds'
           where enrollment_id = $1 and lesson_id = $2`,
          [enrollmentId, longVideo240sId],
        );
        await updateLessonProgress({
          userId,
          lessonId: longVideo240sId,
          positionSeconds: 220,
          playbackDeltaSeconds: delta,
          event: "heartbeat",
        });
      }
      const { rows: [longRow] } = await client.query<{ completed: boolean; watched_seconds: number }>(
        `select completed, watched_seconds from lesson_progress where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, longVideo240sId],
      );
      assert.equal(longRow.completed, true, "Normal progressive 2x heartbeats must complete 240s lesson");
      assert.ok(longRow.watched_seconds >= 216);

      // 7. Short 5s videos at 1x and 2x playback
      await updateLessonProgress({ userId, lessonId: shortVideo5sId, positionSeconds: 0, playbackDeltaSeconds: 0, event: "play" });
      await client.query(
        `update lesson_progress set last_telemetry_at = now() - interval '5 seconds' where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, shortVideo5sId],
      );
      const short1x = await updateLessonProgress({
        userId,
        lessonId: shortVideo5sId,
        positionSeconds: 5,
        playbackDeltaSeconds: 5,
        event: "ended",
        completed: true,
      });
      assert.equal(short1x.lessonCompleted, true, "5s video at 1x must complete cleanly");
      assert.equal(short1x.watchedSeconds, 5);

      await updateLessonProgress({ userId, lessonId: shortVideo2xId, positionSeconds: 0, playbackDeltaSeconds: 0, event: "play" });
      await client.query(
        `update lesson_progress set last_telemetry_at = now() - interval '2500 milliseconds' where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, shortVideo2xId],
      );
      const short2x = await updateLessonProgress({
        userId,
        lessonId: shortVideo2xId,
        positionSeconds: 5,
        playbackDeltaSeconds: 5,
        event: "ended",
        completed: true,
      });
      assert.equal(short2x.lessonCompleted, true, "5s video at 2x (~2500ms real time) must complete cleanly");
      assert.equal(short2x.watchedSeconds, 5);

      // 8. Trusted duration fallback from READY video_assets (20s -> rejects 10s, completes at 18s)
      await updateLessonProgress({ userId, lessonId: assetBackedVideoId, positionSeconds: 0, playbackDeltaSeconds: 0, event: "play" });
      await client.query(
        `update lesson_progress set last_telemetry_at = now() - interval '12 seconds' where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, assetBackedVideoId],
      );
      const assetHalf = await updateLessonProgress({
        userId,
        lessonId: assetBackedVideoId,
        positionSeconds: 10,
        playbackDeltaSeconds: 10,
        event: "heartbeat",
      });
      assert.equal(assetHalf.lessonCompleted, false);
      await client.query(
        `update lesson_progress set last_telemetry_at = now() - interval '10 seconds' where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, assetBackedVideoId],
      );
      const assetDone = await updateLessonProgress({
        userId,
        lessonId: assetBackedVideoId,
        positionSeconds: 20,
        playbackDeltaSeconds: 10,
        event: "ended",
        completed: true,
      });
      assert.equal(assetDone.lessonCompleted, true);
      assert.equal(assetDone.watchedSeconds, 20);

      // 9. Video without any duration enforces explicit UNTIMED_VIDEO_MIN_WATCH_SECONDS (30s) + ended
      const forgedUntimed = await updateLessonProgress({
        userId,
        lessonId: untimedVideoId,
        watchedSeconds: 1,
        completed: true,
      });
      assert.equal(forgedUntimed.lessonCompleted, false);

      await updateLessonProgress({ userId, lessonId: untimedVideoId, positionSeconds: 0, playbackDeltaSeconds: 0, event: "play" });
      await client.query(
        `update lesson_progress set last_telemetry_at = now() - interval '12 seconds' where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, untimedVideoId],
      );
      const tooShortUntimed = await updateLessonProgress({
        userId,
        lessonId: untimedVideoId,
        positionSeconds: 10,
        playbackDeltaSeconds: 10,
        event: "ended",
        completed: true,
      });
      assert.equal(tooShortUntimed.lessonCompleted, false, `Untimed video must require ${UNTIMED_VIDEO_MIN_WATCH_SECONDS}s watched`);

      await updateLessonProgress({ userId, lessonId: untimedVideoId, positionSeconds: 10, playbackDeltaSeconds: 0, event: "play" });
      await client.query(
        `update lesson_progress set last_telemetry_at = now() - interval '25 seconds' where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, untimedVideoId],
      );
      const validUntimed = await updateLessonProgress({
        userId,
        lessonId: untimedVideoId,
        positionSeconds: 32,
        playbackDeltaSeconds: 22,
        event: "ended",
        completed: true,
      });
      assert.equal(validUntimed.lessonCompleted, true);
      assert.equal(validUntimed.watchedSeconds, 32);

      // Before final text lesson completes, no certificate yet and only 5 LESSON_COMPLETE point entries
      const { rows: preCerts } = await client.query<{ code: string }>(`select code from certificates where user_id = $1`, [userId]);
      assert.equal(preCerts.length, 0);

      // 10. Non-video text lesson preserves explicit MarkLessonCompleteButton manual completion and triggers final course certificate
      const textDone = await updateLessonProgress({
        userId,
        lessonId: textLessonId,
        watchedSeconds: 1,
        completed: true,
      });
      assert.equal(textDone.lessonCompleted, true);
      assert.equal(textDone.courseCompleted, true);
      assert.match(textDone.certificateCode ?? "", /^ANEI-/);

      const { rows: points } = await client.query<{ reason: string; cnt: number }>(
        `select reason, count(*)::int as cnt from points_ledger where user_id = $1 group by reason order by reason`,
        [userId],
      );
      assert.deepEqual(points, [
        { reason: "COURSE_COMPLETE", cnt: 1 },
        { reason: "LESSON_COMPLETE", cnt: 6 },
      ]);
    } finally {
      await client.query(`delete from lesson_progress_events where enrollment_id = $1`, [enrollmentId]);
      await client.query(`delete from points_ledger where user_id = $1`, [userId]);
      await client.query(`delete from certificates where user_id = $1`, [userId]);
      await client.query(`delete from lesson_progress where enrollment_id = $1`, [enrollmentId]);
      await client.query(`delete from enrollments where id = $1`, [enrollmentId]);
      await client.query(`delete from video_assets where course_id = $1`, [courseId]);
      await client.query(`delete from courses where id = $1`, [courseId]);
      await client.query(`delete from "user" where id = $1`, [userId]);
    }
  });
});

test("progress telemetry: server retries are idempotent by eventId even after lost response on commit or batch catch-up", { skip: !url }, async () => {
  await withClient(async (client) => {
    const { updateLessonProgress } = await import("@/server/services/progress");

    const suffix = crypto.randomUUID().slice(0, 8);
    const userId = crypto.randomUUID();
    const courseId = crypto.randomUUID();
    const lessonId = crypto.randomUUID();
    const enrollmentId = crypto.randomUUID();

    await client.query(
      `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
       values ($1, 'Idempotency QA', $2, true, 'USER', 'learner', 'fr', now(), now())`,
      [userId, `progress-idem-${suffix}@example.test`],
    );
    await client.query(
      `insert into courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, objectives, published, price_millimes, created_at, updated_at)
       values ($1, $2, 'Cours Idem', 'دورة', 'Resume', 'ملخص', 'Desc FR', 'Desc AR', 'inclusion', 'beginner', 'online', 'Formateur', 5, '{"fr":[],"ar":[]}'::jsonb, true, 0, now(), now())`,
      [courseId, `progress-idem-${suffix}`],
    );
    await client.query(
      `insert into lessons (id, course_id, position, title_fr, title_ar, duration_seconds, video_url, media_provider, preview, created_at)
       values ($1, $2, 1, 'Vidéo 5s', 'فيديو 5', 5, '/demo/inclusion-intro.mp4', 'internal', false, now())`,
      [lessonId, courseId],
    );
    await client.query(
      `insert into enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
       values ($1, $2, $3, 'active', 0, now())`,
      [enrollmentId, userId, courseId],
    );

    try {
      const playEventId = crypto.randomUUID();
      await updateLessonProgress({
        userId,
        lessonId,
        eventId: playEventId,
        positionSeconds: 0,
        playbackDeltaSeconds: 0,
        event: "play",
      });

      await client.query(
        `update lesson_progress set last_telemetry_at = now() - interval '2500 milliseconds'
         where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, lessonId],
      );

      // Pause commits 2000ms, response lost by caller -> exact same payload retried twice with playbackDeltaSeconds=2
      const pauseEventId = crypto.randomUUID();
      const firstPauseCommit = await updateLessonProgress({
        userId,
        lessonId,
        eventId: pauseEventId,
        positionSeconds: 2,
        playbackDeltaSeconds: 2,
        event: "pause",
      });
      assert.equal(firstPauseCommit.acceptedBudgetMs, 2000);
      assert.equal(firstPauseCommit.watchedSeconds, 2);
      assert.equal(firstPauseCommit.lessonCompleted, false);

      await client.query(
        `update lesson_progress set last_telemetry_at = now() - interval '30 seconds'
         where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, lessonId],
      );

      const retriedPause1 = await updateLessonProgress({
        userId,
        lessonId,
        eventId: pauseEventId,
        positionSeconds: 2,
        playbackDeltaSeconds: 2,
        event: "pause",
      });
      const retriedPause2 = await updateLessonProgress({
        userId,
        lessonId,
        eventId: pauseEventId,
        positionSeconds: 2,
        playbackDeltaSeconds: 2,
        event: "pause",
      });
      assert.equal(retriedPause1.idempotentReplay, true);
      assert.equal(retriedPause2.idempotentReplay, true);
      assert.equal(retriedPause2.acceptedBudgetMs, 2000, "Retried pause interval must be credited exactly once");
      assert.equal(retriedPause2.lessonCompleted, false);

      // Resume -> Natural end delivered via batch catch-up after temporary outage -> completes cleanly once
      const resumePlayId = crypto.randomUUID();
      const endedEventId = crypto.randomUUID();
      const catchUp = await updateLessonProgress({
        userId,
        lessonId,
        events: [
          { eventId: pauseEventId, positionSeconds: 2, playbackDeltaSeconds: 2, event: "pause" },
          { eventId: resumePlayId, positionSeconds: 2, playbackDeltaSeconds: 0, event: "play" },
          { eventId: endedEventId, positionSeconds: 5, playbackDeltaSeconds: 3, event: "ended", completed: true },
        ],
      });
      assert.equal(catchUp.acceptedBudgetMs, 5000);
      assert.equal(catchUp.watchedSeconds, 5);
      assert.equal(catchUp.lessonCompleted, true);
      assert.equal(catchUp.courseCompleted, true);
      assert.match(catchUp.certificateCode ?? "", /^ANEI-/);

      const endedReplay = await updateLessonProgress({
        userId,
        lessonId,
        eventId: endedEventId,
        positionSeconds: 5,
        playbackDeltaSeconds: 3,
        event: "ended",
        completed: true,
      });
      assert.equal(endedReplay.idempotentReplay, true);
      assert.equal(endedReplay.acceptedBudgetMs, 5000);

      const { rows: points } = await client.query<{ reason: string; cnt: number }>(
        `select reason, count(*)::int as cnt from points_ledger where user_id = $1 group by reason order by reason`,
        [userId],
      );
      assert.deepEqual(points, [
        { reason: "COURSE_COMPLETE", cnt: 1 },
        { reason: "LESSON_COMPLETE", cnt: 1 },
      ]);
      const { rows: [evtCount] } = await client.query<{ cnt: number }>(
        `select count(*)::int as cnt from lesson_progress_events where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, lessonId],
      );
      assert.equal(evtCount.cnt, 4);
    } finally {
      await client.query(`delete from lesson_progress_events where enrollment_id = $1`, [enrollmentId]);
      await client.query(`delete from points_ledger where user_id = $1`, [userId]);
      await client.query(`delete from certificates where user_id = $1`, [userId]);
      await client.query(`delete from lesson_progress where enrollment_id = $1`, [enrollmentId]);
      await client.query(`delete from enrollments where id = $1`, [enrollmentId]);
      await client.query(`delete from courses where id = $1`, [courseId]);
      await client.query(`delete from "user" where id = $1`, [userId]);
    }
  });
});

test("migration 0068 + 0069: preserves resume positions and existing completions without converting historical positions into points or certificates", { skip: !url }, async () => {
  const { readFile } = await import("node:fs/promises");
  const path = await import("node:path");

  await withClient(async (client) => {
    const { updateLessonProgress } = await import("@/server/services/progress");

    const schemaName = `test_mig_0068_${crypto.randomUUID().slice(0, 8)}`;
    const migration0068 = await readFile(path.resolve("drizzle/0068_lesson_progress_playback_telemetry.sql"), "utf8");
    const migration0069 = await readFile(path.resolve("drizzle/0069_lesson_progress_event_idempotency.sql"), "utf8");

    const suffix = crypto.randomUUID().slice(0, 8);
    const userId = crypto.randomUUID();
    const courseId = crypto.randomUUID();
    const incompleteLessonId = crypto.randomUUID();
    const completedLessonId = crypto.randomUUID();
    const enrollmentId = crypto.randomUUID();

    await client.query(`create schema "${schemaName}"`);
    try {
      await client.query(`set search_path to "${schemaName}", public`);
      await client.query(`
        create table "lesson_progress" (
          "id" text primary key,
          "enrollment_id" text not null,
          "lesson_id" text not null,
          "watched_seconds" integer not null default 0,
          "completed" boolean not null default false,
          "updated_at" timestamp with time zone not null default now()
        )
      `);
      await client.query(
        `insert into "lesson_progress" ("id", "enrollment_id", "lesson_id", "watched_seconds", "completed")
         values
           ('row-incomplete', $1, $2, 230, false),
           ('row-completed', $1, $3, 180, true)`,
        [enrollmentId, incompleteLessonId, completedLessonId],
      );

      await client.query(migration0068);
      await client.query(migration0069);

      const { rows: migratedRows } = await client.query<{
        id: string;
        watched_seconds: number;
        resume_seconds: number;
        watched_budget_ms: number;
        playback_active: boolean;
        completed: boolean;
      }>(`select id, watched_seconds, resume_seconds, watched_budget_ms, playback_active, completed from "lesson_progress" order by id`);

      assert.deepEqual(migratedRows, [
        {
          id: "row-completed",
          watched_seconds: 180,
          resume_seconds: 180,
          watched_budget_ms: 180_000,
          playback_active: false,
          completed: true,
        },
        {
          id: "row-incomplete",
          watched_seconds: 230,
          resume_seconds: 230,
          watched_budget_ms: 0,
          playback_active: false,
          completed: false,
        },
      ]);
    } finally {
      await client.query(`set search_path to public`);
      await client.query(`drop schema if exists "${schemaName}" cascade`);
    }

    await client.query(
      `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
       values ($1, 'Migration 0068 QA', $2, true, 'USER', 'learner', 'fr', now(), now())`,
      [userId, `mig-0068-${suffix}@example.test`],
    );
    await client.query(
      `insert into courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, objectives, published, price_millimes, created_at, updated_at)
       values ($1, $2, 'Cours Mig 0068', 'دورة', 'Resume', 'ملخص', 'Desc FR', 'Desc AR', 'inclusion', 'beginner', 'online', 'Formateur', 15, '{"fr":[],"ar":[]}'::jsonb, true, 0, now(), now())`,
      [courseId, `mig-0068-${suffix}`],
    );
    await client.query(
      `insert into lessons (id, course_id, position, title_fr, title_ar, duration_seconds, video_url, media_provider, preview, created_at)
       values
         ($1, $3, 1, 'Leçon incomplète historique', 'ناقص', 240, '/demo/inclusion-intro.mp4', 'internal', false, now()),
         ($2, $3, 2, 'Leçon complétée historique', 'مكتمل', 180, '/demo/inclusion-intro.mp4', 'internal', false, now())`,
      [incompleteLessonId, completedLessonId, courseId],
    );
    await client.query(
      `insert into enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
       values ($1, $2, $3, 'active', 50, now() - interval '7 days')`,
      [enrollmentId, userId, courseId],
    );
    await client.query(
      `insert into lesson_progress (id, enrollment_id, lesson_id, watched_seconds, resume_seconds, watched_budget_ms, playback_active, last_telemetry_at, completed, updated_at)
       values
         ($1, $3, $4, 230, 230, 0, false, null, false, now() - interval '7 days'),
         ($2, $3, $5, 180, 180, 180000, false, null, true, now() - interval '7 days')`,
      [crypto.randomUUID(), crypto.randomUUID(), enrollmentId, incompleteLessonId, completedLessonId],
    );

    try {
      await updateLessonProgress({ userId, lessonId: incompleteLessonId, positionSeconds: 230, playbackDeltaSeconds: 0, event: "play" });
      await client.query(
        `update lesson_progress set last_telemetry_at = now() - interval '1 second' where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, incompleteLessonId],
      );
      const afterMinimalEnd = await updateLessonProgress({
        userId,
        lessonId: incompleteLessonId,
        positionSeconds: 240,
        playbackDeltaSeconds: 1,
        event: "ended",
        completed: true,
      });
      assert.equal(afterMinimalEnd.lessonCompleted, false, "Historical position 230 + 1s watch must NOT auto-complete 240s video");
      assert.equal(afterMinimalEnd.acceptedBudgetMs, 1000);
      assert.equal(afterMinimalEnd.courseCompleted, false);
      assert.equal(afterMinimalEnd.certificateCode, null);

      const existingDone = await updateLessonProgress({
        userId,
        lessonId: completedLessonId,
        positionSeconds: 180,
        playbackDeltaSeconds: 0,
        event: "ended",
        completed: true,
      });
      assert.equal(existingDone.lessonCompleted, true);
      assert.equal(existingDone.resumeSeconds, 180);
      assert.equal(existingDone.courseCompleted, false);
      assert.equal(existingDone.certificateCode, null);

      const { rows: pts } = await client.query(`select * from points_ledger where user_id = $1`, [userId]);
      const { rows: certs } = await client.query(`select * from certificates where user_id = $1`, [userId]);
      assert.equal(pts.length, 0, "Historical progress alone must never grant new points");
      assert.equal(certs.length, 0, "Historical progress alone must never mint a certificate");
    } finally {
      await client.query(`delete from lesson_progress_events where enrollment_id = $1`, [enrollmentId]);
      await client.query(`delete from points_ledger where user_id = $1`, [userId]);
      await client.query(`delete from certificates where user_id = $1`, [userId]);
      await client.query(`delete from lesson_progress where enrollment_id = $1`, [enrollmentId]);
      await client.query(`delete from enrollments where id = $1`, [enrollmentId]);
      await client.query(`delete from courses where id = $1`, [courseId]);
      await client.query(`delete from "user" where id = $1`, [userId]);
    }
  });
});

test("progress telemetry: FIFO drain above 50-event API cap preserves outage budget, IDs, and completion decisions", { skip: !url }, async () => {
  await withClient(async (client) => {
    const { updateLessonProgress } = await import("@/server/services/progress");

    const suffix = crypto.randomUUID().slice(0, 8);
    const userId = crypto.randomUUID();
    const courseId = crypto.randomUUID();
    const lessonId = crypto.randomUUID();
    const enrollmentId = crypto.randomUUID();

    await client.query(
      `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
       values ($1, 'Batch Drain QA', $2, true, 'USER', 'learner', 'fr', now(), now())`,
      [userId, `batch-drain-${suffix}@example.test`],
    );
    await client.query(
      `insert into courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, objectives, published, price_millimes, created_at, updated_at)
       values ($1, $2, 'Cours Drain 50+', 'دورة', 'Resume', 'ملخص', 'Desc FR', 'Desc AR', 'inclusion', 'beginner', 'online', 'Formateur', 10, '{"fr":[],"ar":[]}'::jsonb, true, 0, now(), now())`,
      [courseId, `batch-drain-${suffix}`],
    );
    await client.query(
      `insert into lessons (id, course_id, position, title_fr, title_ar, duration_seconds, video_url, media_provider, preview, created_at)
       values ($1, $2, 1, 'Leçon 18s multi-lots', 'درس', 18, '/demo/inclusion-intro.mp4', 'internal', false, now())`,
      [lessonId, courseId],
    );
    await client.query(
      `insert into enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
       values ($1, $2, $3, 'active', 0, now())`,
      [enrollmentId, userId, courseId],
    );

    try {
      await updateLessonProgress({
        userId,
        lessonId,
        eventId: `play-${suffix}`,
        positionSeconds: 0,
        playbackDeltaSeconds: 0,
        event: "play",
      });

      // Simulate 18s outage window before queued batches drain back-to-back.
      await client.query(
        `update lesson_progress set last_telemetry_at = now() - interval '18 seconds' where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, lessonId],
      );

      const queuedEvents = Array.from({ length: 65 }, (_, index) => {
        if (index === 48) {
          return {
            eventId: `evt-${suffix}-${index}`,
            positionSeconds: 8,
            playbackDeltaSeconds: 8,
            event: "heartbeat" as const,
          };
        }
        if (index === 64) {
          return {
            eventId: `evt-${suffix}-${index}`,
            positionSeconds: 18,
            playbackDeltaSeconds: 9,
            event: "ended" as const,
            completed: true,
          };
        }
        return {
          eventId: `evt-${suffix}-${index}`,
          positionSeconds: index < 48 ? (index % 2 === 0 ? 2 : 4) : (index % 2 === 0 ? 9 : 10),
          playbackDeltaSeconds: 0,
          event: "seek" as const,
        };
      });

      const batch1 = queuedEvents.slice(0, 50);
      const batch2 = queuedEvents.slice(50);
      assert.equal(batch1.length, 50);
      assert.equal(batch2.length, 15);

      const res1 = await updateLessonProgress({ userId, lessonId, events: batch1 });
      assert.equal(res1.acceptedBudgetMs, 8000);
      assert.equal(res1.lessonCompleted, false, "8s watched on 18s video must remain incomplete before batch 2");
      assert.equal(res1.courseCompleted, false);

      // Replaying batch 1 (e.g. lost HTTP response) must return idempotent replay without double credit.
      const res1Replay = await updateLessonProgress({ userId, lessonId, events: batch1 });
      assert.equal(res1Replay.idempotentReplay, true);
      assert.equal(res1Replay.acceptedBudgetMs, 8000);

      // Batch 2 arrives immediately and must receive remaining carried outage wall-clock budget.
      const res2 = await updateLessonProgress({ userId, lessonId, events: batch2 });
      assert.equal(res2.acceptedBudgetMs, 17000);
      assert.equal(res2.lessonCompleted, true);
      assert.equal(res2.courseCompleted, true);
      assert.match(res2.certificateCode ?? "", /^ANEI-/);

      const res2Replay = await updateLessonProgress({ userId, lessonId, events: batch2 });
      assert.equal(res2Replay.idempotentReplay, true);
      assert.equal(res2Replay.acceptedBudgetMs, 17000);

      const { rows: eventRows } = await client.query<{ cnt: number }>(
        `select count(*)::int as cnt from lesson_progress_events where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, lessonId],
      );
      assert.equal(eventRows[0]?.cnt, 66, "Initial play + 65 queued batch events must each be persisted once");

      const { rows: pointRows } = await client.query<{ reason: string; cnt: number }>(
        `select reason, count(*)::int as cnt from points_ledger where user_id = $1 group by reason order by reason`,
        [userId],
      );
      assert.deepEqual(pointRows, [
        { reason: "COURSE_COMPLETE", cnt: 1 },
        { reason: "LESSON_COMPLETE", cnt: 1 },
      ]);
    } finally {
      await client.query(`delete from lesson_progress_events where enrollment_id = $1`, [enrollmentId]);
      await client.query(`delete from points_ledger where user_id = $1`, [userId]);
      await client.query(`delete from certificates where user_id = $1`, [userId]);
      await client.query(`delete from lesson_progress where enrollment_id = $1`, [enrollmentId]);
      await client.query(`delete from enrollments where id = $1`, [enrollmentId]);
      await client.query(`delete from courses where id = $1`, [courseId]);
      await client.query(`delete from "user" where id = $1`, [userId]);
    }
  });
});

