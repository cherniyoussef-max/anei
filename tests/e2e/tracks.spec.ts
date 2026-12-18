import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Client } from "pg";
import { expect, test, type Page } from "@playwright/test";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  verifyIsolatedRunDatabaseOwnership,
} from "./fixtures/isolated-auth";
import { reportScreenshotDir } from "./fixtures/report-dir";

const REPORT_SCREENSHOT_DIR = reportScreenshotDir("15-tracks");
const MAILPIT_URL = process.env.ANEI_MAILPIT_URL?.trim() || process.env.MAILPIT_URL?.trim() || "http://127.0.0.1:8025";

async function saveShot(page: Page, filename: string) {
  const dir = process.env.ANEI_QA_SCREENSHOT_DIR?.trim() || REPORT_SCREENSHOT_DIR;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, filename), fullPage: false });
}

async function assertNoHorizontalOverflow(page: Page) {
  await expect
    .poll(
      () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      { timeout: 5_000 },
    )
    .toBe(true);
}

async function waitForMailpitMessageUrl(recipientEmail: string): Promise<string> {
  let foundUrl: string | null = null;
  await expect
    .poll(
      async () => {
        const res = await fetch(`${MAILPIT_URL}/api/v1/messages`);
        if (!res.ok) return false;
        const data = (await res.json()) as {
          messages?: Array<{ ID: string; To?: Array<{ Address: string }> }>;
        };
        const match = data.messages?.find((m) =>
          m.To?.some((t) => t.Address.toLowerCase() === recipientEmail.toLowerCase()),
        );
        if (!match) return false;
        const detailRes = await fetch(`${MAILPIT_URL}/api/v1/message/${match.ID}`);
        if (!detailRes.ok) return false;
        const detail = (await detailRes.json()) as { Text?: string; HTML?: string };
        const combined = `${detail.Text ?? ""}\n${detail.HTML ?? ""}`;
        const urlMatch = combined.match(
          /https?:\/\/[^\s"'<>]+\/heures-pratiques\/confirmer\?token=[A-Za-z0-9_-]+/,
        );
        if (urlMatch) {
          foundUrl = urlMatch[0].replaceAll("&amp;", "&");
          return true;
        }
        return false;
      },
      { timeout: 20_000, intervals: [500, 1000] },
    )
    .toBe(true);

  if (!foundUrl) throw new Error(`Confirmation URL not found in Mailpit for ${recipientEmail}`);
  return foundUrl;
}

test("Tracks E2E: admin builds & publishes track (FR 1440), learner completes roadmap in AR 375 via Mailpit supervisor confirm & track exam", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    testInfo.project.name === "mobile-chromium",
    "Runs explicit 1440px, 768px, 1024px, 1280px, and 375px viewports in one lifecycle.",
  );
  test.setTimeout(240_000);

  const consoleErrors: string[] = [];
  page.on("pageerror", (err) => consoleErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  const adminUser = await createIsolatedUser({
    templateEmail: "admin@anei.local",
    prefix: "qa-tracks-admin",
    name: "QA Tracks Admin",
  });
  const learnerUser = await createIsolatedUser({
    templateEmail: "learner@anei.local",
    prefix: "qa-tracks-learner",
    name: "آمال المنصوري",
  });

  const uniqueSuffix = crypto.randomUUID().slice(0, 8);
  const trackSlug = `e2e-avs-${uniqueSuffix}`;
  const supervisorEmail = `supervisor-${uniqueSuffix}@anei.local`;
  const courseId = crypto.randomUUID();
  const assessmentId = crypto.randomUUID();
  const questionId = crypto.randomUUID();
  const correctOptionId = crypto.randomUUID();
  const wrongOptionId1 = crypto.randomUUID();
  const wrongOptionId2 = crypto.randomUUID();
  let createdTrackId = "";

  const db = new Client({ connectionString: getTestDbUrl() });
  await db.connect();

  try {
    await verifyIsolatedRunDatabaseOwnership(db);

    // Seed a published course, its final assessment (for track exam), and mark course completed for learnerUser
    await db.query(
      `INSERT INTO courses (
        id, slug, title_fr, title_ar, summary_fr, summary_ar,
        description_fr, description_ar, category, level, mode, trainer_name,
        duration_minutes, price_millimes, published, featured, objectives, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, 'Résumé FR', 'ملخص عربي', 'Desc FR', 'وصف عربي', 'avs', 'beginner', 'online', 'ANEI', 90, 0, true, false, '{"fr":[],"ar":[]}'::jsonb, now(), now())`,
      [
        courseId,
        `e2e-track-course-${uniqueSuffix}`,
        `Fondamentaux AVS ${uniqueSuffix}`,
        `أساسيات المرافقة ${uniqueSuffix}`,
      ],
    );

    await db.query(
      `INSERT INTO learning_assessment (
        id, course_id, module_id, title_fr, title_ar, instructions_fr, instructions_ar,
        time_limit_seconds, passing_score, max_attempts, published, reveal_answers_after_pass, created_at, updated_at
      ) VALUES ($1, $2, NULL, $3, $4, 'Répondez aux questions.', 'أجب عن الأسئلة.', 900, 70, 5, true, false, now(), now())`,
      [
        assessmentId,
        courseId,
        `Examen final parcours ${uniqueSuffix}`,
        `الامتحان النهائي للمسار ${uniqueSuffix}`,
      ],
    );

    await db.query(
      `INSERT INTO learning_question (id, assessment_id, prompt_fr, prompt_ar, type, position, points, created_at, updated_at)
       VALUES ($1, $2, 'Quelle posture adopte un AVS en classe inclusive ?', 'ما هو الموقف المهني لمرافق التلميذ في القسم الدامج؟', 'SINGLE_CHOICE', 1, 10, now(), now())`,
      [questionId, assessmentId],
    );

    await db.query(
      `INSERT INTO learning_question_option (id, question_id, text_fr, text_ar, position, is_correct) VALUES
       ($1, $4, 'Favoriser l’autonomie de l’élève', 'تعزيز استقلالية التلميذ', 1, true),
       ($2, $4, 'Faire le travail à la place de l’élève', 'إنجاز العمل بدلاً من التلميذ', 2, false),
       ($3, $4, 'Isoler l’élève du groupe', 'عزل التلميذ عن القسم', 3, false)`,
      [correctOptionId, wrongOptionId1, wrongOptionId2, questionId],
    );

    const enrollmentId = crypto.randomUUID();
    await db.query(
      `INSERT INTO enrollments (id, user_id, course_id, status, progress_percent, source, enrolled_at, completed_at)
       VALUES ($1, $2, $3, 'completed', 100, 'ADMIN', now(), now())`,
      [enrollmentId, learnerUser.userId, courseId],
    );
    await db.query(
      `INSERT INTO learning_attempt (
        id, assessment_id, enrollment_id, user_id, attempt_number, status,
        started_at, expires_at, submitted_at, raw_points, max_points, percentage, passed
      ) VALUES ($1, $2, $3, $4, 1, 'GRADED', now(), now() + interval '10 minutes', now(), 10, 10, 90, true)`,
      [crypto.randomUUID(), assessmentId, enrollmentId, learnerUser.userId],
    );

    // -----------------------------------------------------------------------
    // 1. Admin creates and publishes track in FR (1440px desktop)
    // -----------------------------------------------------------------------
    await signInWithIsolatedUser(page, adminUser, "DemoAdmin!!2026", { locale: "fr" });
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto("/fr/admin/tracks/new");
    await page.waitForLoadState("load");
    await expect(page.locator("h1")).toContainText("Nouveau parcours");
    await assertNoHorizontalOverflow(page);

    await page.getByLabel("Slug URL").fill(trackSlug);
    await page.getByLabel("Titre (FR)").fill(`Parcours Certifiant AVS ${uniqueSuffix}`);
    await page.getByLabel("Titre (AR)").fill(`المسار التأهيلي لمرافق التلميذ ${uniqueSuffix}`);
    await page
      .getByLabel("Résumé (FR)")
      .fill("Parcours structuré menant à la certification d'Accompagnant de Vie Scolaire.");
    await page
      .getByLabel("Résumé (AR)")
      .fill("مسار تأهيلي متكامل للحصول على شهادة مرافق الحياة المدرسية.");
    await page.getByLabel("Heures pratiques supervisées requises").fill("4");

    await page.getByRole("button", { name: "Créer le parcours et continuer" }).click();
    await page.waitForURL(/\/fr\/admin\/tracks\/[0-9a-f-]+$/, { timeout: 15_000 });
    createdTrackId = page.url().split("/").pop()!;

    // Add required course & save
    await page.getByLabel("Ajouter une formation").selectOption(courseId);
    await page.getByRole("button", { name: "Ajouter" }).click();
    await page.getByRole("button", { name: "Enregistrer le programme" }).click();
    await expect(page.getByText("Programme du parcours enregistré")).toBeVisible();

    // Configure final track exam & save
    await page.getByLabel("Évaluation utilisée comme examen").selectOption(assessmentId);
    await page.getByLabel("Note minimale (%)").fill("75");
    await page.getByLabel("Tentatives max.").fill("3");
    await page.getByLabel("Délai entre échecs (heures)").fill("0");
    await page.getByRole("button", { name: "Enregistrer l’examen" }).click();
    await expect(page.getByText("Examen final configuré")).toBeVisible();

    // Publish
    await page.getByRole("button", { name: "Publier" }).click();
    await expect(page.getByText("Parcours publié")).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await saveShot(page, "admin-track-builder-fr-1440.png");

    // Check admin tracks list
    await page.goto("/fr/admin/tracks");
    await expect(page.locator("body")).toContainText(`Parcours Certifiant AVS ${uniqueSuffix}`);
    await assertNoHorizontalOverflow(page);
    await saveShot(page, "admin-tracks-list-fr-1440.png");

    // Check admin builder in AR at 375px as well
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/ar/admin/tracks/${createdTrackId}`);
    await page.waitForLoadState("load");
    await assertNoHorizontalOverflow(page);
    await saveShot(page, "admin-track-builder-ar-375.png");

    // -----------------------------------------------------------------------
    // 2. Learner follows track in AR at 375px
    // -----------------------------------------------------------------------
    const learnerContext = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const learnerPage = await learnerContext.newPage();
    learnerPage.on("pageerror", (err) => consoleErrors.push(err.message));
    learnerPage.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    try {
      await signInWithIsolatedUser(learnerPage, learnerUser, "DemoLearner!2026", { locale: "ar" });
      await learnerPage.setViewportSize({ width: 375, height: 812 });

      // Dashboard roadmap card
      await learnerPage.goto("/ar/dashboard");
      await learnerPage.waitForLoadState("load");
      const roadmapHeading = learnerPage.locator("#dashboard-track-roadmap-heading");
      await expect(roadmapHeading).toBeVisible({ timeout: 20_000 });
      await roadmapHeading.scrollIntoViewIfNeeded();
      await assertNoHorizontalOverflow(learnerPage);
      await saveShot(learnerPage, "learner-dashboard-roadmap-ar-375.png");

      // Track catalogue & roadmap
      await learnerPage.goto("/ar/dashboard/parcours");
      await expect(learnerPage.locator("body")).toContainText(`المسار التأهيلي لمرافق التلميذ ${uniqueSuffix}`, {
        timeout: 20_000,
      });
      await assertNoHorizontalOverflow(learnerPage);

      await learnerPage.goto(`/ar/dashboard/parcours/${trackSlug}`);
      await expect(learnerPage.locator("h1")).toContainText(`المسار التأهيلي لمرافق التلميذ ${uniqueSuffix}`, {
        timeout: 20_000,
      });

      // Enroll in track (courses already done via seeded data)
      const enrollButton = learnerPage.locator("#track-enroll-action");
      await expect(enrollButton).toBeVisible();
      const enrollResponsePromise = learnerPage.waitForResponse(
        (res) => res.url().includes("/enroll") && res.request().method() === "POST",
        { timeout: 30_000 },
      );
      await enrollButton.click();
      const enrollResponse = await enrollResponsePromise;
      expect(enrollResponse.ok()).toBe(true);

      await expect(learnerPage.getByLabel("عدد الساعات (0.25 إلى 12)")).toBeVisible({ timeout: 20_000 });
      await expect(learnerPage.locator("body")).toContainText("مسار نشط", { timeout: 20_000 });
      await expect(learnerPage.locator("body")).toContainText("تسجيل ساعات التدريب", { timeout: 20_000 });
      await assertNoHorizontalOverflow(learnerPage);
      await saveShot(learnerPage, "learner-roadmap-ar-375.png");

      // Check FR 1440px roadmap & intermediate breakpoints (768, 1024, 1280)
      await learnerPage.goto(`/fr/dashboard/parcours/${trackSlug}`);
      await expect(
        learnerPage.getByRole("heading", { level: 1, name: new RegExp(`Parcours Certifiant AVS ${uniqueSuffix}`) }),
      ).toBeVisible({ timeout: 20_000 });
      await expect(learnerPage.getByLabel(/Durée en heures/i)).toBeVisible({ timeout: 20_000 });
      await expect(learnerPage.locator(".student-dashboard-skeleton")).toHaveCount(0);
      for (const width of [768, 1024, 1280, 1440]) {
        await learnerPage.setViewportSize({ width, height: 900 });
        await assertNoHorizontalOverflow(learnerPage);
      }
      await saveShot(learnerPage, "learner-roadmap-fr-1440.png");

      // Return to AR 375px and submit practical hours
      await learnerPage.setViewportSize({ width: 375, height: 812 });
      await learnerPage.goto(`/ar/dashboard/parcours/${trackSlug}`);
      await expect(learnerPage.getByLabel("عدد الساعات (0.25 إلى 12)")).toBeVisible({ timeout: 20_000 });

      // First verify learner cannot submit their own email as supervisor (SUPERVISOR_IS_SELF)
      await learnerPage.getByLabel("عدد الساعات (0.25 إلى 12)").fill("4");
      await learnerPage.getByLabel("مكان التدريب / المؤسسة").fill("مركز الأمل للتربية الدامجة");
      await learnerPage.getByLabel("اسم المشرف").fill("د. سلمى بن علي");
      await learnerPage.getByLabel("البريد الإلكتروني للمشرف").fill(`  ${learnerUser.email.toUpperCase()}  `);
      await learnerPage.getByLabel("وصف المهام المنجزة").fill("مرافقة ميدانية للتلميذ داخل القسم.");

      const selfSubmitPromise = learnerPage.waitForResponse(
        (res) => res.url().includes("/practical-hours") && res.request().method() === "POST",
        { timeout: 30_000 },
      );
      await learnerPage.getByRole("button", { name: "إرسال للتأكيد" }).click();
      const selfSubmitRes = await selfSubmitPromise;
      expect(selfSubmitRes.status()).toBe(400);
      const selfFeedback = learnerPage.getByText("لا يمكنك إدخال بريدك الإلكتروني الشخصي كبريد للمشرف");
      await expect(selfFeedback).toBeVisible({ timeout: 10_000 });
      await selfFeedback.scrollIntoViewIfNeeded();
      await assertNoHorizontalOverflow(learnerPage);
      await saveShot(learnerPage, "learner-hours-self-email-error-ar-375.png");
      // Clear expected browser 400 resource log generated by the intentional negative self-email check
      for (let i = consoleErrors.length - 1; i >= 0; i--) {
        if (consoleErrors[i].includes("400 (Bad Request)")) {
          consoleErrors.splice(i, 1);
        }
      }

      // Now enter actual supervisor email and submit validly
      await learnerPage.getByLabel("البريد الإلكتروني للمشرف").fill(supervisorEmail);

      const submitHoursPromise = learnerPage.waitForResponse(
        (res) => res.url().includes("/practical-hours") && res.request().method() === "POST",
        { timeout: 30_000 },
      );
      await learnerPage.getByRole("button", { name: "إرسال للتأكيد" }).click();
      const submitHoursRes = await submitHoursPromise;
      expect(submitHoursRes.ok()).toBe(true);
      await expect(learnerPage.locator("body")).toContainText("تم تسجيل الساعات وإرسال رابط التأكيد");

      // Logged-in learner cannot self-confirm even if they open the confirmation link
      const confirmUrl = await waitForMailpitMessageUrl(supervisorEmail);
      const frConfirmUrl = confirmUrl.replace("/ar/heures-pratiques/confirmer", "/fr/heures-pratiques/confirmer");
      await learnerPage.goto(confirmUrl);
      await expect(learnerPage.getByRole("heading", { name: /تأكيد ذاتي غير مسموح به|Auto-confirmation non autorisée/ })).toBeVisible({ timeout: 20_000 });
      await learnerPage.goto(`/ar/dashboard/parcours/${trackSlug}`);

      // Supervisor confirms from Mailpit link without an account (render FR confirm screen at 1440px)
      const supervisorContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const supervisorPage = await supervisorContext.newPage();
      try {
        await supervisorPage.goto(frConfirmUrl);
        const confirmBtn = supervisorPage.getByRole("button", { name: /تأكيد الساعات|Confirmer ces heures/ });
        await expect(confirmBtn).toBeVisible({ timeout: 20_000 });
        await assertNoHorizontalOverflow(supervisorPage);
        await saveShot(supervisorPage, "supervisor-confirm-fr-1440.png");
        await confirmBtn.click();
        await expect(supervisorPage.locator("body")).toContainText(/تم تأكيد الساعات بنجاح|Heures confirmées avec succès/);
      } finally {
        await supervisorContext.close();
      }

      // Learner refreshes roadmap: hours confirmed, exam unlocked
      await learnerPage.reload();
      await expect(learnerPage.locator("body")).toContainText("مؤكدة");
      const examLink = learnerPage.getByRole("link", { name: "بدء الامتحان النهائي" });
      await expect(examLink).toBeVisible();
      await examLink.click();

      // Take final track exam via AssessmentPlayer
      await learnerPage.waitForURL(new RegExp(`/ar/dashboard/parcours/${trackSlug}/examen$`));
      await expect(learnerPage.locator(".assessment-player-shell")).toBeVisible({ timeout: 15_000 });
      await learnerPage.getByText("تعزيز استقلالية التلميذ").click();
      await learnerPage.getByRole("button", { name: "إنهاء التقييم" }).click();
      const submitDialog = learnerPage.getByRole("dialog");
      await expect(submitDialog).toBeVisible();
      await submitDialog.getByRole("button", { name: "إرسال التقييم" }).click();

      await expect(learnerPage.locator(".assessment-result")).toBeVisible({ timeout: 15_000 });
      await expect(learnerPage.locator(".assessment-result")).toContainText("100%");
      await expect(learnerPage.locator(".assessment-result")).toContainText("ناجحة");

      // Back to roadmap: sees 100% and "تقديم طلب الاعتماد" linking to /ar/candidature
      await learnerPage.goto(`/ar/dashboard/parcours/${trackSlug}`);
      await expect(learnerPage.locator("body")).toContainText("100%");
      const applyLink = learnerPage.getByRole("link", { name: "تقديم طلب الاعتماد" }).first();
      await expect(applyLink).toHaveAttribute("href", "/ar/candidature");
      await assertNoHorizontalOverflow(learnerPage);
      await saveShot(learnerPage, "learner-roadmap-complete-ar-375.png");
    } finally {
      await learnerContext.close();
    }

    const unexpectedErrors = consoleErrors.filter(
      (message) =>
        !message.includes("Applying inline style violates the following Content Security Policy") &&
        !message.includes("A tree hydrated but some attributes of the server rendered HTML didn't match"),
    );
    expect(
      unexpectedErrors,
      `Unexpected browser console/page errors: ${unexpectedErrors.join("\n")}`,
    ).toEqual([]);
  } finally {
    if (createdTrackId) {
      await db.query(`DELETE FROM track WHERE id = $1`, [createdTrackId]).catch(() => undefined);
    }
    await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]).catch(() => undefined);
    await db.query(`DELETE FROM points_ledger WHERE user_id = $1`, [learnerUser.userId]).catch(() => undefined);
    await db.query(`DELETE FROM notifications WHERE user_id = $1`, [learnerUser.userId]).catch(() => undefined);
    await db.end();
    await adminUser.cleanup();
    await learnerUser.cleanup();
  }
});
