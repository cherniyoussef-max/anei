import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { Client } from "pg";
import { expect, test, type Page } from "@playwright/test";
import { reportScreenshotDir } from "./fixtures/report-dir";

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
const databaseUrl = process.env.TEST_DATABASE_URL;
const screenshotDir =
  process.env.ANEI_QA_SCREENSHOTS ||
  reportScreenshotDir("16-applications");

async function signInAssured(
  page: Page,
  db: Client,
  origin: string,
  email: string,
  password: string,
) {
  const response = await page.request.post("/api/auth/sign-in/email", {
    headers: { origin },
    data: { email, password },
  });
  expect(response.status()).toBe(200);
  const cookie = (await page.context().cookies()).find((item) => item.name.includes("session_token"));
  expect(cookie).toBeDefined();
  const token = decodeURIComponent(cookie!.value).split(".")[0];
  await db.query(
    `INSERT INTO auth_session_assurance (id, session_id, user_id, method, verified_at, completed_at, expires_at, created_at, updated_at)
     SELECT $1, id, user_id, 'EMAIL', now(), now(), expires_at, now(), now() FROM session WHERE token=$2
     ON CONFLICT(session_id) DO NOTHING`,
    [randomUUID(), token],
  );
}

async function checkNoOverflowAndShot(page: Page, name: string, width: number, height = 900) {
  await page.setViewportSize({ width, height });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width);
  await mkdir(screenshotDir, { recursive: true });
  await page.screenshot({ path: join(screenshotDir, `${name}.png`), fullPage: true });
}

test("learner applies by equivalence (AR 375, PDF upload), Verification admin reviews/interviews/approves level 2 (FR 1440), profile appears in directory", async ({
  browser,
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  test.skip(!databaseUrl || !baseURL, "TEST_DATABASE_URL and PLAYWRIGHT_BASE_URL are required.");
  if (!loopback.has(new URL(databaseUrl!).hostname) || !loopback.has(new URL(baseURL!).hostname)) {
    throw new Error("E2E requires loopback database and baseURL.");
  }

  const db = new Client({ connectionString: databaseUrl });
  await db.connect();

  const runTag = randomUUID().slice(0, 8);
  const learnerId = randomUUID();
  const otherUserId = randomUUID();
  const verifAdminId = randomUUID();
  const financeAdminId = randomUUID();
  const courseId = randomUUID();
  const assessmentId = randomUUID();
  const questionId = randomUUID();
  const optionCorrectId = randomUUID();
  const optionWrongId = randomUUID();

  const learnerName = `Salma E2E ${runTag}`;
  const learnerEmail = `learner-app-${runTag}@example.test`;
  const otherEmail = `other-user-${runTag}@example.test`;
  const verifEmail = `verif-admin-${runTag}@example.test`;
  const financeEmail = `finance-admin-${runTag}@example.test`;
  const password = `LocalTest!${randomUUID()}`;
  const origin = new URL(baseURL!).origin;

  const consoleErrors: string[] = [];
  page.on("pageerror", (err) => consoleErrors.push(err.message));

  try {
    await db.query(
      `INSERT INTO "user" (id, name, email, email_verified, role, locale, profile_type, created_at, updated_at)
       VALUES
         ($1, $2, $3, true, 'USER', 'ar', 'learner', now(), now()),
         ($4, 'Other User', $5, true, 'USER', 'fr', 'learner', now(), now()),
         ($6, 'Admin Verification', $7, true, 'ADMIN', 'fr', 'institution', now(), now()),
         ($8, 'Admin Finance', $9, true, 'ADMIN', 'fr', 'institution', now(), now())`,
      [
        learnerId,
        learnerName,
        learnerEmail,
        otherUserId,
        otherEmail,
        verifAdminId,
        verifEmail,
        financeAdminId,
        financeEmail,
      ],
    );

    const hashed = await hashPassword(password);
    await db.query(
      `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
       VALUES
         ($1, $2, 'credential', $2, $3, now(), now()),
         ($4, $5, 'credential', $5, $3, now(), now()),
         ($6, $7, 'credential', $7, $3, now(), now()),
         ($8, $9, 'credential', $9, $3, now(), now())`,
      [
        randomUUID(),
        learnerId,
        hashed,
        randomUUID(),
        otherUserId,
        randomUUID(),
        verifAdminId,
        randomUUID(),
        financeAdminId,
      ],
    );

    await db.query(
      `INSERT INTO persona_membership (id, user_id, persona, status, is_primary, created_at, updated_at)
       VALUES
         ($1, $2, 'STUDENT', 'ACTIVE', true, now(), now()),
         ($3, $4, 'STUDENT', 'ACTIVE', true, now(), now())`,
      [randomUUID(), learnerId, randomUUID(), otherUserId],
    );

    await db.query(
      `INSERT INTO admin_staff_role (user_id, role, granted_at)
       VALUES
         ($1, 'VERIFICATION', now()),
         ($2, 'FINANCE', now())`,
      [verifAdminId, financeAdminId],
    );

    // Seed published course + published equivalence assessment
    await db.query(
      `INSERT INTO courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, price_millimes, objectives, published, created_at, updated_at)
       VALUES ($1, $2, 'Examen Équivalence AVS', 'امتحان معادلة المرافق', 'Résumé', 'ملخص', 'Desc', 'وصف', 'AVS', 'intermediate', 'online', 'Formateur ANEI', 60, 0, '[]'::jsonb, true, now(), now())`,
      [courseId, `eq-avs-${runTag}`],
    );
    await db.query(
      `INSERT INTO learning_assessment (id, course_id, title_fr, title_ar, passing_score, max_attempts, published, created_at, updated_at)
       VALUES ($1, $2, 'Test Équivalence AVS', 'اختبار معادلة AVS', 70, 3, true, now(), now())`,
      [assessmentId, courseId],
    );
    await db.query(
      `INSERT INTO learning_question (id, assessment_id, prompt_fr, prompt_ar, type, position, points, created_at, updated_at)
       VALUES ($1, $2, 'Quel est le rôle principal d’un AVS ?', 'ما هو الدور الأساسي لمرافق الحياة المدرسية؟', 'SINGLE_CHOICE', 1, 10, now(), now())`,
      [questionId, assessmentId],
    );
    await db.query(
      `INSERT INTO learning_question_option (id, question_id, text_fr, text_ar, position, is_correct)
       VALUES
         ($1, $2, 'Accompagner l’inclusion scolaire', 'مرافقة الإدماج المدرسي', 1, true),
         ($3, $2, 'Remplacer le médecin traitant', 'تعويض الطبيب المعالج', 2, false)`,
      [optionCorrectId, questionId, optionWrongId],
    );

    // 1. Learner opens /ar/candidature at 375px, creates EQUIVALENCE draft, uploads PDF, submits
    await signInAssured(page, db, origin, learnerEmail, password);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/ar/candidature");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // Create draft (AVS + EQUIVALENCE already selected or pick explicitly)
    await page.locator('input[name="target"][value="AVS"]').check();
    await page.locator('input[name="path"][value="EQUIVALENCE"]').check();
    await page.locator("#app-city").fill("تونس");
    await page.locator("#eq-diploma").fill("الإجازة في التربية المختصة");
    await page.getByRole("button", { name: "إنشاء ملف الترشح" }).click();

    await expect(page.getByText("تم إنشاء مسودة الترشح")).toBeVisible();

    // Upload a valid PDF diploma
    const pdfBuffer = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n");
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: "diploma-test.pdf",
      mimeType: "application/pdf",
      buffer: pdfBuffer,
    });

    await expect(page.getByText("diploma-test.pdf")).toBeVisible();

    // Capture learner AR 375 screenshot before submitting
    await checkNoOverflowAndShot(page, "learner-candidature-ar-375", 375, 812);

    // Submit application
    await page.getByRole("button", { name: "تقديم طلبي" }).click();
    await expect(page.getByText("تم تقديم طلبكم بنجاح")).toBeVisible();

    const [docRow] = (
      await db.query<{ id: string }>(
        `SELECT id FROM application_document WHERE user_id = $1 LIMIT 1`,
        [learnerId],
      )
    ).rows;
    expect(docRow?.id).toBeTruthy();

    // 2. Security checks in separate contexts:
    // 2a. Another user gets 403 on learner's private document
    const otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();
    await signInAssured(otherPage, db, origin, otherEmail, password);
    const stolenDocRes = await otherPage.request.get(
      `/api/practitioner-applications/documents/${docRow.id}/file`,
    );
    expect(stolenDocRes.status()).toBe(403);
    await otherContext.close();

    // 2b. Non-VERIFICATION admin (FINANCE) gets 403 on verification board API
    const financeContext = await browser.newContext();
    const financePage = await financeContext.newPage();
    await signInAssured(financePage, db, origin, financeEmail, password);
    const financeBoardRes = await financePage.request.get("/api/admin/practitioner-applications");
    expect(financeBoardRes.status()).toBe(403);
    await financeContext.close();

    // 3. Verification admin logs in (FR 1440), reviews doc, assigns exam
    const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminContext.newPage();
    await signInAssured(adminPage, db, origin, verifEmail, password);
    await adminPage.goto("/fr/admin/verification");
    await expect(adminPage.getByRole("heading", { level: 1 })).toBeVisible();

    // Open applicant card in Kanban
    await adminPage.getByRole("button", { name: new RegExp(learnerName) }).click();
    const dialog = adminPage.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Open document via audit-logged signed URL & verify download works
    await dialog.getByRole("button", { name: "Ouvrir (URL signée)" }).click();
    const signedLink = dialog.getByRole("link", { name: /Lien signé temporaire prêt/ });
    await expect(signedLink).toBeVisible();
    const signedHref = await signedLink.getAttribute("href");
    expect(signedHref).toContain("token=");
    const signedDocRes = await adminPage.request.get(signedHref!);
    expect(signedDocRes.status()).toBe(200);

    // Accept document and advance to EXAM
    await dialog.getByRole("button", { name: "Accepter" }).click();
    await expect(dialog.getByText("ACCEPTED", { exact: true })).toBeVisible({ timeout: 15000 });
    await dialog.getByRole("button", { name: "Valider documents → Examen" }).click();
    await expect(dialog.locator("strong", { hasText: "EXAM" })).toBeVisible({ timeout: 15000 });

    // Assign equivalence assessment
    await dialog.getByLabel("Sélectionner un examen").selectOption(assessmentId);
    await dialog.getByRole("button", { name: "Assigner l’examen" }).click();
    await expect(dialog.getByText("ASSIGNED", { exact: true })).toBeVisible({ timeout: 15000 });

    // Screenshot of admin board with dialog open (or close first for board shot, then detail shot)
    await checkNoOverflowAndShot(adminPage, "admin-verification-detail-fr-1440", 1440, 900);

    // 4. Learner passes equivalence exam via real LMS endpoints
    const startAttemptRes = await page.request.post(
      `/api/learning/assessments/${assessmentId}/attempts`,
      { headers: { origin } },
    );
    expect(startAttemptRes.status()).toBe(200);
    const attemptJson = await startAttemptRes.json();
    const attemptId = attemptJson.attempt.id as string;

    const submitAttemptRes = await page.request.post(`/api/learning/attempts/${attemptId}/submit`, {
      headers: { origin },
      data: { answers: [{ questionId, optionIds: [optionCorrectId] }] },
    });
    expect(submitAttemptRes.status()).toBe(200);
    const submitJson = await submitAttemptRes.json();
    expect(submitJson.attempt.passed).toBe(true);

    // 5. Verification admin checks exam result, records PASSED interview (auto-transitions to DECISION), approves with level 2
    await dialog.getByRole("button", { name: "Vérifier résultat" }).click();
    await expect(dialog.getByText(/PASSED \(100%\)/)).toBeVisible({ timeout: 15000 });

    await dialog.getByRole("button", { name: "Passer à l’entretien" }).click();
    await expect(dialog.locator("strong", { hasText: "INTERVIEW" })).toBeVisible({ timeout: 15000 });
    await dialog.getByLabel("Statut de l’entretien").selectOption("PASSED");
    await dialog.getByRole("button", { name: "Enregistrer l’entretien" }).click();
    await expect(dialog.getByText("Entretien enregistré.")).toBeVisible({ timeout: 15000 });
    await expect(dialog.locator("strong", { hasText: "DECISION" })).toBeVisible({ timeout: 15000 });

    await dialog.getByLabel("Niveau attribué").selectOption("2");
    await dialog.getByRole("button", { name: "Approuver l’agrément" }).click();
    await expect(dialog.getByText(/Candidature approuvée/)).toBeVisible({ timeout: 15000 });

    await dialog.getByRole("button", { name: "Fermer" }).click();
    for (const width of [375, 768, 1024, 1280, 1440]) {
      await adminPage.setViewportSize({ width, height: 900 });
      const overflow = await adminPage.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow, `admin verification horizontal overflow at ${width}px`).toBe(false);
    }
    await checkNoOverflowAndShot(adminPage, "admin-verification-board-fr-1440", 1440, 900);

    // 6. Profile appears in public /fr/avs directory
    await adminPage.goto("/fr/avs");
    await expect(adminPage.getByText(learnerName)).toBeVisible();
    await adminContext.close();

    // 7. Also capture learner FR 1440 approved view & verify all 5 breakpoints
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/candidature");
    await expect(page.getByLabel("Mes agréments").getByText("Niveau 2 · Confirmé")).toBeVisible();
    for (const width of [375, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow, `learner candidature horizontal overflow at ${width}px`).toBe(false);
    }
    await checkNoOverflowAndShot(page, "learner-candidature-approved-fr-1440", 1440, 900);

    expect(consoleErrors).toEqual([]);
  } finally {
    await db
      .query(
        `DELETE FROM app_storage_files WHERE object_key IN (SELECT object_key FROM application_document WHERE user_id = ANY($1::text[]))`,
        [[learnerId, otherUserId, verifAdminId, financeAdminId]],
      )
      .catch(() => undefined);
    await db.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [
      [learnerId, otherUserId, verifAdminId, financeAdminId],
    ]).catch(() => undefined);
    await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]).catch(() => undefined);
    await db.end();
  }
});

test("Round 1: verification admin cannot act on own application via any admin route (403 OWN_APPLICATION) or board UI", async ({
  browser,
  page,
  baseURL,
}) => {
  test.setTimeout(120_000);
  test.skip(!databaseUrl || !baseURL, "TEST_DATABASE_URL and PLAYWRIGHT_BASE_URL are required.");
  if (!loopback.has(new URL(databaseUrl!).hostname) || !loopback.has(new URL(baseURL!).hostname)) {
    throw new Error("E2E requires loopback database and baseURL.");
  }

  const db = new Client({ connectionString: databaseUrl });
  await db.connect();

  const runTag = randomUUID().slice(0, 8);
  const selfAdminId = randomUUID();
  const peerAdminId = randomUUID();
  const selfEmail = `self-verif-${runTag}@example.test`;
  const peerEmail = `peer-verif-${runTag}@example.test`;
  const selfName = `Self Admin ${runTag}`;
  const password = "TestPassword!2026";
  const passwordHash = await hashPassword(password);
  const origin = new URL(baseURL!).origin;

  const insertUser = async (id: string, email: string, name: string) => {
    await db.query(
      `INSERT INTO "user" (id, name, email, email_verified, role, locale, profile_type, created_at, updated_at)
       VALUES ($1, $2, $3, true, 'ADMIN', 'fr', 'learner', now(), now())`,
      [id, name, email],
    );
    await db.query(
      `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
       VALUES ($1, $2, 'credential', $3, $4, now(), now())`,
      [randomUUID(), id, id, passwordHash],
    );
    await db.query(
      `INSERT INTO admin_staff_role (user_id, role, granted_at)
       VALUES ($1, 'VERIFICATION', now())`,
      [id],
    );
  };

  try {
    await insertUser(selfAdminId, selfEmail, selfName);
    await insertUser(peerAdminId, peerEmail, `Peer Admin ${runTag}`);

    // Self admin applies cleanly via API
    await signInAssured(page, db, origin, selfEmail, password);

    const createRes = await page.request.post("/api/practitioner-applications", {
      headers: { origin },
      data: {
        target: "AVS",
        path: "EQUIVALENCE",
        locale: "fr",
        equivalenceDiplomaTitle: "Master Pédagogie",
      },
    });
    expect(createRes.status()).toBe(201);
    const appId = (await createRes.json()).application.id as string;

    const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
    const uploadRes = await page.request.post(`/api/practitioner-applications/${appId}/documents`, {
      headers: { origin },
      multipart: {
        type: "DIPLOMA",
        file: { name: "diploma-self.pdf", mimeType: "application/pdf", buffer: pdfBytes },
      },
    });
    expect(uploadRes.status()).toBe(201);
    const docId = (await uploadRes.json()).document.id as string;

    const submitRes = await page.request.post(`/api/practitioner-applications/${appId}/submit`, {
      headers: { origin },
    });
    expect(submitRes.status()).toBe(200);

    // Every admin mutation route refuses own application with HTTP 403 OWN_APPLICATION
    const selfChecks: Array<Promise<{ route: string; status: number; error?: string }>> = [
      page.request
        .post(`/api/admin/practitioner-applications/${appId}/documents/${docId}/open-url`, {
          headers: { origin },
          data: { reason: "Trying own doc" },
        })
        .then(async (r) => ({ route: "open-url", status: r.status(), error: (await r.json()).error })),
      page.request
        .post(`/api/admin/practitioner-applications/${appId}/documents/${docId}/review`, {
          headers: { origin },
          data: { decision: "ACCEPTED" },
        })
        .then(async (r) => ({ route: "review", status: r.status(), error: (await r.json()).error })),
      page.request
        .post(`/api/admin/practitioner-applications/${appId}/advance`, {
          headers: { origin },
          data: { toStatus: "EXAM" },
        })
        .then(async (r) => ({ route: "advance", status: r.status(), error: (await r.json()).error })),
      page.request
        .post(`/api/admin/practitioner-applications/${appId}/assign-exam`, {
          headers: { origin },
          data: { action: "assign", assessmentId: randomUUID() },
        })
        .then(async (r) => ({ route: "assign-exam", status: r.status(), error: (await r.json()).error })),
      page.request
        .post(`/api/admin/practitioner-applications/${appId}/assign-exam`, {
          headers: { origin },
          data: { action: "sync" },
        })
        .then(async (r) => ({ route: "assign-exam sync", status: r.status(), error: (await r.json()).error })),
      page.request
        .post(`/api/admin/practitioner-applications/${appId}/interview`, {
          headers: { origin },
          data: { interviewStatus: "PASSED", score: 100 },
        })
        .then(async (r) => ({ route: "interview", status: r.status(), error: (await r.json()).error })),
      page.request
        .post(`/api/admin/practitioner-applications/${appId}/decision`, {
          headers: { origin },
          data: { decision: "APPROVE", level: 3 },
        })
        .then(async (r) => ({ route: "decision APPROVE", status: r.status(), error: (await r.json()).error })),
      page.request
        .post(`/api/admin/practitioner-applications/${appId}/decision`, {
          headers: { origin },
          data: { decision: "REJECT", reason: "Self reject" },
        })
        .then(async (r) => ({ route: "decision REJECT", status: r.status(), error: (await r.json()).error })),
    ];

    for (const check of await Promise.all(selfChecks)) {
      expect(check.status, `${check.route} status`).toBe(403);
      expect(check.error, `${check.route} error`).toBe("OWN_APPLICATION");
    }

    // Board UI shows "Votre candidature" badge & disables action buttons for self admin
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/admin/verification");
    const ownCard = page.getByRole("button", { name: new RegExp(selfName) });
    await expect(ownCard.getByText("Votre candidature")).toBeVisible();
    await ownCard.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Votre candidature", { exact: true })).toBeVisible();
    await expect(dialog.getByText(/Vous ne pouvez pas instruire ni approuver votre propre candidature/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Ouvrir (URL signée)" })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Accepter" })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Refuser" })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Valider documents → Examen" })).toBeDisabled();
    await checkNoOverflowAndShot(page, "admin-verification-own-application-fr-1440", 1440, 900);
    await dialog.getByRole("button", { name: "Fermer" }).click();

    // Peer admin context DOES NOT see "Votre candidature" and CAN act on the same application
    const peerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const peerPage = await peerContext.newPage();
    await signInAssured(peerPage, db, origin, peerEmail, password);
    const peerAcceptRes = await peerPage.request.post(
      `/api/admin/practitioner-applications/${appId}/documents/${docId}/review`,
      { headers: { origin }, data: { decision: "ACCEPTED" } },
    );
    expect(peerAcceptRes.status()).toBe(200);
    await peerContext.close();
  } finally {
    await db
      .query(
        `DELETE FROM app_storage_files WHERE object_key IN (SELECT object_key FROM application_document WHERE user_id = ANY($1::text[]))`,
        [[selfAdminId, peerAdminId]],
      )
      .catch(() => undefined);
    await db.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [[selfAdminId, peerAdminId]]).catch(() => undefined);
    await db.end();
  }
});

