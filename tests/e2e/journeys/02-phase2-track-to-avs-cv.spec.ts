import "dotenv/config";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, test } from "@playwright/test";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  verifyIsolatedRunDatabaseOwnership,
} from "../fixtures/isolated-auth";
import {
  assertNoHorizontalOverflow,
  attachRuntimeErrorTracker,
  extractPracticalHoursUrlFromMailpit,
  saveJourneyShot,
} from "./helpers";

test.describe("Journey 02: Phase 2 track -> practical hours (Mailpit) -> exam -> TRACK & EQUIVALENCE applications -> Verification approval -> AVS space + public profile + public CV", () => {
  test("FR 1440 & AR 375: Track completion -> TRACK application -> approval Level 1 -> AVS space + Public Profile + Public CV, plus EQUIVALENCE application -> approval Level 2", async ({
    browser,
    baseURL,
  }, testInfo) => {
    test.skip(testInfo.project.name === "mobile-chromium", "Runs explicit 1440px FR and 375px AR contexts.");
    test.setTimeout(360_000);
    test.skip(!process.env.TEST_DATABASE_URL || !baseURL, "Requires TEST_DATABASE_URL and PLAYWRIGHT_BASE_URL.");

    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();

    const suffix = randomUUID().slice(0, 8);
    const trackSlug = `j02-avs-track-${suffix}`;
    const supervisorEmail = `j02-supervisor-${suffix}@anei.local`;
    const courseId = randomUUID();
    const assessmentId = randomUUID();
    const questionId = randomUUID();
    const optCorrect = randomUUID();
    const optWrong = randomUUID();
    const eqCourseId = randomUUID();
    const eqAssessmentId = randomUUID();
    const eqQuestionId = randomUUID();
    const eqOptCorrect = randomUUID();
    const eqOptWrong = randomUUID();
    let createdTrackId = "";

    const verifAdmin = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: "j02-verif",
      name: "Verif Admin J02",
    });
    const trackLearner = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "j02-track-ar",
      name: "هالة المرافق",
    });
    const eqLearner = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "j02-eq-fr",
      name: "Ines Equivalence",
    });

    const allUsers = [verifAdmin.userId, trackLearner.userId, eqLearner.userId];

    try {
      await verifyIsolatedRunDatabaseOwnership(db);

      // Ensure verifAdmin has VERIFICATION staff role & can approve applications
      await db.query(
        `INSERT INTO admin_staff_role (user_id, role, granted_at)
         VALUES ($1, 'VERIFICATION', now())
         ON CONFLICT (user_id, role) DO NOTHING`,
        [verifAdmin.userId],
      );

      // Seed Track course + completed enrollment + assessment
      await db.query(
        `INSERT INTO courses (
          id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
          category, level, mode, trainer_name, duration_minutes, price_millimes, published, featured, objectives, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,'Résumé','ملخص','Description','وصف','avs','beginner','online','ANEI',60,0,true,false,'{"fr":[],"ar":[]}'::jsonb,now(),now())`,
        [courseId, `j02-track-course-${suffix}`, `Module Parcours ${suffix}`, `وحدة المسار ${suffix}`],
      );
      await db.query(
        `INSERT INTO learning_assessment (
          id, course_id, module_id, title_fr, title_ar, instructions_fr, instructions_ar,
          time_limit_seconds, passing_score, max_attempts, published, reveal_answers_after_pass, created_at, updated_at
        ) VALUES ($1,$2,NULL,$3,$4,'Répondez.','أجب.',600,70,5,true,false,now(),now())`,
        [assessmentId, courseId, `Examen Parcours ${suffix}`, `امتحان المسار ${suffix}`],
      );
      await db.query(
        `INSERT INTO learning_question (id, assessment_id, prompt_fr, prompt_ar, type, position, points, created_at, updated_at)
         VALUES ($1,$2,'Posture AVS ?','ما هو دور المرافق؟','SINGLE_CHOICE',1,10,now(),now())`,
        [questionId, assessmentId],
      );
      await db.query(
        `INSERT INTO learning_question_option (id, question_id, text_fr, text_ar, position, is_correct)
         VALUES ($1,$3,'Soutenir l’autonomie','دعم استقلالية التلميذ',1,true),($2,$3,'Isoler l’élève','عزل التلميذ',2,false)`,
        [optCorrect, optWrong, questionId],
      );
      const trackEnrollId = randomUUID();
      await db.query(
        `INSERT INTO enrollments (id, user_id, course_id, status, progress_percent, source, enrolled_at, completed_at)
         VALUES ($1,$2,$3,'completed',100,'ADMIN',now(),now())`,
        [trackEnrollId, trackLearner.userId, courseId],
      );
      await db.query(
        `INSERT INTO learning_attempt (id, assessment_id, enrollment_id, user_id, attempt_number, status, started_at, expires_at, submitted_at, raw_points, max_points, percentage, passed)
         VALUES ($1,$2,$3,$4,1,'GRADED',now(),now() + interval '10 minutes',now(),10,10,95,true)`,
        [randomUUID(), assessmentId, trackEnrollId, trackLearner.userId],
      );

      // Seed Equivalence exam course + assessment
      await db.query(
        `INSERT INTO courses (
          id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
          category, level, mode, trainer_name, duration_minutes, price_millimes, published, featured, objectives, created_at, updated_at
        ) VALUES ($1,$2,'Examen Équivalence J02','امتحان معادلة J02','Résumé','ملخص','Description','وصف','AVS','intermediate','online','ANEI',45,0,true,false,'{"fr":[],"ar":[]}'::jsonb,now(),now())`,
        [eqCourseId, `j02-eq-course-${suffix}`],
      );
      await db.query(
        `INSERT INTO learning_assessment (id, course_id, title_fr, title_ar, passing_score, max_attempts, published, created_at, updated_at)
         VALUES ($1,$2,'Test Équivalence J02','اختبار المعادلة J02',70,3,true,now(),now())`,
        [eqAssessmentId, eqCourseId],
      );
      await db.query(
        `INSERT INTO learning_question (id, assessment_id, prompt_fr, prompt_ar, type, position, points, created_at, updated_at)
         VALUES ($1,$2,'Rôle AVS en inclusion ?','ما دور المرافق في الدمج؟','SINGLE_CHOICE',1,10,now(),now())`,
        [eqQuestionId, eqAssessmentId],
      );
      await db.query(
        `INSERT INTO learning_question_option (id, question_id, text_fr, text_ar, position, is_correct)
         VALUES ($1,$3,'Accompagnement scolaire inclusif','المرافقة المدرسية الدامجة',1,true),($2,$3,'Diagnostic médical','التشخيص الطبي',2,false)`,
        [eqOptCorrect, eqOptWrong, eqQuestionId],
      );

      // ---------------------------------------------------------------------
      // 1. Admin builds & publishes Track in FR (1440)
      // ---------------------------------------------------------------------
      const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const adminPage = await adminCtx.newPage();
      const adminTracker = attachRuntimeErrorTracker(adminPage);

      await signInWithIsolatedUser(adminPage, verifAdmin, "DemoAdmin!!2026", { locale: "fr" });
      await adminPage.goto("/fr/admin/tracks/new");
      await adminPage.getByLabel("Slug URL").fill(trackSlug);
      await adminPage.getByLabel("Titre (FR)").fill(`Parcours J02 AVS ${suffix}`);
      await adminPage.getByLabel("Titre (AR)").fill(`مسار مرافق التلميذ ${suffix}`);
      await adminPage.getByLabel("Résumé (FR)").fill("Parcours complet de certification AVS.");
      await adminPage.getByLabel("Résumé (AR)").fill("مسار متكامل للحصول على شهادة مرافق مدرسي.");
      await adminPage.getByLabel("Heures pratiques supervisées requises").fill("4");
      await adminPage.getByRole("button", { name: "Créer le parcours et continuer" }).click();
      await adminPage.waitForURL(/\/fr\/admin\/tracks\/[0-9a-f-]+$/, { timeout: 20_000 });
      createdTrackId = adminPage.url().split("/").pop()!;

      await adminPage.getByLabel("Ajouter une formation").selectOption(courseId);
      await adminPage.getByRole("button", { name: "Ajouter" }).click();
      await adminPage.getByRole("button", { name: "Enregistrer le programme" }).click();
      await expect(adminPage.getByText("Programme du parcours enregistré")).toBeVisible();

      await adminPage.getByLabel("Évaluation utilisée comme examen").selectOption(assessmentId);
      await adminPage.getByLabel("Note minimale (%)").fill("70");
      await adminPage.getByLabel("Tentatives max.").fill("3");
      await adminPage.getByLabel("Délai entre échecs (heures)").fill("0");
      await adminPage.getByRole("button", { name: "Enregistrer l’examen" }).click();
      await expect(adminPage.getByText("Examen final configuré")).toBeVisible();

      await adminPage.getByRole("button", { name: "Publier" }).click();
      await expect(adminPage.getByText("Parcours publié")).toBeVisible();
      await assertNoHorizontalOverflow(adminPage, "admin-track-publish-fr-1440");

      // ---------------------------------------------------------------------
      // 2. Learner follows Track in AR 375: enroll -> hours (Mailpit) -> exam -> TRACK application
      // ---------------------------------------------------------------------
      const trackCtx = await browser.newContext({ viewport: { width: 375, height: 812 } });
      const trackPage = await trackCtx.newPage();
      const trackTracker = attachRuntimeErrorTracker(trackPage);

      try {
        await signInWithIsolatedUser(trackPage, trackLearner, "DemoLearner!2026", { locale: "ar" });
        await trackPage.goto(`/ar/dashboard/parcours/${trackSlug}`);
        await expect(trackPage.locator("html")).toHaveAttribute("dir", "rtl");
        await assertNoHorizontalOverflow(trackPage, "track-detail-ar-375");

        const enrollPromise = trackPage.waitForResponse(
          (res) => res.url().includes("/enroll") && res.request().method() === "POST",
        );
        await trackPage.locator("#track-enroll-action").click();
        expect((await enrollPromise).ok()).toBe(true);
        await saveJourneyShot(trackPage, "j02-track-enrolled-ar-375.png");

        // Submit practical hours -> Mailpit link
        await trackPage.getByLabel("عدد الساعات (0.25 إلى 12)").fill("4");
        await trackPage.getByLabel("مكان التدريب / المؤسسة").fill("مدرسة النور الدامجة");
        await trackPage.getByLabel("اسم المشرف").fill("أ. كريم بن يوسف");
        await trackPage.getByLabel("البريد الإلكتروني للمشرف").fill(supervisorEmail);
        await trackPage.getByLabel("وصف المهام المنجزة").fill("مرافقة ميدانية للتلميذ داخل القسم.");

        const hoursPromise = trackPage.waitForResponse(
          (res) => res.url().includes("/practical-hours") && res.request().method() === "POST",
        );
        await trackPage.getByRole("button", { name: "إرسال للتأكيد" }).click();
        expect((await hoursPromise).ok()).toBe(true);

        // Supervisor opens confirmation link from Mailpit in unauthenticated context
        const confirmUrl = await extractPracticalHoursUrlFromMailpit(supervisorEmail);
        const supCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const supPage = await supCtx.newPage();
        try {
          await supPage.goto(confirmUrl.replace("/ar/heures-pratiques/confirmer", "/fr/heures-pratiques/confirmer"));
          const confirmBtn = supPage.getByRole("button", { name: /Confirmer ces heures/ });
          await expect(confirmBtn).toBeVisible({ timeout: 20_000 });
          await confirmBtn.click();
          await expect(supPage.locator("body")).toContainText(/Heures confirmées avec succès/);
          await saveJourneyShot(supPage, "j02-supervisor-confirm-fr-1440.png");
        } finally {
          await supCtx.close();
        }

        const hoursDb = await db.query<{ status: string }>(
          `SELECT ph.status
           FROM practical_hours_log ph
           JOIN track_enrollment te ON te.id = ph.enrollment_id
           WHERE te.user_id = $1
           ORDER BY ph.created_at DESC LIMIT 1`,
          [trackLearner.userId],
        );
        expect(hoursDb.rows[0]?.status).toBe("CONFIRMED");

        // Reload roadmap & pass final track exam
        await trackPage.reload();
        await trackPage.getByRole("link", { name: "بدء الامتحان النهائي" }).click();
        await trackPage.waitForURL(new RegExp(`/ar/dashboard/parcours/${trackSlug}/examen$`));
        await expect(trackPage.locator(".assessment-player-shell")).toBeVisible({ timeout: 20_000 });
        await trackPage.getByText("دعم استقلالية التلميذ").click();
        await trackPage.getByRole("button", { name: "إنهاء التقييم" }).click();
        await trackPage.getByRole("dialog").getByRole("button", { name: "إرسال التقييم" }).click();
        await expect(trackPage.locator(".assessment-result")).toContainText("100%");

        const trackEnrollDb = await db.query<{ status: string }>(
          `SELECT status FROM track_enrollment WHERE user_id = $1 AND track_id = $2`,
          [trackLearner.userId, createdTrackId],
        );
        expect(trackEnrollDb.rows[0]?.status).toBe("COMPLETED");

        // Apply via TRACK path on /ar/candidature
        await trackPage.goto("/ar/candidature");
        await trackPage.locator('input[name="target"][value="AVS"]').check();
        await trackPage.locator('input[name="path"][value="TRACK"]').check();
        await trackPage.locator("#app-city").fill("تونس");
        await trackPage.getByRole("button", { name: "إنشاء ملف الترشح" }).click();
        await expect(trackPage.getByText("تم إنشاء مسودة الترشح")).toBeVisible();

        const pdfBuffer = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n");
        await trackPage.locator('input[type="file"]').first().setInputFiles({
          name: "track-id.pdf",
          mimeType: "application/pdf",
          buffer: pdfBuffer,
        });
        await expect(trackPage.getByText("track-id.pdf")).toBeVisible();
        const submitTrackPromise = trackPage.waitForResponse(
          (res) => res.url().includes("/submit") && res.request().method() === "POST",
        );
        await trackPage.getByRole("button", { name: "تقديم طلبي" }).click();
        expect((await submitTrackPromise).ok()).toBe(true);
        await expect(trackPage.getByText("تم تقديم طلبكم بنجاح")).toBeVisible({ timeout: 15_000 });
        await assertNoHorizontalOverflow(trackPage, "candidature-track-ar-375");
        await saveJourneyShot(trackPage, "j02-candidature-track-ar-375.png");

        const trackAppDb = await db.query<{ id: string; path: string; status: string }>(
          `SELECT id, path, status FROM practitioner_application WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [trackLearner.userId],
        );
        expect(trackAppDb.rows[0]?.path).toBe("TRACK");
        expect(trackAppDb.rows[0]?.status).toBe("SUBMITTED");

        // -------------------------------------------------------------------
        // 3. EQUIVALENCE application in FR 1440
        // -------------------------------------------------------------------
        const eqCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const eqPage = await eqCtx.newPage();
        await signInWithIsolatedUser(eqPage, eqLearner, "DemoLearner!2026", { locale: "fr" });
        await eqPage.goto("/fr/candidature");
        await eqPage.locator('input[name="target"][value="AVS"]').check();
        await eqPage.locator('input[name="path"][value="EQUIVALENCE"]').check();
        await eqPage.locator("#app-city").fill("Sfax");
        await eqPage.locator("#eq-diploma").fill("Master Psychopédagogie");
        await eqPage.getByRole("button", { name: "Créer mon dossier" }).click();
        await expect(eqPage.getByText(/Brouillon créé/)).toBeVisible();

        await eqPage.locator('input[type="file"]').first().setInputFiles({
          name: "equivalence-diploma.pdf",
          mimeType: "application/pdf",
          buffer: pdfBuffer,
        });
        await expect(eqPage.getByText("equivalence-diploma.pdf")).toBeVisible();
        const submitAppPromise = eqPage.waitForResponse(
          (res) => res.url().includes("/submit") && res.request().method() === "POST",
        );
        await eqPage.getByRole("button", { name: "Soumettre ma candidature" }).click();
        expect((await submitAppPromise).ok()).toBe(true);
        await expect(eqPage.getByText(/Votre candidature a bien été soumise/)).toBeVisible({ timeout: 15_000 });
        await saveJourneyShot(eqPage, "j02-candidature-eq-fr-1440.png");

        // -------------------------------------------------------------------
        // 4. Verification Admin approves TRACK (Level 1) & EQUIVALENCE (Level 2)
        // -------------------------------------------------------------------
        await adminPage.goto("/fr/admin/verification");
        await expect(adminPage.locator("h1")).toBeVisible();

        // 4a. Approve TRACK learner (Level 1)
        await adminPage.getByRole("button", { name: new RegExp(trackLearner.name) }).click();
        let dialog = adminPage.getByRole("dialog");
        await expect(dialog).toBeVisible();
        await dialog.getByRole("button", { name: "Accepter" }).click();
        await expect(dialog.getByText("ACCEPTED", { exact: true })).toBeVisible({ timeout: 15_000 });
        await dialog.getByRole("button", { name: "Valider documents → Examen" }).click();
        await expect(dialog.locator("strong", { hasText: "EXAM" })).toBeVisible({ timeout: 15_000 });
        await dialog.getByRole("button", { name: "Passer à l’entretien" }).click();
        await expect(dialog.locator("strong", { hasText: "INTERVIEW" })).toBeVisible({ timeout: 15_000 });
        await dialog.getByLabel("Statut de l’entretien").selectOption("PASSED");
        await dialog.getByRole("button", { name: "Enregistrer l’entretien" }).click();
        await expect(dialog.locator("strong", { hasText: "DECISION" })).toBeVisible({ timeout: 15_000 });
        await dialog.getByLabel("Niveau attribué").selectOption("1");
        await dialog.getByRole("button", { name: "Approuver l’agrément" }).click();
        await expect(dialog.getByText(/Candidature approuvée/)).toBeVisible({ timeout: 15_000 });
        await dialog.getByRole("button", { name: "Fermer" }).click();

        // 4b. Review & approve EQUIVALENCE learner (Level 2)
        await adminPage.getByRole("button", { name: new RegExp(eqLearner.name) }).click();
        dialog = adminPage.getByRole("dialog");
        await expect(dialog).toBeVisible();
        await dialog.getByRole("button", { name: "Ouvrir (URL signée)" }).click();
        const signedLink = dialog.getByRole("link", { name: /Lien signé temporaire prêt/ });
        await expect(signedLink).toBeVisible();
        const signedHref = await signedLink.getAttribute("href");
        expect((await adminPage.request.get(signedHref!)).status()).toBe(200);

        await dialog.getByRole("button", { name: "Accepter" }).click();
        await expect(dialog.getByText("ACCEPTED", { exact: true })).toBeVisible({ timeout: 15_000 });
        await dialog.getByRole("button", { name: "Valider documents → Examen" }).click();
        await expect(dialog.locator("strong", { hasText: "EXAM" })).toBeVisible({ timeout: 15_000 });
        await dialog.getByLabel("Sélectionner un examen").selectOption(eqAssessmentId);
        await dialog.getByRole("button", { name: "Assigner l’examen" }).click();
        await expect(dialog.getByText("ASSIGNED", { exact: true })).toBeVisible({ timeout: 15_000 });

        // Equivalence learner takes the exam via real LMS API
        const origin = new URL(baseURL!).origin;
        const startRes = await eqPage.request.post(`/api/learning/assessments/${eqAssessmentId}/attempts`, {
          headers: { origin },
        });
        expect(startRes.status()).toBe(200);
        const attemptId = ((await startRes.json()) as { attempt: { id: string } }).attempt.id;
        const submitRes = await eqPage.request.post(`/api/learning/attempts/${attemptId}/submit`, {
          headers: { origin },
          data: { answers: [{ questionId: eqQuestionId, optionIds: [eqOptCorrect] }] },
        });
        expect(submitRes.status()).toBe(200);

        await dialog.getByRole("button", { name: "Vérifier résultat" }).click();
        await expect(dialog.getByText(/PASSED \(100%\)/)).toBeVisible({ timeout: 15_000 });
        await dialog.getByRole("button", { name: "Passer à l’entretien" }).click();
        await expect(dialog.locator("strong", { hasText: "INTERVIEW" })).toBeVisible({ timeout: 15_000 });
        await dialog.getByLabel("Statut de l’entretien").selectOption("PASSED");
        await dialog.getByRole("button", { name: "Enregistrer l’entretien" }).click();
        await expect(dialog.locator("strong", { hasText: "DECISION" })).toBeVisible({ timeout: 15_000 });
        await dialog.getByLabel("Niveau attribué").selectOption("2");
        await dialog.getByRole("button", { name: "Approuver l’agrément" }).click();
        await expect(dialog.getByText(/Candidature approuvée/)).toBeVisible({ timeout: 15_000 });
        await saveJourneyShot(adminPage, "j02-admin-verification-approved-fr-1440.png");
        await eqCtx.close();

        // Verify DB approvals & levels
        const levelRows = await db.query<{ user_id: string; level: number }>(
          `SELECT user_id, level FROM practitioner_level WHERE user_id = ANY($1::text[])`,
          [[trackLearner.userId, eqLearner.userId]],
        );
        expect(levelRows.rows.find((r) => r.user_id === trackLearner.userId)?.level).toBe(1);
        expect(levelRows.rows.find((r) => r.user_id === eqLearner.userId)?.level).toBe(2);

        const avsMemRows = await db.query<{ user_id: string; status: string }>(
          `SELECT user_id, status FROM persona_membership WHERE user_id = ANY($1::text[]) AND persona = 'AVS'`,
          [[trackLearner.userId, eqLearner.userId]],
        );
        expect(avsMemRows.rows.every((r) => r.status === "ACTIVE")).toBe(true);

        // -------------------------------------------------------------------
        // 5. Track Learner's AVS Space is active -> Public Profile & Public CV
        // -------------------------------------------------------------------
        await trackPage.goto("/ar/avs/espace");
        await expect(trackPage.locator("h1")).toBeVisible({ timeout: 15_000 });
        await assertNoHorizontalOverflow(trackPage, "avs-space-active-ar-375");
        await saveJourneyShot(trackPage, "j02-avs-space-active-ar-375.png");

        // Enable Public CV from AVS space
        const cvSlug = `hala-avs-${suffix}`;
        await trackPage.goto("/ar/avs/espace/cv-public");
        await trackPage.getByLabel(/تفعيل سيرتي العامة/).check();
        await trackPage.locator("#public-cv-slug").fill(cvSlug);
        await trackPage.locator("#cv-headline-fr").fill("AVS certifiée ANEI");
        await trackPage.locator("#cv-headline-ar").fill("مرافقة حياة مدرسية معتمدة");
        await trackPage.getByRole("button", { name: "حفظ التغييرات" }).click();
        await expect(trackPage.getByText("تم حفظ إعدادات سيرتك العامة بنجاح.")).toBeVisible();

        // Check Public Profile (/fr/avs/<slug> & /ar/avs/<slug>)
        const avsProfileRow = await db.query<{ slug: string }>(
          `SELECT slug FROM avs_profiles WHERE user_id = $1 LIMIT 1`,
          [trackLearner.userId],
        );
        const avsSlug = avsProfileRow.rows[0]?.slug;
        expect(avsSlug).toBeTruthy();

        const pubCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const pubPage = await pubCtx.newPage();
        try {
          await pubPage.goto(`/fr/avs/${avsSlug}`);
          await expect(pubPage.locator("h1")).toContainText(trackLearner.name);
          await assertNoHorizontalOverflow(pubPage, "avs-public-profile-fr-1440");
          await saveJourneyShot(pubPage, "j02-avs-public-profile-fr-1440.png");

          await pubPage.goto(`/fr/cv/${cvSlug}`);
          await expect(pubPage.getByRole("heading", { level: 1, name: trackLearner.name })).toBeVisible();
          await expect(pubPage.getByText("AVS certifiée ANEI", { exact: true })).toBeVisible();
          await assertNoHorizontalOverflow(pubPage, "public-cv-fr-1440");
          await saveJourneyShot(pubPage, "j02-public-cv-fr-1440.png");

          await pubPage.setViewportSize({ width: 375, height: 812 });
          await pubPage.goto(`/ar/cv/${cvSlug}`);
          await expect(pubPage.locator("html")).toHaveAttribute("dir", "rtl");
          await expect(pubPage.getByText("مرافقة حياة مدرسية معتمدة", { exact: true })).toBeVisible();
          await assertNoHorizontalOverflow(pubPage, "public-cv-ar-375");
          await saveJourneyShot(pubPage, "j02-public-cv-ar-375.png");
        } finally {
          await pubCtx.close();
        }

        expect(adminTracker.getErrors()).toEqual([]);
        expect(trackTracker.getErrors()).toEqual([]);
      } finally {
        await trackCtx.close();
        await adminCtx.close();
      }
    } finally {
      if (createdTrackId) {
        await db.query(`DELETE FROM track WHERE id = $1`, [createdTrackId]).catch(() => undefined);
      }
      await db.query(`DELETE FROM courses WHERE id = ANY($1::text[])`, [[courseId, eqCourseId]]).catch(() => undefined);
      await db
        .query(
          `DELETE FROM app_storage_files WHERE object_key IN (SELECT object_key FROM application_document WHERE user_id = ANY($1::text[]))`,
          [allUsers],
        )
        .catch(() => undefined);
      await db.query(`DELETE FROM avs_profiles WHERE user_id = ANY($1::text[])`, [allUsers]).catch(() => undefined);
      await db.query(`DELETE FROM points_ledger WHERE user_id = ANY($1::text[])`, [allUsers]).catch(() => undefined);
      await db.query(`DELETE FROM notifications WHERE user_id = ANY($1::text[])`, [allUsers]).catch(() => undefined);
      await verifAdmin.cleanup();
      await trackLearner.cleanup();
      await eqLearner.cleanup();
      await db.end();
    }
  });
});
