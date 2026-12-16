import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Client } from "pg";

const url =
  process.env.TEST_DATABASE_URL ??
  (process.env.NODE_ENV !== "production" ? "postgresql://anei:anei@127.0.0.1:5432/anei" : undefined);

if (url) {
  process.env.TEST_DATABASE_URL = url;
  process.env.DATABASE_URL = url;
}

async function withClient<T>(run: (client: Client) => Promise<T>): Promise<T | undefined> {
  if (!url) return undefined;
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function seedUser(client: Client, label: string, role: "USER" | "ADMIN" | "SUPER_ADMIN" = "USER") {
  const id = crypto.randomUUID();
  await client.query(
    `insert into "user" (id, name, email, email_verified, role, profile_type, created_at, updated_at)
     values ($1, $2, $3, true, $4, 'learner', now(), now())`,
    [id, label, `${label.toLowerCase().replace(/\s+/g, "-")}-${id}@example.test`, role],
  );
  return id;
}

async function seedCourse(client: Client, slugPrefix: string) {
  const id = crypto.randomUUID();
  await client.query(
    `insert into courses (
      id, slug, title_fr, title_ar, summary_fr, summary_ar,
      description_fr, description_ar, category, level, mode, trainer_name,
      duration_minutes, price_millimes, published, featured, objectives, created_at, updated_at
    ) values ($1, $2, $3, $4, 'Résumé', 'ملخص', 'Desc', 'وصف', 'avs', 'beginner', 'online', 'ANEI', 60, 0, true, false, $5::jsonb, now(), now())`,
    [id, `${slugPrefix}-${id}`, `Cours ${slugPrefix}`, `دورة ${slugPrefix}`, JSON.stringify({ fr: [], ar: [] })],
  );
  return id;
}

test(
  "tracks integration: schema, completion idempotency, points milestones awarded once, exam limits/cooldown, supervisor confirmation single use, and public contract",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const trackService = await import("../../src/server/tracks/service");
      const trackPublic = await import("../../src/server/tracks/public");
      const assessmentService = await import("../../src/server/services/learning-assessments");
      const { hashPracticalHoursToken } = await import("../../src/server/tracks/tokens");

      const adminId = await seedUser(client, "Track Admin", "SUPER_ADMIN");
      const learnerId = await seedUser(client, "Track Learner", "USER");
      const otherLearnerId = await seedUser(client, "Other Learner", "USER");
      const reqCourseId = await seedCourse(client, "req-track");
      const optCourse1Id = await seedCourse(client, "opt1-track");
      const optCourse2Id = await seedCourse(client, "opt2-track");
      let trackId = "";

      try {
        // Verify tables and check constraints exist from migration 0080
        const tableCheck = await client.query<{ tablename: string }>(
          `select tablename from pg_tables where schemaname = 'public' and tablename in ('track','track_item','track_enrollment','track_exam','track_exam_attempt','practical_hours_log')`,
        );
        assert.equal(tableCheck.rows.length, 6, "All 6 track tables must exist");

        // Create exam assessment on reqCourseId
        const createdExam = await assessmentService.createLearningAssessment(adminId, {
          courseId: reqCourseId,
          titleFr: "Examen final AVS",
          titleAr: "الامتحان النهائي",
          timeLimitSeconds: 900,
          passingScore: 70,
          maxAttempts: 5,
        });
        assert.equal(createdExam.kind, "ok");
        if (createdExam.kind !== "ok") return;
        const assessmentId = createdExam.assessment.id;

        const q1 = await assessmentService.addLearningQuestion(adminId, assessmentId, {
          promptFr: "Question 1",
          promptAr: "السؤال 1",
          type: "SINGLE_CHOICE",
          position: 1,
          points: 10,
          options: [
            { textFr: "Bonne réponse", textAr: "إجابة صحيحة", position: 1, isCorrect: true },
            { textFr: "Mauvaise réponse", textAr: "إجابة خاطئة", position: 2, isCorrect: false },
            { textFr: "Autre réponse", textAr: "إجابة أخرى", position: 3, isCorrect: false },
          ],
        });
        assert.equal(q1.kind, "ok");
        if (q1.kind !== "ok") return;
        assert.equal((await assessmentService.publishLearningAssessment(adminId, assessmentId, true)).kind, "ok");

        // Admin creates track, adds required + optional courses, configures exam, publishes
        const slug = `avs-int-${crypto.randomUUID().slice(0, 8)}`;
        const createdTrack = await trackService.createTrack(adminId, {
          slug,
          field: "AVS",
          titleFr: "Parcours AVS Intégration",
          titleAr: "مسار مرافقة التلميذ",
          summaryFr: "Résumé FR",
          summaryAr: "ملخص",
          optionalCoursesRequiredCount: 1,
          practicalHoursRequired: 10,
        });
        assert.equal(createdTrack.kind, "ok");
        if (createdTrack.kind !== "ok") return;
        trackId = createdTrack.track.id;

        const replacedItems = await trackService.replaceTrackItems(adminId, trackId, [
          { courseId: reqCourseId, kind: "REQUIRED", minScore: 80 },
          { courseId: optCourse1Id, kind: "OPTIONAL", minScore: 70 },
          { courseId: optCourse2Id, kind: "OPTIONAL", minScore: 70 },
        ]);
        assert.equal(replacedItems.kind, "ok");

        const setExam = await trackService.upsertTrackExam(adminId, trackId, {
          assessmentId,
          minScore: 75,
          maxAttempts: 2,
          cooldownHours: 24,
        });
        assert.equal(setExam.kind, "ok");

        const pubRes = await trackService.setTrackStatus(adminId, trackId, "PUBLISHED");
        assert.equal(pubRes.kind, "ok");

        // Public contract before enrollment: NO_TRACK
        const preElig = await trackPublic.getTrackEligibility(learnerId, "AVS");
        assert.equal(preElig.eligible, false);
        assert.equal(preElig.reason, "NO_TRACK");

        // Learner enrolls
        const enrolled = await trackService.enrollInTrack(learnerId, trackId);
        assert.equal(enrolled.kind, "ok");
        if (enrolled.kind !== "ok") return;
        assert.equal(enrolled.progress.progressPercent, 0);

        const inProgElig = await trackPublic.getTrackEligibility(learnerId, "AVS");
        assert.equal(inProgElig.eligible, false);
        assert.equal(inProgElig.reason, "TRACK_IN_PROGRESS");

        // Complete required course with score 75 (< minScore 80) -> still NOT passed for track!
        const reqEnrollmentId = crypto.randomUUID();
        await client.query(
          `insert into enrollments (id, user_id, course_id, status, progress_percent, source, enrolled_at, completed_at)
           values ($1, $2, $3, 'completed', 100, 'ADMIN', now(), now())`,
          [reqEnrollmentId, learnerId, reqCourseId],
        );
        await client.query(
          `insert into learning_attempt (id, assessment_id, enrollment_id, user_id, attempt_number, status, started_at, expires_at, submitted_at, raw_points, max_points, percentage, passed)
           values ($1, $2, $3, $4, 1, 'GRADED', now(), now() + interval '10 minutes', now(), 7, 10, 75, true)`,
          [crypto.randomUUID(), assessmentId, reqEnrollmentId, learnerId],
        );
        let detail = await trackService.getLearnerTrackDetail(learnerId, slug, { sync: true });
        assert.ok(detail);
        assert.equal(detail.progress.requiredPassed, 0, "score 75 < track item minScore 80 must not pass");

        // Upgrade best attempt to 85 (>= 80) and complete 1 optional course (no final assessment)
        await client.query(
          `insert into learning_attempt (id, assessment_id, enrollment_id, user_id, attempt_number, status, started_at, expires_at, submitted_at, raw_points, max_points, percentage, passed)
           values ($1, $2, $3, $4, 2, 'GRADED', now(), now() + interval '10 minutes', now(), 9, 10, 85, true)`,
          [crypto.randomUUID(), assessmentId, reqEnrollmentId, learnerId],
        );
        await client.query(
          `insert into enrollments (id, user_id, course_id, status, progress_percent, source, enrolled_at, completed_at)
           values ($1, $2, $3, 'completed', 100, 'ADMIN', now(), now())`,
          [crypto.randomUUID(), learnerId, optCourse1Id],
        );

        detail = await trackService.getLearnerTrackDetail(learnerId, slug, { sync: true });
        assert.ok(detail);
        assert.equal(detail.progress.requiredSatisfied, true);
        assert.equal(detail.progress.optionalSatisfied, true);
        assert.equal(detail.progress.examUnlocked, false, "exam must stay locked before practical hours are confirmed");
        assert.equal(detail.progress.progressPercent, 55); // 40 + 15

        // Exam cannot be started before practical hours
        const lockedExamStart = await trackService.startTrackExamAttempt(learnerId, trackId);
        assert.equal(lockedExamStart.kind, "prerequisites_not_met");

        // Practical hours: daily 12h limit check + single-use supervisor token confirmation
        const submit1 = await trackService.submitPracticalHours(learnerId, trackId, {
          workDate: "2026-12-10",
          hours: 8,
          place: "École Pilote",
          supervisorName: "Mme Nadia",
          supervisorEmail: "nadia@example.test",
          description: "Observation",
          locale: "fr",
        });
        assert.equal(submit1.kind, "ok");

        const submitExceed = await trackService.submitPracticalHours(learnerId, trackId, {
          workDate: "2026-12-10",
          hours: 5,
          place: "École Pilote",
          supervisorName: "Mme Nadia",
          supervisorEmail: "nadia@example.test",
          description: "Dépassement",
          locale: "fr",
        });
        assert.equal(submitExceed.kind, "daily_limit_exceeded");

        const submit2 = await trackService.submitPracticalHours(learnerId, trackId, {
          workDate: "2026-12-11",
          hours: 10,
          place: "École Pilote",
          supervisorName: "Mme Nadia",
          supervisorEmail: "nadia@example.test",
          description: "Accompagnement complet",
          locale: "fr",
        });
        assert.equal(submit2.kind, "ok");
        if (submit2.kind !== "ok") return;

        // Confirm submit2 via direct token update/lookup (simulate clicking emailed token)
        const rawConfirmToken = "integration-test-supervisor-token-1234567890";
        await client.query(
          `update practical_hours_log set confirmation_token_hash = $1 where id = $2`,
          [hashPracticalHoursToken(rawConfirmToken), submit2.entry.id],
        );

        const confirmOnce = await trackService.decidePracticalHoursByToken(rawConfirmToken, "CONFIRMED");
        assert.equal(confirmOnce.kind, "ok");
        const confirmTwice = await trackService.decidePracticalHoursByToken(rawConfirmToken, "CONFIRMED");
        assert.equal(confirmTwice.kind, "already_used", "supervisor confirmation token must be strictly single-use");

        // Now exam is unlocked!
        detail = await trackService.getLearnerTrackDetail(learnerId, slug, { sync: true });
        assert.ok(detail);
        assert.equal(detail.progress.examUnlocked, true);
        assert.equal(detail.progress.progressPercent, 80); // 40 + 15 + 25

        // Another learner cannot start or submit this track's exam
        const otherStart = await trackService.startTrackExamAttempt(otherLearnerId, trackId);
        assert.equal(otherStart.kind, "forbidden");

        // Attempt 1: fail (wrong option) -> triggers 24h cooldown
        const correctOpt = q1.question.options.find((o) => o.isCorrect)!;
        const wrongOpt = q1.question.options.find((o) => !o.isCorrect)!;

        const att1 = await trackService.startTrackExamAttempt(learnerId, trackId);
        assert.equal(att1.kind, "ok");
        if (att1.kind !== "ok") return;

        const forbiddenSubmit = await trackService.submitTrackExamAttempt(otherLearnerId, att1.attempt.id, [
          { questionId: q1.question.id, optionIds: [correctOpt.id] },
        ]);
        assert.equal(forbiddenSubmit.kind, "forbidden");

        const failSubmit = await trackService.submitTrackExamAttempt(learnerId, att1.attempt.id, [
          { questionId: q1.question.id, optionIds: [wrongOpt.id] },
        ]);
        assert.equal(failSubmit.kind, "ok");
        if (failSubmit.kind !== "ok") return;
        assert.equal(failSubmit.attempt.passed, false);
        assert.equal(failSubmit.attempt.percentage, 0);

        // Immediate retry blocked by 24h cooldown
        const blockedByCooldown = await trackService.startTrackExamAttempt(learnerId, trackId);
        assert.equal(blockedByCooldown.kind, "cooldown_active");

        // Age the failed attempt past 24h in DB, then pass attempt 2
        await client.query(
          `update track_exam_attempt set finished_at = now() - interval '25 hours' where id = $1`,
          [att1.attempt.id],
        );

        const att2 = await trackService.startTrackExamAttempt(learnerId, trackId);
        assert.equal(att2.kind, "ok");
        if (att2.kind !== "ok") return;

        const passSubmit = await trackService.submitTrackExamAttempt(learnerId, att2.attempt.id, [
          { questionId: q1.question.id, optionIds: [correctOpt.id] },
        ]);
        assert.equal(passSubmit.kind, "ok");
        if (passSubmit.kind !== "ok") return;
        assert.equal(passSubmit.attempt.passed, true);
        assert.equal(passSubmit.attempt.percentage, 100);
        assert.equal(passSubmit.trackCompleted, true);

        // Verify completed_at is set and stays idempotent on repeated sync
        const { rows: [enrollAfterPass] } = await client.query<{ status: string; completed_at: Date }>(
          `select status, completed_at from track_enrollment where track_id = $1 and user_id = $2`,
          [trackId, learnerId],
        );
        assert.equal(enrollAfterPass.status, "COMPLETED");
        assert.ok(enrollAfterPass.completed_at);

        await trackService.getLearnerTrackDetail(learnerId, slug, { sync: true });
        const { rows: [enrollAfterResync] } = await client.query<{ completed_at: Date }>(
          `select completed_at from track_enrollment where track_id = $1 and user_id = $2`,
          [trackId, learnerId],
        );
        assert.equal(enrollAfterResync.completed_at.getTime(), enrollAfterPass.completed_at.getTime());

        // Verify milestone points (25, 50, 75, 100) awarded exactly once (4 rows)
        const { rows: ptsRows } = await client.query<{ reference_id: string; cnt: number }>(
          `select reference_id, count(*)::int as cnt from points_ledger where user_id = $1 and reason = 'TRACK_MILESTONE' group by reference_id`,
          [learnerId],
        );
        assert.equal(ptsRows.length, 4);
        assert.ok(ptsRows.every((r) => r.cnt === 1));

        // Verify public contract after completion
        const completedList = await trackPublic.listCompletedTracks(learnerId);
        assert.equal(completedList.length, 1);
        assert.equal(completedList[0].trackId, trackId);
        assert.equal(completedList[0].field, "AVS");

        const postElig = await trackPublic.getTrackEligibility(learnerId, "AVS");
        assert.equal(postElig.eligible, true);
        assert.equal(postElig.reason, "TRACK_COMPLETED");
        assert.equal(postElig.progressPercent, 100);

        // Archiving keeps completed enrollment readable
        const archived = await trackService.setTrackStatus(adminId, trackId, "ARCHIVED");
        assert.equal(archived.kind, "ok");
        const detailArchived = await trackService.getLearnerTrackDetail(learnerId, slug, { sync: false });
        assert.ok(detailArchived);

        // -------------------------------------------------------------------
        // Round 1 integration checks
        // -------------------------------------------------------------------
        const { rows: [learnerRow] } = await client.query<{ email: string }>(
          `select email from "user" where id = $1`,
          [learnerId],
        );

        // 1a. Refuses learner's own email (case-insensitive + whitespace)
        const selfSubmit = await trackService.submitPracticalHours(learnerId, trackId, {
          workDate: "2026-12-10",
          hours: 2,
          place: "Centre Test",
          supervisorName: "Self Attempt",
          supervisorEmail: `  ${learnerRow.email.toUpperCase()}  `,
          description: "Self attempt",
          locale: "fr",
        });
        assert.equal(selfSubmit.kind, "supervisor_is_self");

        // 1b. FREE_EMAIL confirmed_via was persisted on submit2
        const { rows: [freeLog] } = await client.query<{ confirmed_via: string | null }>(
          `select confirmed_via from practical_hours_log where id = $1`,
          [submit2.entry.id],
        );
        assert.equal(freeLog.confirmed_via, "FREE_EMAIL");

        // 1c. Active establishment manager -> ESTABLISHMENT_MANAGER confirmed_via & self-confirm block on API preview/decide
        const managerUserId = await seedUser(client, "Org Manager", "USER");
        const orgId = crypto.randomUUID();
        const memberId = crypto.randomUUID();
        try {
          await client.query(
            `insert into organization (id, slug, name, status, created_at, updated_at)
             values ($1, $2, 'Centre Partenaire Test', 'ACTIVE', now(), now())`,
            [orgId, `org-${orgId.slice(0, 8)}`],
          );
          await client.query(
            `insert into organization_membership (id, organization_id, user_id, role, status, created_at, updated_at)
             values ($1, $2, $3, 'OWNER', 'ACTIVE', now(), now())`,
            [memberId, orgId, managerUserId],
          );

          const orgSubmit = await trackService.submitPracticalHours(learnerId, trackId, {
            workDate: "2026-12-09",
            hours: 3,
            place: "Centre Partenaire Test",
            supervisorName: "Directrice Centre",
            establishmentId: orgId,
            description: "Stage encadré",
            locale: "fr",
          });
          assert.equal(orgSubmit.kind, "ok");
          if (orgSubmit.kind === "ok") {
            const orgRawToken = "integration-org-manager-token-1234567890";
            await client.query(
              `update practical_hours_log set confirmation_token_hash = $1 where id = $2`,
              [hashPracticalHoursToken(orgRawToken), orgSubmit.entry.id],
            );

            // Signed-in learner cannot self-confirm via preview or decide API helper
            const selfPreview = await trackService.getPracticalHoursConfirmationPreview(orgRawToken, learnerId);
            assert.equal(selfPreview.state, "SELF_FORBIDDEN");
            const selfDecide = await trackService.decidePracticalHoursByToken(
              orgRawToken,
              "CONFIRMED",
              undefined,
              learnerId,
            );
            assert.equal(selfDecide.kind, "supervisor_is_self");

            // Manager confirms -> token succeeds & stores ESTABLISHMENT_MANAGER
            const mgrConfirm = await trackService.decidePracticalHoursByToken(
              orgRawToken,
              "CONFIRMED",
              undefined,
              managerUserId,
            );
            assert.equal(mgrConfirm.kind, "ok");
            if (mgrConfirm.kind === "ok") {
              assert.equal(mgrConfirm.confirmedVia, "ESTABLISHMENT_MANAGER");
            }
            const { rows: [orgLog] } = await client.query<{ confirmed_via: string | null }>(
              `select confirmed_via from practical_hours_log where id = $1`,
              [orgSubmit.entry.id],
            );
            assert.equal(orgLog.confirmed_via, "ESTABLISHMENT_MANAGER");

            // 1d. Admin reject hours on ALREADY COMPLETED enrollment: retains COMPLETED + points, logs audit
            const adminRejectCompleted = await trackService.adminRejectPracticalHoursLog(
              adminId,
              trackId,
              orgSubmit.entry.id,
              "Double saisie constatée lors de la vérification",
            );
            assert.equal(adminRejectCompleted.kind, "ok");
            if (adminRejectCompleted.kind === "ok") {
              assert.equal(adminRejectCompleted.enrollmentAlreadyCompleted, true);
            }
            const { rows: [stillCompleted] } = await client.query<{ status: string }>(
              `select status from track_enrollment where track_id = $1 and user_id = $2`,
              [trackId, learnerId],
            );
            assert.equal(stillCompleted.status, "COMPLETED");
            const { rows: ptsAfterReject } = await client.query<{ cnt: number }>(
              `select count(*)::int as cnt from points_ledger where user_id = $1 and reason = 'TRACK_MILESTONE'`,
              [learnerId],
            );
            assert.equal(ptsAfterReject[0].cnt, 4, "Completed enrollment milestone points must NOT be revoked");
          }

          // 1e. Admin reject on ACTIVE (non-completed) enrollment recalculates progress down
          assert.equal((await trackService.enrollInTrack(otherLearnerId, trackId)).kind, "not_published"); // track was archived
          await client.query(`update track set status = 'PUBLISHED' where id = $1`, [trackId]);
          const otherEnroll = await trackService.enrollInTrack(otherLearnerId, trackId);
          assert.equal(otherEnroll.kind, "ok");
          const otherHours = await trackService.submitPracticalHours(otherLearnerId, trackId, {
            workDate: "2026-12-12",
            hours: 10,
            place: "Centre Pilote",
            supervisorName: "Directrice Centre",
            establishmentId: orgId,
            description: "Pratique complète",
            locale: "fr",
          });
          assert.equal(otherHours.kind, "ok");
          if (otherHours.kind === "ok") {
            const tok = "integration-other-learner-token-1234567890";
            await client.query(
              `update practical_hours_log set confirmation_token_hash = $1 where id = $2`,
              [hashPracticalHoursToken(tok), otherHours.entry.id],
            );
            assert.equal((await trackService.decidePracticalHoursByToken(tok, "CONFIRMED")).kind, "ok");
            const beforeReject = await trackService.getLearnerTrackDetail(otherLearnerId, slug, { sync: false });
            assert.equal(beforeReject?.progress.confirmedHours, 10);
            assert.equal(beforeReject?.progress.progressPercent, 25);

            const rejectedActive = await trackService.adminRejectPracticalHoursLog(
              adminId,
              trackId,
              otherHours.entry.id,
              "Heures non effectuées sur cette date",
            );
            assert.equal(rejectedActive.kind, "ok");
            if (rejectedActive.kind === "ok") {
              assert.equal(rejectedActive.enrollmentAlreadyCompleted, false);
              assert.equal(rejectedActive.recalculatedProgressPercent, 0);
            }
          }
        } finally {
          await client.query(`delete from organization where id = $1`, [orgId]);
          await client.query(`delete from points_ledger where user_id = $1`, [managerUserId]);
          await client.query(`delete from audit_logs where actor_user_id = $1`, [managerUserId]);
          await client.query(`delete from "user" where id = $1`, [managerUserId]);
        }

        // 2. ON DELETE RESTRICT prevents deleting a course referenced by track_item
        await assert.rejects(
          async () => {
            await client.query(`delete from courses where id = $1`, [reqCourseId]);
          },
          (err: { code?: string }) => err?.code === "23503",
          "track_item.course_id FK must enforce ON DELETE RESTRICT (SQLSTATE 23503)",
        );
        const { rows: [courseStillThere] } = await client.query<{ id: string }>(
          `select id from courses where id = $1`,
          [reqCourseId],
        );
        assert.ok(courseStillThere, "Course referenced by track_item must remain intact");
      } finally {
        if (trackId) {
          await client.query(`delete from track where id = $1`, [trackId]);
        }
        await client.query(`delete from courses where id = any($1)`, [[reqCourseId, optCourse1Id, optCourse2Id]]);
        await client.query(`delete from points_ledger where user_id = any($1)`, [[adminId, learnerId, otherLearnerId]]);
        await client.query(`delete from notifications where user_id = any($1)`, [[adminId, learnerId, otherLearnerId]]);
        await client.query(`delete from audit_logs where actor_user_id = any($1)`, [[adminId, learnerId, otherLearnerId]]);
        await client.query(`delete from "user" where id = any($1)`, [[adminId, learnerId, otherLearnerId]]);
      }
    });
  },
);
