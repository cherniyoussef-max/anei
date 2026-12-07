import "dotenv/config";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { createIsolatedUser, getTestDbUrl, signInWithIsolatedUser, type IsolatedUser } from "./fixtures/isolated-auth";

const fixture = {
  courseId: "",
  draftAssessmentId: randomUUID(),
  publishedAssessmentId: randomUUID(),
  admin: null as IsolatedUser | null,
  learner: null as IsolatedUser | null,
};

async function login(page: Page, role: "admin" | "learner") {
  const account = role === "admin" ? fixture.admin! : fixture.learner!;
  await signInWithIsolatedUser(page, account, role === "admin" ? "DemoAdmin!!2026" : "DemoLearner!2026");
}

test.describe.serial("assessment experience", () => {
  test.beforeAll(async () => {
    const learnerName = `Amal Assessment ${randomUUID().slice(0, 6)}`;
    fixture.admin = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: "assess-admin",
    });
    fixture.learner = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "assess-learner",
      name: learnerName,
      enrollSlugs: ["fondamentaux-education-inclusive"],
    });

    const client = new Client({ connectionString: getTestDbUrl() });
    await client.connect();
    try {
      const course = await client.query<{ id: string }>("select id from courses where slug = $1 limit 1", ["fondamentaux-education-inclusive"]);
      if (!course.rows[0]) throw new Error("Seeded course not found");
      fixture.courseId = course.rows[0].id;
      await client.query(
        `insert into learning_assessment
          (id, course_id, title_fr, title_ar, instructions_fr, instructions_ar, time_limit_seconds, passing_score, max_attempts, published, created_at, updated_at)
         values
          ($1, $3, 'Quiz de pratique inclusive', 'اختبار الممارسات الدامجة', 'Choisissez la réponse la plus juste.', 'اختر الإجابة الأكثر دقة.', 900, 70, 3, false, now(), now() + interval '1 second'),
          ($2, $3, 'Évaluation finale — Inclusion', 'التقييم النهائي — الدمج', 'Répondez aux trois questions avant de valider.', 'أجب عن الأسئلة الثلاثة قبل التأكيد.', 900, 70, 3, true, now(), now())`,
        [fixture.draftAssessmentId, fixture.publishedAssessmentId, fixture.courseId],
      );
      for (let index = 1; index <= 3; index += 1) {
        const questionId = randomUUID();
        await client.query(
          `insert into learning_question
            (id, assessment_id, prompt_fr, prompt_ar, type, position, points, created_at, updated_at)
           values ($1, $2, $3, $4, 'SINGLE_CHOICE', $5, 1, now(), now())`,
          [questionId, fixture.publishedAssessmentId, `Quelle pratique soutient l’inclusion ? — ${index}`, `ما الممارسة التي تدعم الدمج؟ — ${index}`, index],
        );
        await client.query(
          `insert into learning_question_option (id, question_id, text_fr, text_ar, position, is_correct) values
            ($1, $4, 'Adapter les supports aux besoins', 'تكييف الوسائل مع الاحتياجات', 1, true),
            ($2, $4, 'Utiliser une méthode unique', 'استخدام طريقة واحدة', 2, false),
            ($3, $4, 'Écarter la collaboration', 'استبعاد التعاون', 3, false)`,
          [randomUUID(), randomUUID(), randomUUID(), questionId],
        );
      }
    } finally {
      await client.end();
    }
  });

  test.afterAll(async () => {
    const client = new Client({ connectionString: getTestDbUrl() });
    await client.connect();
    try {
      await client.query("delete from learning_assessment where id = any($1::text[])", [[fixture.draftAssessmentId, fixture.publishedAssessmentId]]);
    } finally {
      await client.end();
    }
    await fixture.learner?.cleanup();
    await fixture.admin?.cleanup();
  });

  test("admin builder is responsive, bilingual, and starts single choice with three answers", async ({ page }, testInfo) => {
    await login(page, "admin");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`/fr/admin/courses/editor/${fixture.courseId}?section=evaluation`);
    await expect(page.locator(".admin-assessment-builder")).toBeVisible();
    await expect(page.getByText("Quiz de pratique inclusive", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Ajouter une question" }).click();
    await expect(page.locator(".assessment-answer-row")).toHaveCount(3);
    await expect(page.locator(".assessment-answer-row input[type=radio]")).toHaveCount(3);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("anei-assessment-admin-fr-desktop.png"), fullPage: true });
    await page.locator(".assessment-picker select").selectOption(fixture.publishedAssessmentId);
    const lockedQuestion = page.locator(".assessment-question-summary").first();
    await expect(lockedQuestion).toBeEnabled();
    await lockedQuestion.click();
    await expect(page.locator(".assessment-question-audit")).toBeVisible();
    await expect(page.locator(".assessment-question-audit .is-correct")).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath("anei-assessment-admin-fr-locked.png"), fullPage: true });

    for (const width of [375, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
    await page.setViewportSize({ width: 375, height: 844 });
    await page.goto(`/ar/admin/courses/editor/${fixture.courseId}?section=evaluation`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByText("اختبار الممارسات الدامجة", { exact: true }).first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("anei-assessment-admin-ar-mobile.png"), fullPage: true });
  });

  test("learner completes one focused question at a time with accessible navigation", async ({ page }, testInfo) => {
    await login(page, "learner");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`/fr/apprendre/fondamentaux-education-inclusive/quiz/${fixture.publishedAssessmentId}`);
    await expect(page.locator(".assessment-player-shell")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Quelle pratique soutient l’inclusion ? — 1" })).toBeVisible();
    await expect(page.locator(".assessment-current-question h2")).toHaveCount(1);
    await expect(page.locator(".assessment-choice")).toHaveCount(3);
    await page.locator(".assessment-choice").first().click();
    await expect(page.locator(".assessment-choice").first()).toHaveClass(/is-selected/);
    await page.screenshot({ path: testInfo.outputPath("anei-assessment-learner-fr-desktop.png"), fullPage: true });

    for (let question = 1; question < 3; question += 1) {
      await page.getByRole("button", { name: "Suivant" }).click();
      await page.locator(".assessment-choice").first().click();
    }
    await page.getByRole("button", { name: "Terminer l’évaluation" }).click();
    const dialog = page.getByRole("dialog", { name: "Soumettre votre évaluation ?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Soumettre l’évaluation" }).click();
    await expect(page.locator(".assessment-result")).toBeVisible();
    await expect(page.getByRole("heading", { name: "100%" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("anei-assessment-learner-fr-result.png"), fullPage: true });

    await page.getByRole("button", { name: "Réessayer l’évaluation" }).click();
    for (let question = 0; question < 3; question += 1) {
      await page.locator(".assessment-choice").first().click();
      if (question < 2) await page.getByRole("button", { name: "Suivant" }).click();
    }
    await page.getByRole("button", { name: "Terminer l’évaluation" }).click();
    await page.getByRole("dialog", { name: "Soumettre votre évaluation ?" }).getByRole("button", { name: "Soumettre l’évaluation" }).click();
    await expect(page.locator('.assessment-attempt-table [role="row"]')).toHaveCount(3);
    await expect(page.getByText("Meilleur score : 100%", { exact: true })).toBeVisible();

    await page.setViewportSize({ width: 375, height: 844 });
    await page.goto(`/ar/apprendre/fondamentaux-education-inclusive/quiz/${fixture.publishedAssessmentId}`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { name: "ما الممارسة التي تدعم الدمج؟ — 1" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.locator(".assessment-player-footer").scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy({ top: 160, behavior: "instant" }));
    const footerBox = await page.locator(".assessment-player-footer").boundingBox();
    expect(footerBox).toBeTruthy();
    const mobileNav = page.locator(".student-mobile-nav");
    if (await mobileNav.isVisible().catch(() => false)) {
      const mobileNavBox = await mobileNav.boundingBox();
      if (mobileNavBox) {
        expect(footerBox!.y + footerBox!.height).toBeLessThanOrEqual(mobileNavBox.y);
      }
    }
    await page.screenshot({ path: testInfo.outputPath("anei-assessment-learner-ar-mobile.png") });
  });

  test("admin results expose exact server analytics without responsive overflow", async ({ page }, testInfo) => {
    await login(page, "admin");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/fr/admin/assessments");
    await expect(page.getByRole("heading", { name: "Évaluations & résultats" })).toBeVisible();
    await expect(page.getByText("Évaluation finale — Inclusion", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(fixture.learner!.name, { exact: true }).first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("anei-assessment-results-fr-desktop.png"), fullPage: true });
    await page.setViewportSize({ width: 375, height: 844 });
    await page.goto("/ar/admin/assessments");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("anei-assessment-results-ar-mobile.png"), fullPage: true });
  });
});
