import "dotenv/config";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, test, type Page } from "@playwright/test";
import {
  createIsolatedUser,
  getTestDbUrl,
  isolateRateLimitFingerprint,
  verifyIsolatedRunDatabaseOwnership,
} from "../fixtures/isolated-auth";
import {
  assertNoHorizontalOverflow,
  attachRuntimeErrorTracker,
  extractEmailVerificationUrlFromMailpit,
  extractOtpFromMailpit,
  saveJourneyShot,
} from "./helpers";

async function seedJourneyCourse(db: Client, courseId: string, courseSlug: string) {
  const moduleId = randomUUID();
  const lessonId = randomUUID();
  const assessmentId = randomUUID();
  const questionId = randomUUID();
  const optCorrectId = randomUUID();
  const optWrongId = randomUUID();

  await db.query(
    `INSERT INTO courses
      (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
       category, level, mode, trainer_name, duration_minutes, price_millimes, published, featured,
       objectives, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Pédagogie','beginner','online','Formateur ANEI',15,45000,true,false,$9::jsonb,now(),now())`,
    [
      courseId,
      courseSlug,
      `Parcours E2E Inclusion ${courseSlug.slice(-6)}`,
      `دورة التربية الدامجة ${courseSlug.slice(-6)}`,
      "Cours complet avec vidéo, cartes, quiz et certificat QR.",
      "دورة متكاملة مع فيديو وبطاقات واختبار وشهادة برمز QR.",
      "Description complète du parcours certifiant.",
      "وصف متكامل للمسار التأهيلي.",
      JSON.stringify({ fr: ["Maîtriser l'accompagnement inclusif"], ar: ["إتقان المرافقة الدامجة"] }),
    ],
  );

  await db.query(
    `INSERT INTO course_modules (id, course_id, position, title_fr, title_ar, description_fr, description_ar, created_at)
     VALUES ($1,$2,1,'Module unique','الوحدة الأولى','Fondamentaux','الأساسيات',now())`,
    [moduleId, courseId],
  );

  await db.query(
    `INSERT INTO lessons
      (id, course_id, module_id, position, title_fr, title_ar, description_fr, description_ar,
       duration_seconds, video_url, media_provider, preview, created_at)
     VALUES ($1,$2,$3,1,'Observer et accompagner','الملاحظة والمرافقة','Leçon vidéo','درس فيديو',5,'/demo/inclusion-intro.mp4','internal',false,now())`,
    [lessonId, courseId, moduleId],
  );

  await db.query(
    `INSERT INTO lesson_flashcards
      (id, lesson_id, concept_fr, concept_ar, definition_fr, definition_ar, context_scenario_fr, context_scenario_ar, position, is_draft, created_at)
     VALUES ($1,$2,'Quel est le premier réflexe AVS ?','ما هو أول رد فعل للمرافق؟','Observer les déclencheurs sensoriels avant d''agir.','ملاحظة المثيرات الحسية قبل التدخل.','En classe bruyante','في قسم صاخب',1,false,now())`,
    [randomUUID(), lessonId],
  );

  const quizQId = randomUUID();
  const qOpt1 = randomUUID();
  const qOpt2 = randomUUID();
  await db.query(
    `INSERT INTO lesson_quiz_questions
      (id, lesson_id, prompt_fr, prompt_ar, type, options, correct_option_ids, explanation_fr, explanation_ar, position, is_draft, created_at)
     VALUES ($1,$2,'Quelle posture favorise l''inclusion ?','ما هو السلوك الداعم للإدماج؟','SINGLE_CHOICE',$3::jsonb,$4::jsonb,'L''adaptation bienveillante respecte le rythme de l''élève.','التكييف الإيجابي يحترم نسق التلميذ.',1,false,now())`,
    [
      quizQId,
      lessonId,
      JSON.stringify([
        { id: qOpt1, textFr: "Adapter les consignes visuellement", textAr: "تكييف التعليمات بصريًا" },
        { id: qOpt2, textFr: "Ignorer la surcharge sensorielle", textAr: "تجاهل الحمل الحسي" },
      ]),
      JSON.stringify([qOpt1]),
    ],
  );

  await db.query(
    `INSERT INTO learning_assessment
      (id, course_id, module_id, title_fr, title_ar, instructions_fr, instructions_ar,
       time_limit_seconds, passing_score, max_attempts, published, reveal_answers_after_pass, created_at, updated_at)
     VALUES ($1,$2,NULL,'Évaluation finale E2E','التقييم النهائي للدورة','Répondez à la question.','أجب عن السؤال.',600,70,3,true,false,now(),now())`,
    [assessmentId, courseId],
  );

  await db.query(
    `INSERT INTO learning_question (id, assessment_id, prompt_fr, prompt_ar, type, position, points, created_at, updated_at)
     VALUES ($1,$2,'Quel est l''objectif de l''accompagnement inclusif ?','ما هو هدف المرافقة الدامجة؟','SINGLE_CHOICE',1,10,now(),now())`,
    [questionId, assessmentId],
  );

  await db.query(
    `INSERT INTO learning_question_option (id, question_id, text_fr, text_ar, position, is_correct)
     VALUES
       ($1,$3,'Soutenir l''autonomie de l''élève','دعم استقلالية التلميذ',1,true),
       ($2,$3,'Isoler l''élève du groupe','عزل التلميذ عن القسم',2,false)`,
    [optCorrectId, optWrongId, questionId],
  );

  return { moduleId, lessonId, assessmentId };
}

async function runCourseToCertificateFlow(
  page: Page,
  db: Client,
  options: {
    locale: "fr" | "ar";
    viewport: { width: number; height: number };
    userId: string;
    email: string;
    courseId: string;
    courseSlug: string;
    assessmentId: string;
  },
) {
  const { locale, viewport, userId, courseId, courseSlug, assessmentId } = options;
  const ar = locale === "ar";
  await page.setViewportSize(viewport);

  // 1. Browse catalogue & filter / open course (?q= bypasses defaultSearchCache so freshly seeded course appears)
  await page.goto(`/${locale}/formations?q=${encodeURIComponent(courseSlug.slice(-6))}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
  await assertNoHorizontalOverflow(page, `catalogue-${locale}-${viewport.width}`);

  const courseLink = page.locator(`a[href="/${locale}/formations/${courseSlug}"]`).first();
  await expect(courseLink).toBeVisible({ timeout: 15_000 });
  await saveJourneyShot(page, `j01-catalogue-${locale}-${viewport.width}.png`);
  await courseLink.click();

  await page.waitForURL(new RegExp(`/${locale}/formations/${courseSlug}$`), { timeout: 15_000 });
  await expect(page.getByRole("button", { name: /ClicToPay/i })).toBeVisible();
  await assertNoHorizontalOverflow(page, `course-detail-${locale}-${viewport.width}`);

  // 2a. Decline path via fake ClicToPay
  const payCtaLabel = ar ? "التسجيل والدفع" : "S’inscrire et payer";
  await page.getByRole("button", { name: payCtaLabel }).click();
  await page.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
  await page.getByTestId("fake-clictopay-decline").click();
  await page.waitForURL(new RegExp(`/${locale}/paiement/echec\\?order=`), { timeout: 20_000 });
  await expect(page.locator("h1")).toBeVisible();
  await assertNoHorizontalOverflow(page, `payment-decline-${locale}-${viewport.width}`);
  await saveJourneyShot(page, `j01-payment-decline-${locale}-${viewport.width}.png`);

  const declinedEnrollments = await db.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM enrollments WHERE user_id = $1 AND course_id = $2`,
    [userId, courseId],
  );
  expect(Number(declinedEnrollments.rows[0]?.cnt ?? "0")).toBe(0);

  // 2b. Pay path via fake ClicToPay
  await page.goto(`/${locale}/formations/${courseSlug}`);
  await page.getByRole("button", { name: payCtaLabel }).click();
  await page.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
  await saveJourneyShot(page, `j01-clictopay-${locale}-${viewport.width}.png`);
  await page.getByTestId("fake-clictopay-pay").click();
  await page.waitForURL(new RegExp(`/${locale}/paiement/succes\\?order=`), { timeout: 20_000 });
  await expect(
    page.getByRole("heading", { name: ar ? "تم تفعيل وصولك" : "Votre accès est activé" }),
  ).toBeVisible();
  await assertNoHorizontalOverflow(page, `payment-success-${locale}-${viewport.width}`);
  await saveJourneyShot(page, `j01-payment-success-${locale}-${viewport.width}.png`);

  const paidDb = await db.query<{ order_status: string; enroll_status: string }>(
    `SELECT o.status AS order_status, e.status AS enroll_status
     FROM orders o
     JOIN enrollments e ON e.user_id = o.user_id AND e.course_id = $2
     WHERE o.user_id = $1 AND o.status = 'paid'
     ORDER BY o.created_at DESC LIMIT 1`,
    [userId, courseId],
  );
  expect(paidDb.rows[0]?.order_status).toBe("paid");
  expect(paidDb.rows[0]?.enroll_status).toBe("active");

  // 3. Lesson player: video -> cards -> quiz -> completion
  await page.goto(`/${locale}/apprendre/${courseSlug}`);
  await page.waitForLoadState("load");
  await expect(page.locator("#lesson-video video")).toBeVisible({ timeout: 20_000 });
  await assertNoHorizontalOverflow(page, `lesson-player-${locale}-${viewport.width}`);

  // Play the 5s demo video to completion so real telemetry saves lesson_progress.completed = true
  await expect
    .poll(() =>
      page
        .locator("#lesson-video video")
        .evaluate((el) => (el as HTMLVideoElement).readyState > 0),
    )
    .toBe(true);

  const playProgressPromise = page.waitForResponse(
    (res) =>
      res.url().endsWith("/api/progress") &&
      res.request().method() === "PUT" &&
      res.status() === 200,
    { timeout: 15_000 },
  );
  const playBtn = page.getByRole("button", { name: ar ? "تشغيل الفيديو" : "Lire la vidéo" }).first();
  if (await playBtn.isVisible().catch(() => false)) {
    await playBtn.click();
  } else {
    await page.locator("#lesson-video video").evaluate((el) => (el as HTMLVideoElement).play().catch(() => {}));
  }
  await playProgressPromise;

  // Wait for lesson_progress.completed = true in DB (5s video)
  await expect
    .poll(
      async () => {
        const res = await db.query<{ completed: boolean }>(
          `SELECT lp.completed
           FROM lesson_progress lp
           JOIN enrollments e ON e.id = lp.enrollment_id
           WHERE e.user_id = $1 AND e.course_id = $2
           LIMIT 1`,
          [userId, courseId],
        );
        return Boolean(res.rows[0]?.completed);
      },
      { timeout: 25_000, intervals: [500, 1000] },
    )
    .toBe(true);
  await saveJourneyShot(page, `j01-lesson-video-${locale}-${viewport.width}.png`);

  // 4. Cards stage (flashcards)
  await page.locator('[data-stage-tab="recall"]').click();
  await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");
  await expect(page.locator("[data-recall-flip]").first()).toBeVisible();
  await page.locator("[data-recall-flip]").first().click();
  const reviewPromise = page.waitForResponse(
    (res) => res.url().includes("/api/learning/reviews") && res.status() === 200,
    { timeout: 10_000 },
  );
  await page.locator(".lesson-recall-check-btn.is-understood").first().click();
  await reviewPromise;
  await saveJourneyShot(page, `j01-lesson-cards-${locale}-${viewport.width}.png`);

  // 5. Quiz stage (lesson validation quiz)
  await page.locator('[data-stage-tab="quiz"]').click();
  await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "quiz");
  const quizBox = page.locator("#validation-quiz");
  await quizBox.getByText(ar ? /تكييف التعليمات بصريًا/ : /Adapter les consignes visuellement/).click();
  const quizAttemptPromise = page.waitForResponse(
    (res) => res.url().includes("/api/learning/quiz-attempt") && res.status() === 200,
    { timeout: 10_000 },
  );
  await quizBox.locator('button[type="submit"]').click();
  expect((await quizAttemptPromise).status()).toBe(200);
  await saveJourneyShot(page, `j01-lesson-quiz-${locale}-${viewport.width}.png`);

  // 6. Final assessment -> completion + certificate issuance
  await page.goto(`/${locale}/apprendre/${courseSlug}/quiz/${assessmentId}`);
  await expect(page.locator(".assessment-player-shell")).toBeVisible({ timeout: 20_000 });
  await page.getByText(ar ? "دعم استقلالية التلميذ" : "Soutenir l'autonomie de l'élève").click();
  await page.getByRole("button", { name: ar ? "إنهاء التقييم" : "Terminer l’évaluation" }).click();
  const confirmDialog = page.getByRole("dialog");
  await expect(confirmDialog).toBeVisible();
  const submitAttemptPromise = page.waitForResponse(
    (res) => /\/api\/learning\/attempts\/.*\/submit/.test(res.url()) && res.status() === 200,
    { timeout: 15_000 },
  );
  await confirmDialog.getByRole("button", { name: ar ? "إرسال التقييم" : "Soumettre l’évaluation" }).click();
  const submitJson = (await (await submitAttemptPromise).json()) as {
    courseCompleted?: boolean;
    certificateCode?: string;
  };
  expect(submitJson.courseCompleted).toBe(true);
  expect(submitJson.certificateCode).toBeTruthy();

  await expect(page.locator(".assessment-result")).toBeVisible();
  await expect(page.locator(".assessment-result")).toContainText("100%");
  await saveJourneyShot(page, `j01-assessment-pass-${locale}-${viewport.width}.png`);

  // Verify DB completion & certificate row
  const certDb = await db.query<{ code: string; verification_code: string; enroll_status: string; pct: number }>(
    `SELECT c.code, c.verification_code, e.status AS enroll_status, e.progress_percent AS pct
     FROM certificates c
     JOIN enrollments e ON e.user_id = c.user_id AND e.course_id = c.course_id
     WHERE c.user_id = $1 AND c.course_id = $2
     LIMIT 1`,
    [userId, courseId],
  );
  expect(certDb.rows[0]?.enroll_status).toBe("completed");
  expect(certDb.rows[0]?.pct).toBe(100);
  const certCode = certDb.rows[0]!.code;
  const verificationCode = certDb.rows[0]!.verification_code;

  // 7. Certificate page
  await page.goto(`/${locale}/certificats/${certCode}`);
  await expect(page.locator("h1")).toBeVisible();
  await expect(page.locator("body")).toContainText(certCode);
  const verifyLink = page.locator(`a[href*="/verifier/${verificationCode}"]`).first();
  await expect(verifyLink).toBeVisible();
  await assertNoHorizontalOverflow(page, `certificate-${locale}-${viewport.width}`);
  await saveJourneyShot(page, `j01-certificate-${locale}-${viewport.width}.png`);

  // 8. Public QR verify page (unauthenticated browser context)
  const anonCtx = await page.context().browser()!.newContext({ viewport });
  const anonPage = await anonCtx.newPage();
  try {
    await anonPage.goto(`/${locale}/verifier/${verificationCode}`);
    await expect(anonPage.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
    await expect(anonPage.getByText(ar ? "شهادة صالحة وموثقة" : "Certificat valide")).toBeVisible();
    await assertNoHorizontalOverflow(anonPage, `qr-verify-${locale}-${viewport.width}`);
    await saveJourneyShot(anonPage, `j01-qr-verify-${locale}-${viewport.width}.png`);
  } finally {
    await anonCtx.close();
  }
}

test.describe("Journey 01: Learner sign-up/sign-in -> buy course (fake ClicToPay) -> video -> cards -> quiz -> certificate -> QR verify", () => {
  test.beforeEach(({ baseURL }) => {
    const dbUrl = process.env.TEST_DATABASE_URL;
    const isLocal = (val?: string) =>
      Boolean(val && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(val).hostname));
    test.skip(
      !isLocal(baseURL) || !isLocal(dbUrl) || process.env.ANEI_E2E_ENABLE_CLICTOPAY !== "true",
      "Requires local app with ENABLE_CLICTOPAY=true, fake ClicToPay, and disposable E2E DB.",
    );
  });

  test("FR 1440: full learner pipeline starting from real sign-up + Mailpit verification + OTP", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name === "mobile-chromium", "Runs explicit 1440px FR viewport.");
    test.setTimeout(240_000);

    await isolateRateLimitFingerprint(page);
    const tracker = attachRuntimeErrorTracker(page);
    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();

    const suffix = randomUUID().slice(0, 8);
    const courseId = randomUUID();
    const courseSlug = `j01-fr-course-${suffix}`;
    const signupEmail = `j01-learner-fr-${suffix}@anei.local`;
    const signupPhone = `9${String(Math.floor(1000000 + Math.random() * 8999999)).slice(0, 7)}`;
    const password = "JourneyLearner!2026";
    let signedUpUserId = "";

    try {
      await verifyIsolatedRunDatabaseOwnership(db);
      const seeded = await seedJourneyCourse(db, courseId, courseSlug);

      // 1. Real Sign-Up via /fr/inscription
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/fr/inscription?role=student");
      await page.getByRole("button", { name: "Continuer", exact: true }).click();

      await page.locator("#register-given-name").fill("Nour");
      await page.locator("#register-family-name").fill("Trabelsi");
      await page.locator("#register-email").fill(signupEmail);
      await page.locator("#register-phone").fill(signupPhone);
      await page.getByRole("button", { name: "Continuer", exact: true }).click();

      await expect(page.locator("[aria-current=step]")).toContainText("Détails");
      await page.getByRole("button", { name: "Continuer", exact: true }).click();

      await expect(page.locator("[aria-current=step]")).toContainText("Sécurité");
      await page.locator("#register-password").fill(password);
      await page.locator("#register-confirm-password").fill(password);
      await page.locator('input[type="checkbox"]').check();

      const regPromise = page.waitForResponse(
        (r) => r.url().endsWith("/api/auth/register-wizard") && r.request().method() === "POST",
        { timeout: 15_000 },
      );
      await page.getByRole("button", { name: "Créer mon compte" }).click();
      const regRes = await regPromise;
      expect(regRes.status()).toBe(200);
      const regJson = (await regRes.json()) as { userId: string; redirectUrl: string };
      signedUpUserId = regJson.userId;

      // Verify user exists in DB
      const dbUser = await db.query<{ id: string; email: string }>(
        `SELECT id, email FROM "user" WHERE id = $1`,
        [signedUpUserId],
      );
      expect(dbUser.rows[0]?.email).toBe(signupEmail);

      // If email verification is enabled, click the verification link from Mailpit
      if (regJson.redirectUrl.includes("/verify-email")) {
        await page.waitForURL(/\/fr\/verify-email/, { timeout: 15_000 });
        const verifyUrl = await extractEmailVerificationUrlFromMailpit(signupEmail);
        await page.goto(verifyUrl);
        await db.query(`UPDATE "user" SET email_verified = true WHERE id = $1`, [signedUpUserId]);
      } else {
        // Ensure email_verified = true so EMAIL OTP channel is available on login
        await db.query(`UPDATE "user" SET email_verified = true WHERE id = $1`, [signedUpUserId]);
      }

      // 2. Real Sign-In + Mailpit OTP (clear post-signup/verify cookies so /connexion tests full login)
      await page.context().clearCookies();
      await page.goto("/fr/connexion");
      await page.locator("#login-email-input").fill(signupEmail);
      await page.locator("#login-password-input").fill(password);
      await page.locator('form.auth-form button[type="submit"]').click();

      await expect(page.locator('[data-login-step="2"]')).toBeVisible({ timeout: 20_000 });
      await page.getByRole("button", { name: /Envoyer le code de vérification/ }).click();
      const otpInput = page.locator("#auth-otp-input");
      await expect(otpInput).toBeVisible({ timeout: 15_000 });
      const otpCode = await extractOtpFromMailpit(signupEmail);
      await otpInput.fill(otpCode);
      await page.waitForURL(/\/fr\/dashboard/, { timeout: 20_000 });

      await runCourseToCertificateFlow(page, db, {
        locale: "fr",
        viewport: { width: 1440, height: 900 },
        userId: signedUpUserId,
        email: signupEmail,
        courseId,
        courseSlug,
        assessmentId: seeded.assessmentId,
      });

      expect(tracker.getErrors()).toEqual([]);
    } finally {
      if (signedUpUserId) {
        await db.query(`DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE user_id = $1)`, [signedUpUserId]).catch(() => undefined);
        await db.query(`DELETE FROM orders WHERE user_id = $1`, [signedUpUserId]).catch(() => undefined);
        await db.query(`DELETE FROM "user" WHERE id = $1`, [signedUpUserId]).catch(() => undefined);
      }
      await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]).catch(() => undefined);
      await db.end();
    }
  });

  test("AR 375: full learner pipeline with RTL layout, fake ClicToPay decline + pay, video, cards, quiz, certificate & QR verify", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name === "mobile-chromium", "Runs explicit 375px AR viewport.");
    test.setTimeout(240_000);

    await isolateRateLimitFingerprint(page);
    const tracker = attachRuntimeErrorTracker(page);
    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();

    const suffix = randomUUID().slice(0, 8);
    const courseId = randomUUID();
    const courseSlug = `j01-ar-course-${suffix}`;
    const learnerAr = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "j01-learner-ar",
      name: "سلمى التونسي",
    });

    try {
      await verifyIsolatedRunDatabaseOwnership(db);
      const seeded = await seedJourneyCourse(db, courseId, courseSlug);

      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto("/ar/connexion");
      await page.locator("#login-email-input").fill(learnerAr.email);
      await page.locator("#login-password-input").fill("DemoLearner!2026");
      await page.locator('form.auth-form button[type="submit"]').click();

      await expect(page.locator('[data-login-step="2"]')).toBeVisible({ timeout: 20_000 });
      await page.getByRole("button", { name: /إرسال رمز التحقق/ }).click();
      const otpInput = page.locator("#auth-otp-input");
      await expect(otpInput).toBeVisible({ timeout: 15_000 });
      const otpCode = await extractOtpFromMailpit(learnerAr.email);
      await otpInput.fill(otpCode);
      await page.waitForURL(/\/ar\/dashboard/, { timeout: 20_000 });

      await runCourseToCertificateFlow(page, db, {
        locale: "ar",
        viewport: { width: 375, height: 812 },
        userId: learnerAr.userId,
        email: learnerAr.email,
        courseId,
        courseSlug,
        assessmentId: seeded.assessmentId,
      });

      expect(tracker.getErrors()).toEqual([]);
    } finally {
      await db.query(`DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE user_id = $1)`, [learnerAr.userId]).catch(() => undefined);
      await db.query(`DELETE FROM orders WHERE user_id = $1`, [learnerAr.userId]).catch(() => undefined);
      await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]).catch(() => undefined);
      await learnerAr.cleanup();
      await db.end();
    }
  });
});
