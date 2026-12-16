import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Client } from "pg";
import { and, eq } from "drizzle-orm";

const url =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  (process.env.NODE_ENV !== "production" ? "postgresql://anei:anei@127.0.0.1:5432/anei" : undefined);

if (url) {
  process.env.TEST_DATABASE_URL = url;
  process.env.DATABASE_URL = url;
}

async function withDb<T>(
  fn: (
    client: Client,
    deps: {
      db: typeof import("@/server/db").db;
      schema: typeof import("@/server/db/schema");
      service: typeof import("@/server/practitioner-applications/service");
      pub: typeof import("@/server/practitioner-applications/public");
      appStorage: typeof import("@/server/storage/app-storage");
    },
  ) => Promise<T>,
): Promise<T> {
  if (!url) throw new Error("TEST_DATABASE_URL is required");
  const [{ db }, schema, service, pub, appStorage] = await Promise.all([
    import("@/server/db"),
    import("@/server/db/schema"),
    import("@/server/practitioner-applications/service"),
    import("@/server/practitioner-applications/public"),
    import("@/server/storage/app-storage"),
  ]);

  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client, { db, schema, service, pub, appStorage });
  } finally {
    await client.end();
  }
}

async function seedUser(
  client: Client,
  opts: { role?: "USER" | "ADMIN" | "SUPER_ADMIN"; name?: string; isPreview?: boolean } = {},
) {
  const id = crypto.randomUUID();
  await client.query(
    `insert into "user" (id, name, email, email_verified, role, locale, profile_type, is_preview_account, created_at, updated_at)
     values ($1, $2, $3, true, $4, 'fr', 'learner', $5, now(), now())`,
    [
      id,
      opts.name ?? `App Test ${id.slice(0, 6)}`,
      `p16-${id}@example.test`,
      opts.role ?? "USER",
      opts.isPreview ?? false,
    ],
  );
  return id;
}

test(
  "0081 migration & full application lifecycle: second open refused, exam, interview, atomic idempotent approval, suspension, and renewal/purge",
  { skip: !url },
  async () => {
    await withDb(async (client, { db, schema, service, pub, appStorage }) => {
      const createdUserIds: string[] = [];
      const createdCourseIds: string[] = [];

      try {
        const applicantId = await seedUser(client, { name: "Nadia Ben Youssef" });
        const adminId = await seedUser(client, { role: "SUPER_ADMIN", name: "Admin Verif" });
        const previewId = await seedUser(client, { name: "Preview User", isPreview: true });
        createdUserIds.push(applicantId, adminId, previewId);

        // 0. Preview account is refused
        const previewRes = await service.createApplicationDraft({
          userId: previewId,
          target: "AVS",
          path: "EQUIVALENCE",
          locale: "fr",
        });
        assert.equal(previewRes.ok, false);
        if (!previewRes.ok) assert.equal(previewRes.error, "PREVIEW_READ_ONLY");

        // 1. Create first open AVS application draft
        const draftRes = await service.createApplicationDraft({
          userId: applicantId,
          target: "AVS",
          path: "EQUIVALENCE",
          locale: "fr",
          cityFr: "Sfax",
          cityAr: "صفاقس",
          governorateFr: "Sfax",
          governorateAr: "صفاقس",
          equivalenceDiplomaTitle: "Licence en psychologie",
        });
        assert.equal(draftRes.ok, true);
        if (!draftRes.ok) return;
        const appId = draftRes.application.id;

        // 2. Second open application for same (user, target) is refused (service + DB partial unique index)
        const dupRes = await service.createApplicationDraft({
          userId: applicantId,
          target: "AVS",
          path: "EQUIVALENCE",
          locale: "fr",
        });
        assert.equal(dupRes.ok, false);
        if (!dupRes.ok) assert.equal(dupRes.error, "OPEN_APPLICATION_EXISTS");

        await assert.rejects(
          client.query(
            `insert into practitioner_application (id, user_id, target, path, status)
             values ($1, $2, 'AVS', 'EQUIVALENCE', 'SUBMITTED')`,
            [crypto.randomUUID(), applicantId],
          ),
          /practitioner_application_open_user_target_unique/,
        );

        // 3. Submit without diploma fails for EQUIVALENCE
        const noDocSubmit = await service.submitApplication({ userId: applicantId, applicationId: appId });
        assert.equal(noDocSubmit.ok, false);
        if (!noDocSubmit.ok) assert.equal(noDocSubmit.error, "DIPLOMA_DOCUMENT_REQUIRED");

        // 4. Upload invalid payload rejected by magic-byte sniffer
        const badUpload = await service.uploadApplicationDocument({
          userId: applicantId,
          applicationId: appId,
          type: "DIPLOMA",
          originalName: "fake.pdf",
          bytes: Buffer.from("<script>alert(1)</script>"),
        });
        assert.equal(badUpload.ok, false);
        if (!badUpload.ok) assert.equal(badUpload.error, "UNSUPPORTED_MEDIA_TYPE");

        // 5. Upload real PDF diploma & B3
        const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
        const diplomaUpload = await service.uploadApplicationDocument({
          userId: applicantId,
          applicationId: appId,
          type: "DIPLOMA",
          originalName: "diplome.pdf",
          bytes: pdfBytes,
        });
        assert.equal(diplomaUpload.ok, true);
        if (!diplomaUpload.ok) return;

        const futureB3 = new Date(Date.now() + 180 * 86_400_000);
        const b3Upload = await service.uploadApplicationDocument({
          userId: applicantId,
          applicationId: appId,
          type: "CRIMINAL_RECORD_B3",
          originalName: "b3.png",
          bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]),
          expiresAt: futureB3,
        });
        assert.equal(b3Upload.ok, true);
        if (!b3Upload.ok) return;

        // 6. Submit succeeds now
        const submitRes = await service.submitApplication({ userId: applicantId, applicationId: appId });
        assert.equal(submitRes.ok, true);
        const summary = await pub.getApplicationSummary(applicantId);
        assert.equal(summary?.applicationId, appId);
        assert.equal(summary?.status, "SUBMITTED");

        // 7. Admin opens document via audit-logged signed URL & accepts documents
        const openRes = await service.openApplicationDocumentAsAdmin({
          applicationId: appId,
          documentId: diplomaUpload.document.id,
          adminUserId: adminId,
          reason: "Contrôle authenticité diplôme",
        });
        assert.equal(openRes.ok, true);
        if (openRes.ok) {
          assert.match(openRes.signedUrl, /token=/);
        }

        const acc1 = await service.reviewApplicationDocument({
          applicationId: appId,
          documentId: diplomaUpload.document.id,
          adminUserId: adminId,
          decision: "ACCEPTED",
        });
        assert.equal(acc1.ok, true);
        const acc2 = await service.reviewApplicationDocument({
          applicationId: appId,
          documentId: b3Upload.document.id,
          adminUserId: adminId,
          decision: "ACCEPTED",
        });
        assert.equal(acc2.ok, true);

        const advExam = await service.advanceApplicationStep({
          applicationId: appId,
          toStatus: "EXAM",
          adminUserId: adminId,
        });
        assert.equal(advExam.ok, true);

        // 8. Seed a published course + learningAssessment + passing attempt for EQUIVALENCE exam
        const courseId = crypto.randomUUID();
        const assessmentId = crypto.randomUUID();
        const enrollmentId = crypto.randomUUID();
        const attemptId = crypto.randomUUID();
        createdCourseIds.push(courseId);

        await client.query(
          `insert into courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, price_millimes, objectives, published, created_at, updated_at)
           values ($1, $2, 'Cours Équivalence', 'دورة المعادلة', 'S', 'س', 'D', 'و', 'AVS', 'intermediate', 'online', 'Formateur', 60, 0, '[]'::jsonb, true, now(), now())`,
          [courseId, `eq-course-${courseId.slice(0, 8)}`],
        );
        await client.query(
          `insert into learning_assessment (id, course_id, title_fr, title_ar, passing_score, max_attempts, published, created_at, updated_at)
           values ($1, $2, 'Examen AVS', 'امتحان المرافق', 70, 3, true, now(), now())`,
          [assessmentId, courseId],
        );

        const assignRes = await service.assignEquivalenceExam({
          applicationId: appId,
          assessmentId,
          adminUserId: adminId,
        });
        assert.equal(assignRes.ok, true);

        // Verify enrollment was created and insert a passing GRADED attempt
        const [enrRow] = await db
          .select({ id: schema.enrollments.id })
          .from(schema.enrollments)
          .where(and(eq(schema.enrollments.userId, applicantId), eq(schema.enrollments.courseId, courseId)))
          .limit(1);
        assert.ok(enrRow, "assignEquivalenceExam must ensure enrollment exists");

        await client.query(
          `insert into learning_attempt (id, assessment_id, enrollment_id, user_id, attempt_number, status, started_at, expires_at, submitted_at, raw_points, max_points, percentage, passed)
           values ($1, $2, $3, $4, 1, 'GRADED', now() - interval '10 min', now() + interval '10 min', now(), 9, 10, 90, true)`,
          [attemptId, assessmentId, enrRow.id || enrollmentId, applicantId],
        );

        const syncRes = await service.checkAndSyncExamResult({
          applicationId: appId,
          actorUserId: adminId,
          isAdmin: true,
        });
        assert.equal(syncRes.ok, true);
        if (syncRes.ok) assert.equal(syncRes.passed, true);

        const advInterview = await service.advanceApplicationStep({
          applicationId: appId,
          toStatus: "INTERVIEW",
          adminUserId: adminId,
        });
        assert.equal(advInterview.ok, true);

        // 9. Record interview in practitioner_promotions
        const intRes = await service.scheduleOrRecordInterview({
          applicationId: appId,
          adminUserId: adminId,
          interviewStatus: "PASSED",
          scheduledAt: new Date(),
          videoUrl: "https://meet.jit.si/test-interview",
          score: 88,
          notes: "Très bonne posture professionnelle",
        });
        assert.equal(intRes.ok, true);

        // 10. Atomic approval with level 2 + idempotent re-approval
        const approve1 = await service.approveApplication({
          applicationId: appId,
          adminUserId: adminId,
          level: 2,
          reason: "Validé à l'unanimité",
        });
        assert.equal(approve1.ok, true);
        if (!approve1.ok) return;
        assert.equal(approve1.idempotent, false);

        // Verify persona activated
        const [personaRow] = await db
          .select()
          .from(schema.personaMembership)
          .where(and(eq(schema.personaMembership.userId, applicantId), eq(schema.personaMembership.persona, "AVS")))
          .limit(1);
        assert.equal(personaRow?.status, "ACTIVE");

        // Verify profile certified & visible
        const [profileRow] = await db
          .select()
          .from(schema.avsProfiles)
          .where(and(eq(schema.avsProfiles.userId, applicantId), eq(schema.avsProfiles.directoryType, "AVS")))
          .limit(1);
        assert.equal(profileRow?.certified, true);
        assert.equal(profileRow?.visible, true);
        assert.equal(profileRow?.verificationStatus, "CERTIFIED_ACTIVE");

        // Verify shared public contract
        const pubStatus = await pub.getPractitionerPublicStatus(applicantId);
        assert.equal(pubStatus.status, "ACTIVE");
        assert.equal(pubStatus.target, "AVS");
        assert.equal(pubStatus.level, 2);
        assert.equal(pubStatus.levelLabelFr, "Niveau 2 · Confirmé");

        // Idempotent re-approval does NOT create duplicate level rows
        const approve2 = await service.approveApplication({
          applicationId: appId,
          adminUserId: adminId,
          level: 2,
        });
        assert.equal(approve2.ok, true);
        if (approve2.ok) assert.equal(approve2.idempotent, true);

        const levelRows = await db
          .select()
          .from(schema.practitionerLevel)
          .where(eq(schema.practitionerLevel.userId, applicantId));
        assert.equal(levelRows.length, 1);

        // 11. Suspension hides profile, blocks persona, and returns existing bookings WITHOUT cancelling them
        const bookingId = crypto.randomUUID();
        await client.query(
          `insert into avs_booking_requests (id, avs_profile_id, parent_name, parent_email, parent_phone, child_name, need_description, requested_date, requested_time_slot, status, created_at, updated_at)
           values ($1, $2, 'Parent Test', 'p@example.test', '+21620000000', 'Enfant', 'Besoin', '2027-02-01', '09:00 - 1h', 'CONFIRMED', now(), now())`,
          [bookingId, profileRow!.id],
        );

        const suspendRes = await service.suspendPractitionerApproval({
          approvalId: approve1.approval!.id,
          adminUserId: adminId,
          reason: "Contrôle qualité temporaire",
        });
        assert.equal(suspendRes.ok, true);
        if (suspendRes.ok) {
          assert.equal(suspendRes.existingBookings.length, 1);
          assert.equal(suspendRes.existingBookings[0]?.id, bookingId);
        }

        const [afterSuspProfile] = await db
          .select({ visible: schema.avsProfiles.visible, verificationStatus: schema.avsProfiles.verificationStatus })
          .from(schema.avsProfiles)
          .where(eq(schema.avsProfiles.id, profileRow!.id));
        assert.equal(afterSuspProfile?.visible, false);
        assert.equal(afterSuspProfile?.verificationStatus, "SUSPENDED");

        const [afterSuspBooking] = await db
          .select({ status: schema.avsBookingRequests.status })
          .from(schema.avsBookingRequests)
          .where(eq(schema.avsBookingRequests.id, bookingId));
        assert.equal(afterSuspBooking?.status, "CONFIRMED", "Suspension must NOT auto-cancel existing bookings");

        // 12. Renewal reminders deduplication + expired B3 -> RENEWAL_DUE + storage purge
        await service.renewPractitionerApproval({
          approvalId: approve1.approval!.id,
          adminUserId: adminId,
          b3ExpiresAt: new Date("2026-12-01T00:00:00Z"),
        });

        const cronRun1 = await service.runPractitionerRenewalAndRetentionJob(new Date("2026-12-16T12:00:00Z"));
        assert.ok(cronRun1.movedToRenewalDue >= 1);
        assert.ok(cronRun1.remindersEnqueued >= 1);

        const [afterCronApproval] = await db
          .select({ status: schema.practitionerApproval.status })
          .from(schema.practitionerApproval)
          .where(eq(schema.practitionerApproval.id, approve1.approval!.id));
        assert.equal(afterCronApproval?.status, "RENEWAL_DUE");

        // Second cron run same day must NOT duplicate reminders for the same step
        const remindersBefore = await db
          .select()
          .from(schema.practitionerRenewalReminder)
          .where(eq(schema.practitionerRenewalReminder.approvalId, approve1.approval!.id));
        await service.runPractitionerRenewalAndRetentionJob(new Date("2026-12-16T18:00:00Z"));
        const remindersAfter = await db
          .select()
          .from(schema.practitionerRenewalReminder)
          .where(eq(schema.practitionerRenewalReminder.approvalId, approve1.approval!.id));
        assert.equal(remindersAfter.length, remindersBefore.length);

        // Verify expired B3 object was purged from storage
        await client.query(
          `update application_document set expires_at = '2026-12-01T00:00:00Z' where id = $1`,
          [b3Upload.document.id],
        );
        await service.runPractitionerRenewalAndRetentionJob(new Date("2026-12-16T19:00:00Z"));
        const [b3After] = await db
          .select()
          .from(schema.applicationDocument)
          .where(eq(schema.applicationDocument.id, b3Upload.document.id));
        assert.ok(b3After?.deletedFromStorageAt, "Expired B3 must be purged from storage");
        const storedBytes = await appStorage.getFullFileData(b3After!.objectKey);
        assert.equal(storedBytes, null, "Expired B3 bytes must be deleted from app_storage_files");
      } finally {
        for (const uid of createdUserIds) {
          await client.query(`delete from app_storage_files where object_key like 'practitioner-applications/%'`).catch(() => undefined);
          await client.query(`delete from "user" where id = $1`, [uid]).catch(() => undefined);
        }
        for (const cid of createdCourseIds) {
          await client.query(`delete from courses where id = $1`, [cid]).catch(() => undefined);
        }
      }
    });
  },
);

test(
  "Round 1: admin cannot act on own application (OWN_APPLICATION + audit log), second admin can approve, and approval mutations stay guarded",
  { skip: !url },
  async () => {
    await withDb(async (client, { db, schema, service }) => {
      const createdUserIds: string[] = [];
      const createdCourseIds: string[] = [];

      try {
        const selfAdminId = await seedUser(client, { role: "ADMIN", name: "Self Verif Admin" });
        const secondAdminId = await seedUser(client, { role: "ADMIN", name: "Second Verif Admin" });
        createdUserIds.push(selfAdminId, secondAdminId);

        const draft = await service.createApplicationDraft({
          userId: selfAdminId,
          target: "AVS",
          path: "EQUIVALENCE",
          locale: "fr",
          equivalenceDiplomaTitle: "Master Inclusion",
        });
        assert.equal(draft.ok, true);
        if (!draft.ok) return;
        const appId = draft.application.id;

        const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
        const docRes = await service.uploadApplicationDocument({
          userId: selfAdminId,
          applicationId: appId,
          type: "DIPLOMA",
          originalName: "diplome-self.pdf",
          bytes: pdfBytes,
        });
        assert.equal(docRes.ok, true);
        if (!docRes.ok) return;
        const docId = docRes.document.id;

        const sub = await service.submitApplication({ userId: selfAdminId, applicationId: appId });
        assert.equal(sub.ok, true);

        const courseId = crypto.randomUUID();
        const assessmentId = crypto.randomUUID();
        createdCourseIds.push(courseId);
        await client.query(
          `insert into courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, price_millimes, objectives, published, created_at, updated_at)
           values ($1, $2, 'Cours Self', 'دورة', 'S', 'س', 'D', 'و', 'AVS', 'intermediate', 'online', 'Formateur', 60, 0, '[]'::jsonb, true, now(), now())`,
          [courseId, `eq-self-${courseId.slice(0, 8)}`],
        );
        await client.query(
          `insert into learning_assessment (id, course_id, title_fr, title_ar, passing_score, max_attempts, published, created_at, updated_at)
           values ($1, $2, 'Examen Self', 'امتحان', 70, 3, true, now(), now())`,
          [assessmentId, courseId],
        );

        // Self admin tries every admin action on their own application -> all refused with OWN_APPLICATION
        const selfOpen = await service.openApplicationDocumentAsAdmin({
          applicationId: appId,
          documentId: docId,
          adminUserId: selfAdminId,
          reason: "Audit check",
        });
        assert.deepEqual(selfOpen, { ok: false, error: "OWN_APPLICATION" });

        const selfReview = await service.reviewApplicationDocument({
          applicationId: appId,
          documentId: docId,
          adminUserId: selfAdminId,
          decision: "ACCEPTED",
        });
        assert.deepEqual(selfReview, { ok: false, error: "OWN_APPLICATION" });

        const selfAdvance = await service.advanceApplicationStep({
          applicationId: appId,
          toStatus: "EXAM",
          adminUserId: selfAdminId,
        });
        assert.deepEqual(selfAdvance, { ok: false, error: "OWN_APPLICATION" });

        const selfAssign = await service.assignEquivalenceExam({
          applicationId: appId,
          assessmentId,
          adminUserId: selfAdminId,
        });
        assert.deepEqual(selfAssign, { ok: false, error: "OWN_APPLICATION" });

        const selfSync = await service.checkAndSyncExamResult({
          applicationId: appId,
          actorUserId: selfAdminId,
          isAdmin: true,
        });
        assert.deepEqual(selfSync, { ok: false, error: "OWN_APPLICATION" });

        const selfInterview = await service.scheduleOrRecordInterview({
          applicationId: appId,
          adminUserId: selfAdminId,
          interviewStatus: "PASSED",
          score: 99,
        });
        assert.deepEqual(selfInterview, { ok: false, error: "OWN_APPLICATION" });

        const selfApprove = await service.approveApplication({
          applicationId: appId,
          adminUserId: selfAdminId,
          level: 3,
        });
        assert.deepEqual(selfApprove, { ok: false, error: "OWN_APPLICATION" });

        const selfReject = await service.rejectApplication({
          applicationId: appId,
          adminUserId: selfAdminId,
          reason: "Attempt reject own",
        });
        assert.deepEqual(selfReject, { ok: false, error: "OWN_APPLICATION" });

        // Audit logs captured all refused attempts
        const deniedLogs = await db
          .select()
          .from(schema.auditLogs)
          .where(
            and(
              eq(schema.auditLogs.actorUserId, selfAdminId),
              eq(schema.auditLogs.action, "practitioner_application.self_action_denied"),
            ),
          );
        assert.ok(deniedLogs.length >= 8, `Expected >= 8 self_action_denied audit logs, got ${deniedLogs.length}`);

        // Another verification admin completes the full review & approves the application
        const otherDocAccept = await service.reviewApplicationDocument({
          applicationId: appId,
          documentId: docId,
          adminUserId: secondAdminId,
          decision: "ACCEPTED",
        });
        assert.equal(otherDocAccept.ok, true);

        const otherAdvExam = await service.advanceApplicationStep({
          applicationId: appId,
          toStatus: "EXAM",
          adminUserId: secondAdminId,
        });
        assert.equal(otherAdvExam.ok, true);

        const otherAssign = await service.assignEquivalenceExam({
          applicationId: appId,
          assessmentId,
          adminUserId: secondAdminId,
        });
        assert.equal(otherAssign.ok, true);

        const [enr] = await db
          .select({ id: schema.enrollments.id })
          .from(schema.enrollments)
          .where(and(eq(schema.enrollments.userId, selfAdminId), eq(schema.enrollments.courseId, courseId)))
          .limit(1);
        assert.ok(enr);

        await client.query(
          `insert into learning_attempt (id, assessment_id, enrollment_id, user_id, attempt_number, status, started_at, expires_at, submitted_at, raw_points, max_points, percentage, passed)
           values ($1, $2, $3, $4, 1, 'GRADED', now() - interval '10 min', now() + interval '10 min', now(), 10, 10, 100, true)`,
          [crypto.randomUUID(), assessmentId, enr.id, selfAdminId],
        );

        const otherAdvInt = await service.advanceApplicationStep({
          applicationId: appId,
          toStatus: "INTERVIEW",
          adminUserId: secondAdminId,
        });
        assert.equal(otherAdvInt.ok, true);

        const otherInt = await service.scheduleOrRecordInterview({
          applicationId: appId,
          adminUserId: secondAdminId,
          interviewStatus: "PASSED",
          score: 90,
        });
        assert.equal(otherInt.ok, true);

        const otherApprove = await service.approveApplication({
          applicationId: appId,
          adminUserId: secondAdminId,
          level: 2,
          reason: "Approved by peer admin",
        });
        assert.equal(otherApprove.ok, true);
        if (!otherApprove.ok || !otherApprove.approval) return;

        // Even after approval, self-admin cannot modify level, suspend, renew, or re-approve own
        const selfSetLevel = await service.updatePractitionerLevelAdmin({
          approvalId: otherApprove.approval.id,
          adminUserId: selfAdminId,
          level: 3,
          reason: "Self upgrade attempt",
        });
        assert.deepEqual(selfSetLevel, { ok: false, error: "OWN_APPLICATION" });

        const selfSuspend = await service.suspendPractitionerApproval({
          approvalId: otherApprove.approval.id,
          adminUserId: selfAdminId,
          reason: "Self suspend attempt",
        });
        assert.deepEqual(selfSuspend, { ok: false, error: "OWN_APPLICATION" });

        const selfRenew = await service.renewPractitionerApproval({
          approvalId: otherApprove.approval.id,
          adminUserId: selfAdminId,
        });
        assert.deepEqual(selfRenew, { ok: false, error: "OWN_APPLICATION" });
      } finally {
        await client.query(`delete from app_storage_files where object_key like 'practitioner-applications/%'`).catch(() => undefined);
        for (const uid of createdUserIds) {
          await client.query(`delete from "user" where id = $1`, [uid]).catch(() => undefined);
        }
        for (const cid of createdCourseIds) {
          await client.query(`delete from courses where id = $1`, [cid]).catch(() => undefined);
        }
      }
    });
  },
);

test(
  "Round 1: TRACK path enforces real Agent 15 track completion (no stub) and allows full review + approval once track_enrollment is COMPLETED",
  { skip: !url },
  async () => {
    await withDb(async (client, { service }) => {
      const createdUserIds: string[] = [];
      const createdTrackIds: string[] = [];

      try {
        const learnerId = await seedUser(client, { name: "Track Learner" });
        const adminId = await seedUser(client, { role: "SUPER_ADMIN", name: "Track Verifier" });
        createdUserIds.push(learnerId, adminId);

        const trackId = crypto.randomUUID();
        const enrollmentId = crypto.randomUUID();
        createdTrackIds.push(trackId);

        await client.query(
          `insert into track (id, slug, field, specialist_category, title_fr, title_ar, optional_courses_required_count, practical_hours_required, status, created_by, created_at, updated_at)
           values ($1, $2, 'AVS', null, 'Parcours AVS Certifiant', 'مسار المرافق', 0, 20, 'PUBLISHED', $3, now(), now())`,
          [trackId, `avs-track-${trackId.slice(0, 8)}`, adminId],
        );

        await client.query(
          `insert into track_enrollment (id, track_id, user_id, status, started_at, completed_at, updated_at)
           values ($1, $2, $3, 'ACTIVE', now() - interval '2 days', null, now())`,
          [enrollmentId, trackId, learnerId],
        );

        const draft = await service.createApplicationDraft({
          userId: learnerId,
          target: "AVS",
          path: "TRACK",
          locale: "fr",
        });
        assert.equal(draft.ok, true);
        if (!draft.ok) return;

        // Incomplete track -> real getTrackEligibility returns ineligible -> TRACK_NOT_COMPLETED
        const blockedSubmit = await service.submitApplication({
          userId: learnerId,
          applicationId: draft.application.id,
        });
        assert.equal(blockedSubmit.ok, false);
        if (!blockedSubmit.ok) assert.equal(blockedSubmit.error, "TRACK_NOT_COMPLETED");

        // Complete the track_enrollment
        await client.query(
          `update track_enrollment set status = 'COMPLETED', completed_at = now(), updated_at = now() where id = $1`,
          [enrollmentId],
        );

        const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
        const idDoc = await service.uploadApplicationDocument({
          userId: learnerId,
          applicationId: draft.application.id,
          type: "ID",
          originalName: "cin.pdf",
          bytes: pdfBytes,
        });
        assert.equal(idDoc.ok, true);
        if (!idDoc.ok) return;

        const submitOk = await service.submitApplication({
          userId: learnerId,
          applicationId: draft.application.id,
        });
        assert.equal(submitOk.ok, true);

        const reviewOk = await service.reviewApplicationDocument({
          applicationId: draft.application.id,
          documentId: idDoc.document.id,
          adminUserId: adminId,
          decision: "ACCEPTED",
        });
        assert.equal(reviewOk.ok, true);

        const advExam = await service.advanceApplicationStep({
          applicationId: draft.application.id,
          toStatus: "EXAM",
          adminUserId: adminId,
        });
        assert.equal(advExam.ok, true);
        if (advExam.ok) {
          assert.equal(advExam.application.examStatus, "PASSED");
          assert.equal(advExam.application.trackId, trackId);
        }

        const advInt = await service.advanceApplicationStep({
          applicationId: draft.application.id,
          toStatus: "INTERVIEW",
          adminUserId: adminId,
        });
        assert.equal(advInt.ok, true);

        const intOk = await service.scheduleOrRecordInterview({
          applicationId: draft.application.id,
          adminUserId: adminId,
          interviewStatus: "PASSED",
          score: 92,
        });
        assert.equal(intOk.ok, true);

        const approved = await service.approveApplication({
          applicationId: draft.application.id,
          adminUserId: adminId,
          level: 1,
          reason: "Track validated cleanly",
        });
        assert.equal(approved.ok, true);
      } finally {
        await client.query(`delete from app_storage_files where object_key like 'practitioner-applications/%'`).catch(() => undefined);
        for (const tid of createdTrackIds) {
          await client.query(`delete from track where id = $1`, [tid]).catch(() => undefined);
        }
        for (const uid of createdUserIds) {
          await client.query(`delete from "user" where id = $1`, [uid]).catch(() => undefined);
        }
      }
    });
  },
);

test.after(async () => {
  const { pool } = await import("@/server/db");
  await pool.end().catch(() => undefined);
});
