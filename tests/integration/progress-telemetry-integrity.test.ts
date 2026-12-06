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

test("progress telemetry: single-request watch-time spoofing cannot complete long video lessons or mint certificates", { skip: !url }, async () => {
  await withClient(async (client) => {
    const { updateLessonProgress } = await import("@/server/services/progress");

    const suffix = crypto.randomUUID().slice(0, 8);
    const userId = crypto.randomUUID();
    const courseId = crypto.randomUUID();
    const videoLessonId = crypto.randomUUID();
    const zeroDurationVideoLessonId = crypto.randomUUID();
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
         ($1, $4, 1, 'Leçon vidéo 300s', 'فيديو', 300, '/demo/inclusion-intro.mp4', 'internal', false, now()),
         ($2, $4, 2, 'Leçon vidéo 0s', 'فيديو 0', 0, '/demo/inclusion-intro.mp4', 'internal', false, now()),
         ($3, $4, 3, 'Leçon texte', 'نص', 0, null, 'internal', false, now())`,
      [videoLessonId, zeroDurationVideoLessonId, textLessonId, courseId],
    );
    await client.query(
      `insert into enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
       values ($1, $2, $3, 'active', 0, now())`,
      [enrollmentId, userId, courseId],
    );

    try {
      // 1. Immediate single-request spoof (300s watchedSeconds + completed: true at t=0s) is clamped and blocked
      const immediateSpoof = await updateLessonProgress({
        userId,
        lessonId: videoLessonId,
        watchedSeconds: 300,
        completed: true,
      });
      assert.equal(immediateSpoof.lessonCompleted, false, "Forged instantaneous 300s jump must not complete the video lesson");
      assert.equal(immediateSpoof.courseCompleted, false);
      assert.equal(immediateSpoof.certificateCode, null);
      assert.ok(immediateSpoof.watchedSeconds <= 5, `Expected tightly bounded initial advance, got ${immediateSpoof.watchedSeconds}`);

      // 2. Backdate enrollment 1 hour cleanly -> first ping STILL capped at <= 50% (150s < 270s), preventing 1-shot completion
      const secondTestRes = await client.query<{ id: string }>(
        `insert into lessons (id, course_id, position, title_fr, title_ar, duration_seconds, video_url, media_provider, preview, created_at)
         values ($1, $2, 4, 'Leçon vidéo 240s', 'فيديو 240', 240, '/demo/inclusion-intro.mp4', 'internal', false, now())
         returning id`,
        [crypto.randomUUID(), courseId],
      );
      const longVideoLessonId = secondTestRes.rows[0].id;
      await client.query(`update enrollments set enrolled_at = now() - interval '1 hour' where id = $1`, [enrollmentId]);

      const firstPingAfterLongWait = await updateLessonProgress({
        userId,
        lessonId: longVideoLessonId,
        watchedSeconds: 240,
        completed: true,
      });
      assert.equal(firstPingAfterLongWait.lessonCompleted, false);
      assert.ok(firstPingAfterLongWait.watchedSeconds <= 120, `First ping must be capped <= 50%, got ${firstPingAfterLongWait.watchedSeconds}`);

      // Rapid 2nd ping immediately (0s later) cannot jump to 240s either
      const rapidSecondPing = await updateLessonProgress({
        userId,
        lessonId: longVideoLessonId,
        watchedSeconds: 240,
        completed: true,
      });
      assert.equal(rapidSecondPing.lessonCompleted, false);

      // Genuine elapsed heartbeat interval (simulate 70s wall-clock elapsed since previous heartbeat at 120s -> reaches 240s at <=2x)
      await client.query(
        `update lesson_progress set updated_at = now() - interval '70 seconds'
         where enrollment_id = $1 and lesson_id = $2`,
        [enrollmentId, longVideoLessonId],
      );
      const legitimateComplete = await updateLessonProgress({
        userId,
        lessonId: longVideoLessonId,
        watchedSeconds: 240,
      });
      assert.equal(legitimateComplete.lessonCompleted, true, "Genuine progressive elapsed playback must complete the video lesson");
      assert.equal(legitimateComplete.watchedSeconds, 240);

      // 3. Uploaded video with durationSeconds = 0 cannot complete with watchedSeconds = 0
      const zeroWatchForged = await updateLessonProgress({
        userId,
        lessonId: zeroDurationVideoLessonId,
        watchedSeconds: 0,
        completed: true,
      });
      assert.equal(zeroWatchForged.lessonCompleted, false);

      // 4. Non-video text lesson retains explicit MarkLessonCompleteButton completion (`watchedSeconds: 1, completed: true`)
      const textDone = await updateLessonProgress({
        userId,
        lessonId: textLessonId,
        watchedSeconds: 1,
        completed: true,
      });
      assert.equal(textDone.lessonCompleted, true);
    } finally {
      await client.query(`delete from certificates where user_id = $1`, [userId]);
      await client.query(`delete from lesson_progress where enrollment_id = $1`, [enrollmentId]);
      await client.query(`delete from enrollments where id = $1`, [enrollmentId]);
      await client.query(`delete from courses where id = $1`, [courseId]);
      await client.query(`delete from "user" where id = $1`, [userId]);
    }
  });
});
