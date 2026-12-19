import "dotenv/config";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";
import { Client } from "pg";
import { createIsolatedUser, signInWithIsolatedUser } from "./fixtures/isolated-auth";

const database = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const localHost = (host: string) => ["localhost", "127.0.0.1", "[::1]"].includes(host);

test("guided course studio works end-to-end on 375px AR (RTL) and 1440px FR (LTR)", async ({
  page,
  baseURL,
}, testInfo) => {
  test.skip(
    !baseURL ||
      !database ||
      !localHost(new URL(baseURL).hostname) ||
      !localHost(new URL(database).hostname),
    "Isolated local app and PostgreSQL required",
  );
  test.setTimeout(150_000);

  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  const db = new Client({ connectionString: database });
  await db.connect();

  const admin = await createIsolatedUser({
    templateEmail: "admin@anei.local",
    prefix: "studio-guided",
  });

  const unique = randomUUID().slice(0, 8);
  let courseId: string | undefined;

  async function fillBilingual(
    container: ReturnType<PageLocatorFn> | typeof page,
    opts: {
      fieldFr: string;
      valueFr: string;
      fieldAr: string;
      valueAr: string;
      mobileTabs?: boolean;
    },
  ) {
    const scope = container as import("@playwright/test").Page;
    if (opts.mobileTabs) {
      const pair = scope.locator(`[data-bilingual-pair]:has([name="${opts.fieldFr}"])`).first();
      await pair.getByRole("tab", { name: "العربية" }).click();
      const arInput = pair.locator(`[name="${opts.fieldAr}"]`);
      await expect(arInput).toBeVisible();
      await expect(arInput).toHaveAttribute("dir", "rtl");
      await expect(arInput).toHaveAttribute("lang", "ar");
      await arInput.fill(opts.valueAr);

      await pair.getByRole("tab", { name: "Français" }).click();
      const frInput = pair.locator(`[name="${opts.fieldFr}"]`);
      await expect(frInput).toBeVisible();
      await expect(frInput).toHaveAttribute("dir", "ltr");
      await expect(frInput).toHaveAttribute("lang", "fr");
      await frInput.fill(opts.valueFr);
    } else {
      const frInput = scope.locator(`[name="${opts.fieldFr}"]`).first();
      const arInput = scope.locator(`[name="${opts.fieldAr}"]`).first();
      await expect(frInput).toHaveAttribute("dir", "ltr");
      await expect(frInput).toHaveAttribute("lang", "fr");
      await expect(arInput).toHaveAttribute("dir", "rtl");
      await expect(arInput).toHaveAttribute("lang", "ar");
      await frInput.fill(opts.valueFr);
      await arInput.fill(opts.valueAr);
    }
  }

  type PageLocatorFn = typeof page.locator;

  try {
    await signInWithIsolatedUser(page, admin, "DemoAdmin!!2026");

    // 1. 375px Arabic RTL: Draft creation with bilingual tabs and hidden Advanced slug
    await page.setViewportSize({ width: 375, height: 844 });
    await page.goto("/ar/admin/courses/editor");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);

    // Slug is hidden under Advanced disclosure by default
    await expect(page.locator("#draft-course-slug")).toBeHidden();

    await fillBilingual(page, {
      fieldFr: "titleFr",
      valueFr: `Parcours guidé inclusion ${unique}`,
      fieldAr: "titleAr",
      valueAr: `مسار التربية الدامجة ${unique}`,
      mobileTabs: true,
    });
    await fillBilingual(page, {
      fieldFr: "summaryFr",
      valueFr: "Concevoir des situations inclusives accessibles.",
      fieldAr: "summaryAr",
      valueAr: "تصميم أنشطة تعليمية دامجة وميسّرة للجميع.",
      mobileTabs: true,
    });

    await page.locator('[name="trainerName"]').fill("سلمى التونسي");
    await page.locator('[name="category"]').fill("التربية الدامجة");

    const draftResponse = page.waitForResponse(
      (r) => r.url().endsWith("/api/admin/courses") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: /حفظ المسودة/ }).click();
    const draft = await draftResponse;
    expect(draft.status()).toBe(201);
    const { course } = await draft.json();
    courseId = course.id;
    expect(course.slug).toContain(`parcours-guide-inclusion-${unique}`);

    await expect(page).toHaveURL(/\/ar\/admin\/courses\/editor\/.+\?section=programme/);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);

    // Mobile guided steps dropdown check
    await expect(page.locator(".studio-steps-mobile-trigger")).toContainText(/الخطوة 2 من 6/);

    // 2. Create 2 lessons by title only (no manual numbers or seconds)
    const createLessonForm = page.locator("#add-lesson form").first();
    await expect(createLessonForm.locator('[name="position"]')).toHaveCount(0);
    await expect(createLessonForm.locator('[name="durationSeconds"]')).toHaveCount(0);

    await fillBilingual(createLessonForm as unknown as typeof page, {
      fieldFr: "titleFr",
      valueFr: "Première leçon guidée",
      fieldAr: "titleAr",
      valueAr: "الدرس الأول الموجه",
      mobileTabs: true,
    });
    await createLessonForm.getByRole("button", { name: "إنشاء وفتح الدرس" }).click();
    await expect(page).toHaveURL(new RegExp(`/ar/admin/courses/editor/${courseId}/lessons/[^/]+$`));
    await expect(page.getByRole("dialog", { name: "تحرير الدرس" })).toBeVisible();
    const lesson1Url = page.url();

    // Return to outline to create 2nd lesson
    await page.getByRole("link", { name: /العودة إلى الدروس/ }).click();
    await expect(page).toHaveURL(new RegExp(`/ar/admin/courses/editor/${courseId}\\?section=programme`));

    const addPanel = page.locator("#add-lesson").first();
    if (!(await addPanel.evaluate((el) => (el as HTMLDetailsElement).open))) {
      await addPanel.locator("summary").click();
    }
    const lessonForm2 = addPanel.locator("form");
    await fillBilingual(lessonForm2 as unknown as typeof page, {
      fieldFr: "titleFr",
      valueFr: "Deuxième leçon guidée",
      fieldAr: "titleAr",
      valueAr: "الدرس الثاني الموجه",
      mobileTabs: true,
    });
    await lessonForm2.getByRole("button", { name: "إنشاء وفتح الدرس" }).click();
    await expect(page).toHaveURL(new RegExp(`/ar/admin/courses/editor/${courseId}/lessons/[^/]+$`));

    // Return and keyboard-reorder lessons in a single POST /api/admin/lessons/reorder request
    await page.getByRole("link", { name: /العودة إلى الدروس/ }).click();
    await expect(page.locator(".studio-lesson")).toHaveCount(2);
    await expect(page.locator(".studio-lesson").first()).toContainText("الدرس الأول الموجه");

    const reorderReq = page.waitForResponse(
      (r) => r.url().endsWith("/api/admin/lessons/reorder") && r.request().method() === "POST",
    );
    await page
      .locator(".studio-lesson")
      .first()
      .getByRole("button", { name: "نقل الدرس لأسفل" })
      .click();
    expect((await reorderReq).status()).toBe(200);
    await expect(page.locator(".studio-lesson").first()).toContainText("الدرس الثاني الموجه");

    // 3. Open first lesson studio in 375px AR: upload video, check auto-duration, 2 flashcards, 3 quiz questions, checkpoint + nudge
    await page.goto(lesson1Url);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);

    const videoBuffer = await readFile("public/demo/inclusion-intro.mp4");
    const videoPatch = page.waitForResponse(
      (r) => r.url().includes("/api/admin/lessons/") && r.request().method() === "PATCH",
    );
    await page.locator('#video input[type=file][accept^="video/"]').setInputFiles({
      name: "guided-demo.mp4",
      mimeType: "video/mp4",
      buffer: videoBuffer,
    });
    expect((await videoPatch).status()).toBe(200);
    await expect(page.locator("#video").getByText("5 ث", { exact: true }).first()).toBeVisible();

    // Add 2 flashcards inline on 375px AR
    for (let i = 1; i <= 2; i++) {
      const cardDetails = page.locator("#flashcards details").filter({ hasText: "إضافة بطاقة" });
      if (!(await cardDetails.evaluate((el) => (el as HTMLDetailsElement).open))) {
        await cardDetails.locator("summary").click();
      }
      const cardForm = cardDetails.locator("form");
      await fillBilingual(cardForm as unknown as typeof page, {
        fieldFr: "conceptFr",
        valueFr: `Notion ${i}`,
        fieldAr: "conceptAr",
        valueAr: `مفهوم ${i}`,
        mobileTabs: true,
      });
      await fillBilingual(cardForm as unknown as typeof page, {
        fieldFr: "definitionFr",
        valueFr: `Définition claire ${i}.`,
        fieldAr: "definitionAr",
        valueAr: `تعريف واضح ${i}.`,
        mobileTabs: true,
      });
      const cardSave = page.waitForResponse(
        (r) => r.url().endsWith("/learning-material") && r.request().method() === "PATCH",
      );
      await cardForm.getByRole("button", { name: "حفظ البطاقة" }).click();
      expect((await cardSave).status()).toBe(200);
      await expect(page.locator("#flashcards").getByText(`مفهوم ${i}`, { exact: true })).toBeVisible();
    }

    // Add 3 practice questions inline
    for (let i = 1; i <= 3; i++) {
      const quizDetails = page.locator("#quiz details").filter({ hasText: "إضافة سؤال" });
      if (!(await quizDetails.evaluate((el) => (el as HTMLDetailsElement).open))) {
        await quizDetails.locator("summary").click();
      }
      const qForm = quizDetails.locator("form");
      await fillBilingual(qForm as unknown as typeof page, {
        fieldFr: "promptFr",
        valueFr: `Question pratique ${i}`,
        fieldAr: "promptAr",
        valueAr: `سؤال تطبيقي ${i}`,
        mobileTabs: true,
      });
      await fillBilingual(qForm as unknown as typeof page, {
        fieldFr: "fr-0",
        valueFr: `Réponse juste ${i}`,
        fieldAr: "ar-0",
        valueAr: `إجابة صحيحة ${i}`,
        mobileTabs: true,
      });
      await fillBilingual(qForm as unknown as typeof page, {
        fieldFr: "fr-1",
        valueFr: `Distracteur ${i}`,
        fieldAr: "ar-1",
        valueAr: `خيار خاطئ ${i}`,
        mobileTabs: true,
      });
      await fillBilingual(qForm as unknown as typeof page, {
        fieldFr: "explanationFr",
        valueFr: `Explication ${i}`,
        fieldAr: "explanationAr",
        valueAr: `تفسير ${i}`,
        mobileTabs: true,
      });
      await qForm.locator('[name="correct"]').selectOption("0");
      const qSave = page.waitForResponse(
        (r) => r.url().endsWith("/learning-material") && r.request().method() === "PATCH",
      );
      await qForm.getByRole("button", { name: "إضافة السؤال" }).click();
      expect((await qSave).status()).toBe(200);
      await expect(page.locator("#quiz").getByText(`سؤال تطبيقي ${i}`, { exact: true })).toBeVisible();
    }

    // Add an interaction point at currentTime ("إضافة نقطة هنا") and nudge +1 s
    await page.locator("#checkpoints").getByRole("button", { name: /إضافة نقطة هنا/ }).click();
    const cpForm = page.locator("#checkpoints form");
    await fillBilingual(cpForm as unknown as typeof page, {
      fieldFr: "promptFr",
      valueFr: "Que remarquez-vous ici ?",
      fieldAr: "promptAr",
      valueAr: "ماذا تلاحظ في هذه اللحظة؟",
      mobileTabs: true,
    });
    const cpSave = page.waitForResponse(
      (r) => r.url().endsWith("/checkpoints") && r.request().method() === "POST",
    );
    await cpForm.getByRole("button", { name: "حفظ نقطة التفاعل" }).click();
    expect((await cpSave).status()).toBe(201);

    const cpNudge = page.waitForResponse(
      (r) => r.url().includes("/checkpoints/") && r.request().method() === "PATCH",
    );
    await page
      .locator("#checkpoints")
      .getByRole("button", { name: "تقديم نقطة التفاعل ثانية للأمام" })
      .first()
      .click();
    expect((await cpNudge).status()).toBe(200);
    await expect(page.locator("#checkpoints").getByText("0:01").first()).toBeVisible();

    // Live API checks for Round 1 invariants (subset reorder rejection, concurrent modules, checkpoint bounds)
    const lesson1Id = lesson1Url.split("/lessons/")[1]!;
    const reqOrigin = new URL(page.url()).origin;
    const cardsInDb = await db.query<{ id: string }>(
      "select id from lesson_flashcards where lesson_id = $1 and is_draft = false order by position asc",
      [lesson1Id],
    );
    expect(cardsInDb.rows.length).toBe(2);
    const mismatchCardRes = await page.request.patch(`/api/admin/lessons/${lesson1Id}/learning-material`, {
      headers: { origin: reqOrigin },
      data: { kind: "reorder-flashcards", cardIds: [cardsInDb.rows[0]!.id] },
    });
    expect(mismatchCardRes.status()).toBe(400);
    expect((await mismatchCardRes.json()).error).toBe("SET_MISMATCH");

    const questionsInDb = await db.query<{ id: string }>(
      "select id from lesson_quiz_questions where lesson_id = $1 and is_draft = false order by position asc",
      [lesson1Id],
    );
    expect(questionsInDb.rows.length).toBe(3);
    const mismatchQRes = await page.request.patch(`/api/admin/lessons/${lesson1Id}/learning-material`, {
      headers: { origin: reqOrigin },
      data: { kind: "reorder-questions", questionIds: [questionsInDb.rows[0]!.id] },
    });
    expect(mismatchQRes.status()).toBe(400);
    expect((await mismatchQRes.json()).error).toBe("SET_MISMATCH");

    const [modResA, modResB] = await Promise.all([
      page.request.post("/api/admin/modules", {
        headers: { origin: reqOrigin },
        data: { courseId, titleFr: "Module parallèle A", titleAr: "وحدة متوازية أ" },
      }),
      page.request.post("/api/admin/modules", {
        headers: { origin: reqOrigin },
        data: { courseId, titleFr: "Module parallèle B", titleAr: "وحدة متوازية ب" },
      }),
    ]);
    expect(modResA.status()).toBe(201);
    expect(modResB.status()).toBe(201);
    const modPosA = (await modResA.json()).module.position as number;
    const modPosB = (await modResB.json()).module.position as number;
    expect(new Set([modPosA, modPosB]).size).toBe(2);

    const cpAfterEndPost = await page.request.post(`/api/admin/lessons/${lesson1Id}/checkpoints`, {
      headers: { origin: reqOrigin },
      data: {
        triggerSeconds: 99,
        kind: "REFLECTION",
        promptFr: "Question après la fin",
        promptAr: "سؤال بعد نهاية الفيديو",
      },
    });
    expect(cpAfterEndPost.status()).toBe(400);
    expect((await cpAfterEndPost.json()).error).toBe("TRIGGER_AFTER_END");

    const existingCp = await db.query<{ id: string }>(
      "select id from video_checkpoint where lesson_id = $1 limit 1",
      [lesson1Id],
    );
    const cpAfterEndPatch = await page.request.patch(
      `/api/admin/lessons/${lesson1Id}/checkpoints/${existingCp.rows[0]!.id}`,
      { headers: { origin: reqOrigin }, data: { triggerSeconds: 99 } },
    );
    expect(cpAfterEndPatch.status()).toBe(400);
    expect((await cpAfterEndPatch.json()).error).toBe("TRIGGER_AFTER_END");

    const draftNoLesson = await page.request.post(
      `/api/admin/lessons/00000000-0000-4000-8000-000000000000/learning-material/draft-from-transcript`,
      { headers: { origin: reqOrigin }, data: { target: "flashcards" } },
    );
    expect([403, 404]).toContain(draftNoLesson.status());
    const draftNoTranscript = await page.request.post(
      `/api/admin/lessons/${lesson1Id}/learning-material/draft-from-transcript`,
      { headers: { origin: reqOrigin }, data: { target: "flashcards" } },
    );
    expect([403, 409]).toContain(draftNoTranscript.status());

    // Preview on the active stage opens preview page cleanly
    await page.getByRole("link", { name: "معاينة كمتعلّم" }).click();
    await expect(page).toHaveURL(/\/preview\?stage=/);
    await expect(page.getByRole("heading", { name: "عرض المتعلّم" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("guided-preview-ar-375.png"), fullPage: true });

    // Check Publication blockers on 375px AR before completing evaluation & objectives
    await page.goto(`/ar/admin/courses/editor/${courseId}?section=publication`);
    await expect(page.locator(".admin-publication-footer button")).toBeDisabled();
    await expect(page.getByText("بعض العناصر تحتاج إلى إكمال قبل النشر")).toBeVisible();
    await expect(page.getByRole("link", { name: "إضافة الأهداف" }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "إنشاء التقييم" }).first()).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);

    // 4. Switch to 1440px FR (LTR): verify side-by-side inputs, inline validation + focus, autosave, evaluation, and publish
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/fr/admin/courses/editor/${courseId}?section=information`);
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

    // Both FR and AR fields visible side-by-side on desktop (tabs hidden)
    await expect(page.locator('[name="titleFr"]')).toBeVisible();
    await expect(page.locator('[name="titleAr"]')).toBeVisible();
    await expect(page.locator('[name="titleFr"]')).toHaveAttribute("dir", "ltr");
    await expect(page.locator('[name="titleAr"]')).toHaveAttribute("dir", "rtl");

    // Empty title validation shows per-field error and moves focus (intentionally triggers a 400 response)
    const preValidationErrors = consoleErrors.filter(
      (m) =>
        !m.includes("Applying inline style violates the following Content Security Policy") &&
        !m.includes("A tree hydrated but some attributes of the server rendered HTML didn't match"),
    );
    expect(preValidationErrors).toEqual([]);

    const savedTitleFr = await page.locator('[name="titleFr"]').inputValue();
    await page.locator('[name="titleFr"]').fill("");
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith(`/api/admin/courses/${courseId}`) &&
          r.request().method() === "PATCH" &&
          r.status() === 400,
      ),
      page.locator('#admin-course-information-form button[type="submit"]').click(),
    ]);
    await expect(page.locator("#admin-course-information-form").getByText(/3 caractères/)).toBeVisible();
    await expect(page.locator('[name="titleFr"]')).toBeFocused();
    consoleErrors.length = 0;

    // Restore title & add learning objectives
    await page.locator('[name="titleFr"]').fill(savedTitleFr);
    await page
      .locator('[name="objectivesFr"]')
      .fill("Observer objectivement\nAdapter la consigne");
    await page
      .locator('[name="objectivesAr"]')
      .fill("الملاحظة الموضوعية\nتكييف التعليمة");

    const infoSave = page.waitForResponse(
      (r) => r.url().endsWith(`/api/admin/courses/${courseId}`) && r.request().method() === "PATCH",
    );
    await page.locator('#admin-course-information-form button[type="submit"]').click();
    expect((await infoSave).status()).toBe(200);
    await expect(page.locator(".studio-autosave-pill.is-saved")).toBeVisible();

    // Create & publish final assessment from guided evaluation tab
    await page.locator(".studio-steps-desktop").getByRole("link", { name: /Évaluation/ }).click();
    await expect(page).toHaveURL(/section=evaluation/);
    await page.locator('.assessment-create-form [name="titleFr"]').fill("Évaluation finale guidée");
    await page.locator('.assessment-create-form [name="titleAr"]').fill("التقييم النهائي الموجه");
    await page.getByRole("button", { name: "Créer le quiz" }).click();

    await page.getByRole("button", { name: "Ajouter une question" }).click();
    const examQ = page.locator(".assessment-question-editor");
    await examQ.locator('[name="promptFr"]').fill("Quelle première action entreprendre ?");
    await examQ.locator('[name="promptAr"]').fill("ما أول خطوة ينبغي القيام بها؟");
    await examQ.locator('[name="optionFr-0"]').fill("Observer les faits");
    await examQ.locator('[name="optionAr-0"]').fill("ملاحظة الوقائع");
    await examQ.locator('[name="optionFr-1"]').fill("Interpréter vite");
    await examQ.locator('[name="optionAr-1"]').fill("التأويل السريع");
    await examQ.locator('[name="optionFr-2"]').fill("Ignorer le besoin");
    await examQ.locator('[name="optionAr-2"]').fill("تجاهل الحاجة");
    await examQ.locator('input[type="radio"][name="correct-answer"]').first().check();
    await examQ.getByRole("button", { name: "Enregistrer", exact: true }).click();

    const examPub = page.waitForResponse(
      (r) => r.url().includes("/publication") && r.request().method() === "POST",
    );
    await page.locator(".assessment-overview-actions").getByRole("button", { name: "Publier", exact: true }).click();
    expect((await examPub).status()).toBe(200);

    // Visit Publication step -> blockers cleared -> ready to publish -> publish!
    await page.locator(".studio-steps-desktop").getByRole("link", { name: /Publication/ }).click();
    await expect(page.getByText("La formation est prête à être publiée.")).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
    const publishCourseRes = page.waitForResponse(
      (r) => r.url().endsWith(`/api/admin/courses/${courseId}`) && r.request().method() === "PATCH",
    );
    await page.locator(".admin-publication-footer").getByRole("button", { name: "Publier", exact: true }).click();
    expect((await publishCourseRes).status()).toBe(200);
    await expect(page.locator(".admin-status.is-success").first()).toContainText("Publiée");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);

    // Check responsive breakpoints (375, 768, 1024, 1280, 1440) on editor page
    for (const width of [375, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);
    }

    const unexpectedErrors = consoleErrors.filter(
      (m) =>
        !m.includes("Applying inline style violates the following Content Security Policy") &&
        !m.includes("A tree hydrated but some attributes of the server rendered HTML didn't match"),
    );
    expect(unexpectedErrors).toEqual([]);
  } finally {
    if (courseId) {
      await db.query(`delete from courses where id = $1`, [courseId]);
    }
    await db.end();
    await admin.cleanup();
  }
});
