import "dotenv/config";
import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { seedAutismData } from "../../scripts/seed-autism-course";
import { createIsolatedUser, getTestDbUrl, signInWithIsolatedUser, type IsolatedUser } from "./fixtures/isolated-auth";

let learner: IsolatedUser | null = null;

test.describe.serial("Learning Experience Upgrade - Phase 3 Verification", () => {
  test.beforeAll(async () => {
    const dbUrl = getTestDbUrl();
    const client = new Client({ connectionString: dbUrl });
    await client.connect();
    let needsUpgradeSeed = false;
    try {
      const res = await client.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
         FROM lesson_chapters lc
         JOIN lessons l ON l.id = lc.lesson_id
         JOIN courses c ON c.id = l.course_id
         WHERE c.slug = 'trouble-spectre-autisme-accompagnement-scolaire'`,
      );
      needsUpgradeSeed = Number(res.rows[0]?.cnt ?? "0") === 0;
    } finally {
      await client.end();
    }

    if (needsUpgradeSeed) {
      await seedAutismData(dbUrl);
      execFileSync("npx", ["tsx", "--conditions=react-server", "scripts/seed-learning-upgrade.ts"], {
        stdio: "inherit",
        env: { ...process.env, DATABASE_URL: dbUrl },
      });
    }

    learner = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "learn-upgrade",
      copyEnrollments: true,
      enrollSlugs: ["trouble-spectre-autisme-accompagnement-scolaire"],
    });
  });

  test.afterAll(async () => {
    await learner?.cleanup();
  });

  test("Learner Dashboard SM-2 Daily Review and Cognitive Architecture (FR & AR)", async ({ page }, testInfo) => {
    test.setTimeout(90_000);

    // 1. Desktop FR
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInWithIsolatedUser(page, learner!, "DemoLearner!2026");

    await page.goto("/fr/dashboard");
    await page.waitForLoadState("load");

    // Existing features intact (Additive check)
    await expect(page.locator("aside[aria-label='Espace Apprenant']")).toBeVisible();
    await expect(page.getByText("Progression générale")).toBeVisible();
    await expect(page.getByText("Formations actives")).toBeVisible();
    await expect(page.getByText("Leçons validées")).toBeVisible();
    await expect(page.getByText("Certifications obtenues")).toBeVisible();

    // Daily Review Banner verification (no SM-2 technical label)
    const dailyReviewBanner = page.locator(".daily-review-banner");
    await expect(dailyReviewBanner).toBeVisible();
    await expect(dailyReviewBanner.getByText("Révision du jour")).toBeVisible();
    await expect(dailyReviewBanner).not.toContainText("SM-2");

    // Screenshot Desktop FR
    await page.screenshot({
      path: testInfo.outputPath("dashboard-fr-desktop.png"),
      fullPage: true,
    });

    // Check Daily Review Modal interaction
    const startReviewBtn = page.getByRole("button", { name: /Démarrer la révision/ });
    if (await startReviewBtn.isVisible()) {
      await startReviewBtn.click();
      const modal = page.getByRole("dialog", { name: "Révision du jour" });
      await expect(modal).toBeVisible();
      await expect(modal).not.toContainText("SM-2");

      // Card front is shown
      await expect(modal.getByText("Question", { exact: true })).toBeVisible();

      // Flip card
      await modal.locator("[data-recall-flip]").click();

      // Two grading buttons appear
      await expect(modal.getByRole("button", { name: /Je savais/ })).toBeVisible();
      await expect(modal.getByRole("button", { name: /À revoir/ })).toBeVisible();

      // Click "Je savais"
      await modal.getByRole("button", { name: /Je savais/ }).click();

      // Close modal
      const closeBtn = modal.getByRole("button", { name: "Fermer", exact: true });
      await closeBtn.click();
      await expect(modal).not.toBeVisible();
    }

    // 2. Mobile Viewport FR (375px)
    await page.setViewportSize({ width: 375, height: 812 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath("dashboard-fr-mobile.png"),
      fullPage: true,
    });

    // 3. Desktop AR (RTL)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/ar/dashboard");
    await page.waitForLoadState("load");

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator(".daily-review-banner").getByText("مراجعة اليوم", { exact: true })).toBeVisible();
    await expect(page.locator(".daily-review-banner")).not.toContainText("SM-2");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.screenshot({
      path: testInfo.outputPath("dashboard-ar-desktop.png"),
      fullPage: true,
    });

    // 4. Mobile Viewport AR (375px)
    await page.setViewportSize({ width: 375, height: 812 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath("dashboard-ar-mobile.png"),
      fullPage: true,
    });
  });

  test("Lesson Page Pedagogical Upgrades - Video, Takeaways, Notes, Practice, Quiz (FR & AR)", async ({ page }, testInfo) => {
    test.setTimeout(120_000);

    await page.setViewportSize({ width: 1440, height: 900 });
    await signInWithIsolatedUser(page, learner!, "DemoLearner!2026");

    // 1. Visit TSA Lesson in French
    await page.goto("/fr/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
    await page.waitForLoadState("load");

    // Video Player & Chapters Check
    const video = page.locator("video");
    await expect(video).toBeVisible();

    const chaptersBtn = page.getByRole("button", { name: /Chapitres/ });
    if (await chaptersBtn.isVisible()) {
      await chaptersBtn.click();
      await expect(
        page.locator("[data-player-chapters-menu]").getByRole("button", { name: /2\. La Triade Historique/ }),
      ).toBeVisible();
      await chaptersBtn.click(); // close menu
    }

    // Pedagogical Navigation Bar
    const nav = page.getByRole("navigation", { name: "Sections de la formation" });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole("link", { name: "L'essentiel" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Transcription" })).toBeVisible();
    await expect(nav.getByRole("link", { name: /Mes notes/ })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Mise en pratique" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Vérification des acquis" })).toBeVisible();

    // Section 1: Takeaways ("L'essentiel")
    const takeawaysSection = page.locator("#takeaways");
    await expect(takeawaysSection).toBeVisible();
    await expect(takeawaysSection.getByRole("heading", { name: "Révolution Dyadique (DSM-5-TR)" })).toBeVisible();
    await expect(takeawaysSection.getByRole("button", { name: /Fiche [Mm]émo/ })).toBeVisible();

    // Section 2: Transcript
    const transcriptSection = page.locator("#transcript");
    await expect(transcriptSection).toBeVisible();
    const searchInput = transcriptSection.getByPlaceholder("Rechercher dans la transcription...");
    await expect(searchInput).toBeVisible();
    await searchInput.fill("dyade");
    await expect(transcriptSection.getByText(/dyade/i).first()).toBeVisible();
    await searchInput.clear();

    // Section 3: Notes Drawer
    const notesSection = page.locator("#notes");
    await expect(notesSection).toBeVisible();
    const noteInput = notesSection.locator("textarea");
    const uniqueNote = `Observation E2E ${Date.now()} : adapter les consignes visuelles pour l'élève.`;
    await noteInput.fill(uniqueNote);
    const saveNotePromise = page.waitForResponse((res) => res.request().method() === "POST" && res.url().includes("/api/learning/notes"));
    await notesSection.getByRole("button", { name: /Ajouter la note/ }).click();
    const noteRes = await saveNotePromise;
    expect(noteRes.status()).toBe(201);
    await expect(notesSection.getByText(uniqueNote)).toBeVisible();

    // Section 4: Classroom Practice Action
    const practiceSection = page.locator("#practice");
    await expect(practiceSection).toBeVisible();
    await expect(practiceSection.getByText("Audit sensoriel bienveillant de votre classe")).toBeVisible();
    const practiceCheckbox = practiceSection.locator("input[type='checkbox']");
    if (!(await practiceCheckbox.isChecked())) {
      await practiceCheckbox.check();
    }
    const practiceReflection = practiceSection.locator("textarea");
    await practiceReflection.fill("Réalisé avec succès : réduction du bruit lumineux près du tableau.");
    const savePracticePromise = page.waitForResponse((res) => res.request().method() === "POST" && res.url().includes("/api/learning/practice"));
    await practiceSection.getByRole("button", { name: /Valider mon retour/ }).click();
    const practiceRes = await savePracticePromise;
    expect(practiceRes.status()).toBe(200);

    // Section 5: Formative Quiz (activate S'exercer stage tab first)
    await page.locator('[data-stage-tab="quiz"]').click();
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "quiz");
    const quizSection = page.locator("#validation-quiz");
    await expect(quizSection).toBeVisible();
    await expect(quizSection.getByText(/Quel est le changement conceptuel majeur introduit par le DSM-5/)).toBeVisible();
    
    // Select an answer for each question to satisfy allAnswered requirement
    const questionBoxes = quizSection.locator("form > div.rounded-xl");
    const qCount = await questionBoxes.count();
    for (let i = 0; i < qCount; i++) {
      await questionBoxes.nth(i).locator("label").first().click();
    }

    // Submit Quiz
    const submitQuizPromise = page.waitForResponse((res) => res.request().method() === "POST" && res.url().includes("/api/learning/quiz-attempt"));
    await quizSection.getByRole("button", { name: /Valider mes réponses/ }).click();
    const quizRes = await submitQuizPromise;
    expect(quizRes.status()).toBe(200);
    const quizResult = await quizRes.json();
    expect(quizResult.scorePercentage).toBeGreaterThanOrEqual(0);

    // Screenshot Desktop FR
    await page.screenshot({
      path: testInfo.outputPath("lesson-fr-desktop.png"),
      fullPage: true,
    });

    // Mobile Viewport FR
    await page.setViewportSize({ width: 375, height: 812 });
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    await page.screenshot({
      path: testInfo.outputPath("lesson-fr-mobile.png"),
      fullPage: true,
    });

    // 2. Arabic Course Room Check (RTL)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/ar/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
    await page.waitForLoadState("load");

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    const arNav = page.getByRole("navigation", { name: "أقسام الدورة" });
    await expect(arNav).toBeVisible();
    await expect(arNav.getByRole("link", { name: "النقاط الأساسية" })).toBeVisible();
    await expect(arNav.getByRole("link", { name: "التفريغ النصي" })).toBeVisible();
    await expect(arNav.getByRole("link", { name: /ملاحظاتي/ })).toBeVisible();
    await expect(arNav.getByRole("link", { name: "التطبيق الصفي" })).toBeVisible();
    await expect(arNav.getByRole("link", { name: "اختبار التثبيت" })).toBeVisible();

    await expect(page.locator("#takeaways").getByText("النقاط الأساسية والمفاهيم المحورية")).toBeVisible();
    await expect(page.locator("#transcript").getByText("النص المزامن")).toBeVisible();
    await expect(page.locator("#notes").getByText("ملاحظاتي الشخصية والتطبيقية")).toBeVisible();
    await expect(page.locator("#practice").getByText("مهمة التطبيق الميداني في القسم")).toBeVisible();
    await page.locator('[data-stage-tab="quiz"]').click();
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "quiz");
    await expect(page.locator("#validation-quiz").getByText("تدرّب بعد الفيديو")).toBeVisible();

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.screenshot({
      path: testInfo.outputPath("lesson-ar-desktop.png"),
      fullPage: true,
    });

    // Mobile Viewport AR (375px)
    await page.setViewportSize({ width: 375, height: 812 });
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    await page.screenshot({
      path: testInfo.outputPath("lesson-ar-mobile.png"),
      fullPage: true,
    });
  });
});
