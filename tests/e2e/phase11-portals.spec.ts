import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  verifyIsolatedRunDatabaseOwnership,
} from "./fixtures/isolated-auth";

const SEED_LEARNER_PASSWORD = process.env.TEST_LEARNER_PASSWORD ?? "DemoLearner!2026";

async function withIsolatedDb<T>(run: (db: Client) => Promise<T>): Promise<T> {
  const db = new Client({ connectionString: getTestDbUrl() });
  await db.connect();
  try {
    await verifyIsolatedRunDatabaseOwnership(db);
    return await run(db);
  } finally {
    await db.end();
  }
}

async function capturePhase11Screenshot(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  const dir = process.env.ANEI_P11_SCREENSHOT_DIR?.trim();
  const target = dir
    ? path.join(dir, `${name}-${testInfo.project.name}.png`)
    : testInfo.outputPath(`${name}-${testInfo.project.name}.png`);
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
  }
  await page.screenshot({ path: target, fullPage: testInfo.project.name === "chromium" });
}

async function assertNoHorizontalOverflowAcrossWidths(
  page: Page,
  testInfo: TestInfo,
  widths: number[],
): Promise<void> {
  if (testInfo.project.name === "mobile-chromium") {
    await page.setViewportSize({ width: 375, height: 812 });
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
    return;
  }

  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(
      metrics.scrollWidth,
      `horizontal overflow detected at ${width}px (scrollWidth=${metrics.scrollWidth}, clientWidth=${metrics.clientWidth})`,
    ).toBeLessThanOrEqual(metrics.clientWidth);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.describe("Phase 11 Portals: routing, persona/org authorization, isolation, FR/AR RTL & responsiveness", () => {
  test("Student & Teacher portals enforce /portal entries, shared-course cross-org cohort & KPI isolation, pending-review & wrong-persona denial, profile non-escalation, FR/AR RTL and responsive breakpoints", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const suffix = randomUUID().replace(/-/g, "").slice(0, 10);

    const orgAId = randomUUID();
    const orgBId = randomUUID();
    const sharedCourseId = randomUUID();
    const cohortAId = randomUUID();
    const cohortBId = randomUUID();
    const cohortNullId = randomUUID();
    const enrAId = randomUUID();
    const enrBId = randomUUID();
    const enrNullId = randomUUID();
    const cohortNameA = `Cohorte Alpha ${suffix}`;
    const cohortNameB = `Cohorte Beta ${suffix}`;
    const cohortNameNull = `Cohorte SansOrg ${suffix}`;

    const admin = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `p11-adm-${suffix}`,
      name: `Admin P11 ${suffix}`,
    });
    const teacherA = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-ta-${suffix}`,
      name: `Formateur Alpha ${suffix}`,
      personaOverride: { persona: "TEACHER", status: "ACTIVE" },
    });
    const teacherB = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-tb-${suffix}`,
      name: `Formateur Beta ${suffix}`,
      personaOverride: { persona: "TEACHER", status: "ACTIVE" },
    });
    const pendingTeacher = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-tp-${suffix}`,
      name: `Formateur En Attente ${suffix}`,
      personaOverride: { persona: "TEACHER", status: "PENDING_REVIEW" },
    });
    const studentA = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-sa-${suffix}`,
      name: `Apprenant Un ${suffix}`,
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });
    const studentB = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-sb-${suffix}`,
      name: `Apprenant Deux ${suffix}`,
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });
    const studentNull = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-sn-${suffix}`,
      name: `Apprenant NullOrg ${suffix}`,
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });

    try {
      await withIsolatedDb(async (db) => {
        await db.query(
          `INSERT INTO organization (id, name, slug, status, created_at, updated_at)
           VALUES
             ($1, $2, $3, 'ACTIVE', now(), now()),
             ($4, $5, $6, 'ACTIVE', now(), now())`,
          [orgAId, `Centre Formation A ${suffix}`, `p11-tca-${suffix}`, orgBId, `Centre Formation B ${suffix}`, `p11-tcb-${suffix}`],
        );

        await db.query(
          `INSERT INTO courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, price_millimes, published, objectives, created_at, updated_at)
           VALUES
             ($1, $2, $3, $4, 'Résumé', 'ملخص', 'Description', 'وصف', 'inclusion', 'beginner', 'online', 'Formateur ANEI', 120, 0, true, '{"fr":[],"ar":[]}'::jsonb, now(), now())`,
          [
            sharedCourseId,
            `p11-shared-course-${suffix}`,
            `Module Pédagogique Partagé ${suffix}`,
            `الوحدة المشتركة ${suffix}`,
          ],
        );

        // One shared course, assigned separately by organization (teacherA ACTIVE on orgA + ENDED on orgB; teacherB ACTIVE on orgB)
        await db.query(
          `INSERT INTO teacher_course_assignment (id, teacher_user_id, course_id, organization_id, status, created_by, created_at, updated_at)
           VALUES
             ($1, $2, $3, $4, 'ACTIVE', $5, now(), now()),
             ($6, $2, $3, $7, 'ENDED', $5, now(), now()),
             ($8, $9, $3, $7, 'ACTIVE', $5, now(), now())`,
          [
            randomUUID(),
            teacherA.userId,
            sharedCourseId,
            orgAId,
            admin.userId,
            randomUUID(),
            orgBId,
            randomUUID(),
            teacherB.userId,
          ],
        );

        await db.query(
          `INSERT INTO cohort (id, course_id, organization_id, name, status, capacity, created_by_user_id, created_at, updated_at)
           VALUES
             ($1, $2, $3, $4, 'ACTIVE', 15, $5, now(), now()),
             ($6, $2, $7, $8, 'ACTIVE', 15, $5, now(), now()),
             ($9, $2, null, $10, 'ACTIVE', 15, $5, now(), now())`,
          [
            cohortAId,
            sharedCourseId,
            orgAId,
            cohortNameA,
            admin.userId,
            cohortBId,
            orgBId,
            cohortNameB,
            cohortNullId,
            cohortNameNull,
          ],
        );

        await db.query(
          `INSERT INTO enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
           VALUES
             ($1, $2, $3, 'active', 0, now()),
             ($4, $5, $3, 'active', 0, now()),
             ($6, $7, $3, 'active', 0, now())`,
          [enrAId, studentA.userId, sharedCourseId, enrBId, studentB.userId, enrNullId, studentNull.userId],
        );

        await db.query(
          `INSERT INTO cohort_membership (id, cohort_id, enrollment_id, created_at)
           VALUES ($1, $2, $3, now()), ($4, $5, $6, now()), ($7, $8, $9, now())`,
          [randomUUID(), cohortAId, enrAId, randomUUID(), cohortBId, enrBId, randomUUID(), cohortNullId, enrNullId],
        );
      });

      // 1. STUDENT: /portal/student, wrong-persona denial, profile self-escalation blocked, admin persona API blocked
      await signInWithIsolatedUser(page, studentA, SEED_LEARNER_PASSWORD);
      await page.goto("/fr/portal/student");
      await page.waitForURL(/\/fr\/dashboard/, { timeout: 20_000 });
      await expect(page.locator("main")).toBeVisible();

      for (const forbidden of [
        "/fr/teacher",
        "/fr/teacher/cohortes",
        "/fr/avs/espace",
        "/fr/parent",
        "/fr/specialist",
        "/fr/organization",
      ]) {
        await page.goto(forbidden);
        await page.waitForURL(/\/fr\/dashboard/, { timeout: 20_000 });
      }

      const escalateProfileRes = await page.request.patch("/api/account/profile", {
        data: {
          firstName: "Apprenant",
          lastName: `Un ${suffix}`,
          country: "Tunisie",
          governorate: "Tunis",
          city: "Tunis",
          preferredLocale: "fr",
          educationLevel: "Licence",
          institutionName: "Université",
          requestedPersona: "TEACHER",
        },
      });
      expect(escalateProfileRes.status()).toBe(400);

      const nonAdminPersonaRes = await page.request.patch(`/api/admin/users/${studentA.userId}/personas`, {
        data: { persona: "TEACHER", status: "ACTIVE" },
      });
      expect(nonAdminPersonaRes.status()).toBe(403);

      // 2. PENDING_REVIEW teacher: blocked at /teacher and /portal/teacher -> /pending-review
      await page.context().clearCookies();
      await signInWithIsolatedUser(page, pendingTeacher, SEED_LEARNER_PASSWORD);
      await page.goto("/fr/portal/teacher");
      await page.waitForURL(/\/fr\/pending-review/, { timeout: 20_000 });
      await expect(page.getByText(cohortNameA)).toHaveCount(0);

      // 3. ACTIVE Teacher A on shared course (orgA): tenant-scoped dashboard KPI counts (1, 1) + roster isolation
      await page.context().clearCookies();
      await signInWithIsolatedUser(page, teacherA, SEED_LEARNER_PASSWORD);
      await page.goto("/fr/portal/teacher");
      await page.waitForURL(/\/fr\/teacher$/, { timeout: 20_000 });
      await expect(page.locator("h1")).toContainText("Bonjour, Formateur");
      await expect(
        page.locator("main div").filter({ hasText: /^Cohortes\s*1$/ }).first(),
      ).toBeVisible();
      await expect(
        page.locator("main div").filter({ hasText: /^Apprenants autorisés\s*1$/ }).first(),
      ).toBeVisible();

      // Cross-persona denial for TEACHER -> /specialist
      await page.goto("/fr/specialist");
      await page.waitForURL(/\/fr\/teacher/, { timeout: 20_000 });

      await page.goto("/fr/teacher/cohortes");
      await expect(page.getByText(cohortNameA)).toBeVisible();
      if (testInfo.project.name === "chromium") {
        await expect(page.getByRole("cell", { name: studentA.name })).toBeVisible();
        await expect(page.getByRole("cell", { name: studentA.email })).toBeVisible();
      } else {
        await expect(page.locator("ul.md\\:hidden").getByText(studentA.name)).toBeVisible();
        await expect(page.locator("ul.md\\:hidden").getByText(studentA.email)).toBeVisible();
      }
      await expect(page.getByText(cohortNameB)).toHaveCount(0);
      await expect(page.getByText(cohortNameNull)).toHaveCount(0);
      await expect(page.getByText(studentB.name)).toHaveCount(0);
      await expect(page.getByText(studentB.email)).toHaveCount(0);
      await expect(page.getByText(studentNull.name)).toHaveCount(0);
      await expect(page.getByText(studentNull.email)).toHaveCount(0);

      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);

      // Keyboard Tab focus check
      await page.keyboard.press("Tab");
      const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? "");
      expect(["A", "BUTTON", "MAIN", "INPUT"]).toContain(activeTag);

      if (testInfo.project.name === "chromium") {
        await page.setViewportSize({ width: 1440, height: 900 });
        await capturePhase11Screenshot(page, testInfo, "teacher-cohortes-fr-desktop");
      } else {
        await capturePhase11Screenshot(page, testInfo, "teacher-cohortes-fr-mobile");
      }

      // Switch to Arabic RTL via UI locale switcher (preserves /teacher/cohortes) and test reduced-motion
      await page.emulateMedia({ reducedMotion: "reduce" });
      if (testInfo.project.name === "mobile-chromium") {
        await page.getByTestId("app-bottom-nav").getByRole("button", { name: "Plus" }).click();
      }
      await page.getByRole("link", { name: "Passer l’interface en arabe" }).first().click();
      await page.waitForURL(/\/ar\/teacher\/cohortes/, { timeout: 20_000 });
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.locator("html")).toHaveAttribute("lang", "ar");
      await expect(page.getByText(cohortNameA)).toBeVisible();
      await expect(page.getByText(cohortNameB)).toHaveCount(0);
      await expect(page.getByText(studentB.name)).toHaveCount(0);
      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);

      if (testInfo.project.name === "chromium") {
        await page.setViewportSize({ width: 1440, height: 900 });
        await capturePhase11Screenshot(page, testInfo, "teacher-cohortes-ar-rtl-desktop");
      } else {
        await capturePhase11Screenshot(page, testInfo, "teacher-cohortes-ar-rtl-mobile");
      }

      // 4. Reverse check: ACTIVE Teacher B on same shared course sees ONLY Org B cohort/student
      await page.context().clearCookies();
      await signInWithIsolatedUser(page, teacherB, SEED_LEARNER_PASSWORD);
      await page.goto("/fr/teacher/cohortes");
      await expect(page.getByText(cohortNameB)).toBeVisible();
      await expect(page.getByText(cohortNameA)).toHaveCount(0);
      await expect(page.getByText(cohortNameNull)).toHaveCount(0);
      await expect(page.getByText(studentA.name)).toHaveCount(0);
      await expect(page.getByText(studentA.email)).toHaveCount(0);
    } finally {
      await withIsolatedDb(async (db) => {
        await db.query(`DELETE FROM cohort_membership WHERE cohort_id = ANY($1::text[])`, [
          [cohortAId, cohortBId, cohortNullId],
        ]);
        await db.query(`DELETE FROM enrollments WHERE id = ANY($1::text[])`, [[enrAId, enrBId, enrNullId]]);
        await db.query(`DELETE FROM cohort WHERE id = ANY($1::text[])`, [[cohortAId, cohortBId, cohortNullId]]);
        await db.query(`DELETE FROM teacher_course_assignment WHERE course_id = $1`, [sharedCourseId]);
        await db.query(`DELETE FROM courses WHERE id = $1`, [sharedCourseId]);
        await db.query(`DELETE FROM organization WHERE id = ANY($1::text[])`, [[orgAId, orgBId]]);
      });
      await Promise.all([
        admin.cleanup(),
        teacherA.cleanup(),
        teacherB.cleanup(),
        pendingTeacher.cleanup(),
        studentA.cleanup(),
        studentB.cleanup(),
        studentNull.cleanup(),
      ]);
    }
  });

  test("AVS, Parent & Specialist portals enforce /portal entries, user-scoped relationships, repaired /specialist/patients -> messages route, and FR/AR RTL", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
    const avsAssignId = randomUUID();
    const parentLinkId = randomUUID();
    const specAssignId = randomUUID();
    const convId = randomUUID();

    const admin = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `p11-c-adm-${suffix}`,
      name: `Admin Care ${suffix}`,
    });
    const child1 = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-ch1-${suffix}`,
      name: `Enfant Suivi ${suffix}`,
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });
    const child2 = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-ch2-${suffix}`,
      name: `Enfant Tiers ${suffix}`,
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });
    const avsUser = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-avs-${suffix}`,
      name: `Accompagnant ${suffix}`,
      personaOverride: { persona: "AVS", status: "ACTIVE" },
    });
    const parentUser = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-par-${suffix}`,
      name: `Parent ${suffix}`,
      personaOverride: { persona: "PARENT", status: "ACTIVE" },
    });
    const specialistUser = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-sp-${suffix}`,
      name: `Spécialiste ${suffix}`,
      personaOverride: { persona: "SPECIALIST", status: "ACTIVE" },
    });

    try {
      await withIsolatedDb(async (db) => {
        await db.query(
          `INSERT INTO avs_student_assignment (id, avs_user_id, student_user_id, status, start_date, requires_verified_parent, created_by, created_at, updated_at)
           VALUES ($1, $2, $3, 'ACTIVE', now(), false, $4, now(), now())`,
          [avsAssignId, avsUser.userId, child1.userId, admin.userId],
        );

        await db.query(
          `INSERT INTO parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
           VALUES ($1, $2, $3, 'MOTHER', 'ACTIVE', 'ADMIN', 'VERIFIED_BY_ADMIN', now(), $4, now(), now())`,
          [parentLinkId, parentUser.userId, child1.userId, admin.userId],
        );

        await db.query(
          `INSERT INTO specialist_student_assignment (id, specialist_user_id, student_user_id, status, start_date, created_by, requested_by_user_id, consent_accepted_at, requires_verified_parent, created_at, updated_at)
           VALUES ($1, $2, $3, 'ACTIVE', now(), $4, $5, now(), true, now(), now())`,
          [specAssignId, specialistUser.userId, child1.userId, admin.userId, parentUser.userId],
        );

        await db.query(
          `INSERT INTO care_conversation (id, specialist_user_id, student_user_id, care_relationship_id, status, created_at, updated_at)
           VALUES ($1, $2, $3, $4, 'OPEN', now(), now())`,
          [convId, specialistUser.userId, child1.userId, specAssignId],
        );

        await db.query(
          `INSERT INTO care_conversation_participant (id, conversation_id, user_id, role, created_at)
           VALUES
             ($1, $2, $3, 'SPECIALIST', now()),
             ($4, $2, $5, 'PARENT', now())`,
          [randomUUID(), convId, specialistUser.userId, randomUUID(), parentUser.userId],
        );
      });

      // 1. AVS portal & /portal/avs + wrong-persona denial
      await signInWithIsolatedUser(page, avsUser, SEED_LEARNER_PASSWORD);
      await page.goto("/fr/portal/avs");
      await page.waitForURL(/\/fr\/avs\/espace/, { timeout: 20_000 });
      await expect(page.getByText(child1.name)).toBeVisible();
      await expect(page.getByText(child2.name)).toHaveCount(0);
      await page.goto("/fr/parent");
      await page.waitForURL(/\/fr\/avs\/espace/, { timeout: 20_000 });

      // 2. Parent portal & /portal/parent + /parent/enfants scoping + wrong-persona denial
      await page.context().clearCookies();
      await signInWithIsolatedUser(page, parentUser, SEED_LEARNER_PASSWORD);
      await page.goto("/fr/portal/parent");
      await page.waitForURL(/\/fr\/parent/, { timeout: 20_000 });
      await page.goto("/fr/parent/enfants");
      await expect(page.getByText(child1.name).first()).toBeVisible();
      await expect(page.getByText(child2.name)).toHaveCount(0);
      await page.goto("/fr/teacher");
      await page.waitForURL(/\/fr\/parent/, { timeout: 20_000 });

      // 3. Specialist portal + repaired /specialist/patients -> messaging route + FR/AR RTL & responsiveness
      await page.context().clearCookies();
      await signInWithIsolatedUser(page, specialistUser, SEED_LEARNER_PASSWORD);
      await page.goto("/fr/portal/specialist");
      await page.waitForURL(/\/fr\/specialist/, { timeout: 20_000 });

      const patientsRes = await page.goto("/fr/specialist/patients");
      expect(patientsRes?.status()).toBe(200);
      await expect(page.getByText(child1.name).first()).toBeVisible();
      await expect(page.getByText(child2.name)).toHaveCount(0);

      const chatLink = page.locator(`a[href*="/specialist/messages/${convId}"]`).first();
      await expect(chatLink).toBeVisible();
      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);

      if (testInfo.project.name === "chromium") {
        await page.setViewportSize({ width: 1440, height: 900 });
        await capturePhase11Screenshot(page, testInfo, "specialist-patients-fr-desktop");
      } else {
        await capturePhase11Screenshot(page, testInfo, "specialist-patients-fr-mobile");
      }

      await page.goto("/ar/specialist/patients");
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.getByText(child1.name).first()).toBeVisible();
      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);

      if (testInfo.project.name === "chromium") {
        await page.setViewportSize({ width: 1440, height: 900 });
        await capturePhase11Screenshot(page, testInfo, "specialist-patients-ar-rtl-desktop");
      } else {
        await capturePhase11Screenshot(page, testInfo, "specialist-patients-ar-rtl-mobile");
      }

      // Click into care conversation from repaired /specialist/patients route
      const convRes = await page.goto(`/fr/specialist/messages/${convId}`);
      expect(convRes?.status()).toBe(200);
    } finally {
      await withIsolatedDb(async (db) => {
        await db.query(`DELETE FROM care_conversation_participant WHERE conversation_id = $1`, [convId]);
        await db.query(`DELETE FROM care_conversation WHERE id = $1`, [convId]);
        await db.query(`DELETE FROM specialist_student_assignment WHERE id = $1`, [specAssignId]);
        await db.query(`DELETE FROM parent_student_link WHERE id = $1`, [parentLinkId]);
        await db.query(`DELETE FROM avs_student_assignment WHERE id = $1`, [avsAssignId]);
      });
      await Promise.all([
        admin.cleanup(),
        child1.cleanup(),
        child2.cleanup(),
        avsUser.cleanup(),
        parentUser.cleanup(),
        specialistUser.cleanup(),
      ]);
    }
  });

  test("Organization portal authorizes active org members without ORGANIZATION persona, enforces role scopes, denies revoked/cross-org/suspended access, keeps shell links safe, and supports FR/AR RTL", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
    const orgAId = randomUUID();
    const orgBId = randomUUID();
    const orgSuspId = randomUUID();
    const missingOrgId = randomUUID();
    const courseId = randomUUID();
    const cohortAId = randomUUID();
    const crmEmail = `crm-secret-${suffix}@example.test`;
    const cohortName = `Cohorte Org ${suffix}`;

    const admin = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `p11-o-adm-${suffix}`,
      name: `Admin Org ${suffix}`,
    });
    // Membership-only users with STUDENT persona only (no ORGANIZATION persona)
    const ownerA = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-oa-${suffix}`,
      name: `Directrice Org A ${suffix}`,
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });
    // Staff member whose persona_membership row is deleted completely in PG
    const staffA = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-sa-${suffix}`,
      name: `Collaboratrice Org A ${suffix}`,
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });
    const viewerA = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-va-${suffix}`,
      name: `Observateur Org A ${suffix}`,
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });
    const revokedA = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-ra-${suffix}`,
      name: `Membre Revoque A ${suffix}`,
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });
    const ownerB = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-ob-${suffix}`,
      name: `Directrice Org B ${suffix}`,
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });

    try {
      await withIsolatedDb(async (db) => {
        // Ensure staffA has literally zero persona_membership rows (pure org membership access)
        await db.query(`DELETE FROM persona_membership WHERE user_id = $1`, [staffA.userId]);

        await db.query(
          `INSERT INTO organization (id, name, slug, status, created_at, updated_at)
           VALUES
             ($1, $2, $3, 'ACTIVE', now(), now()),
             ($4, $5, $6, 'ACTIVE', now(), now()),
             ($7, $8, $9, 'SUSPENDED', now(), now())`,
          [
            orgAId,
            `Institut Inclusif A ${suffix}`,
            `p11-org-a-${suffix}`,
            orgBId,
            `Institut Inclusif B ${suffix}`,
            `p11-org-b-${suffix}`,
            orgSuspId,
            `Institut Suspendu ${suffix}`,
            `p11-org-s-${suffix}`,
          ],
        );

        await db.query(
          `INSERT INTO organization_membership (id, organization_id, user_id, role, status, created_at, updated_at)
           VALUES
             ($1, $2, $3, 'OWNER', 'ACTIVE', now(), now()),
             ($4, $2, $5, 'STAFF', 'ACTIVE', now(), now()),
             ($6, $2, $7, 'VIEWER', 'ACTIVE', now(), now()),
             ($8, $2, $9, 'STAFF', 'REVOKED', now(), now()),
             ($10, $11, $12, 'OWNER', 'ACTIVE', now(), now()),
             ($13, $14, $3, 'OWNER', 'ACTIVE', now(), now())`,
          [
            randomUUID(),
            orgAId,
            ownerA.userId,
            randomUUID(),
            staffA.userId,
            randomUUID(),
            viewerA.userId,
            randomUUID(),
            revokedA.userId,
            randomUUID(),
            orgBId,
            ownerB.userId,
            randomUUID(),
            orgSuspId,
          ],
        );

        await db.query(
          `INSERT INTO courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, price_millimes, published, objectives, created_at, updated_at)
           VALUES ($1, $2, 'Formation Org', 'تكوين المؤسسة', 'Résumé', 'ملخص', 'Desc', 'وصف', 'inclusion', 'beginner', 'online', 'Formateur ANEI', 120, 0, true, '{"fr":[],"ar":[]}'::jsonb, now(), now())`,
          [courseId, `p11-oc-${suffix}`],
        );

        await db.query(
          `INSERT INTO cohort (id, course_id, organization_id, name, status, capacity, created_by_user_id, created_at, updated_at)
           VALUES ($1, $2, $3, $4, 'ACTIVE', 25, $5, now(), now())`,
          [cohortAId, courseId, orgAId, cohortName, admin.userId],
        );

        await db.query(
          `INSERT INTO crm_contact (id, organization_id, first_name, last_name, email, status, created_by_user_id, created_at, updated_at)
           VALUES ($1, $2, 'Contact', 'Confidentiel', $3, 'ACTIVE', $4, now(), now())`,
          [randomUUID(), orgAId, crmEmail, ownerA.userId],
        );
      });

      // 1. Cross-org denial & unknown org ID: Owner B (without ORGANIZATION persona) cannot access Org A or missing org
      await signInWithIsolatedUser(page, ownerB, SEED_LEARNER_PASSWORD);
      const crossOrgRes = await page.goto(`/fr/organization/${orgAId}`);
      expect([200, 404]).toContain(crossOrgRes?.status() ?? 0);
      await expect(page.getByRole("heading", { name: "Page introuvable" })).toBeVisible();
      await expect(page.getByText(`Institut Inclusif A ${suffix}`)).toHaveCount(0);
      await expect(page.getByText(crmEmail)).toHaveCount(0);
      await expect(page.getByText(cohortName)).toHaveCount(0);

      const crossPortalRes = await page.goto(`/fr/portal/organization/${orgAId}`);
      expect([200, 404]).toContain(crossPortalRes?.status() ?? 0);
      await expect(page.getByRole("heading", { name: /Page introuvable|introuvable/i })).toBeVisible();
      await expect(page.getByText(crmEmail)).toHaveCount(0);

      const missingOrgRes = await page.goto(`/fr/organization/${missingOrgId}`);
      expect([200, 404]).toContain(missingOrgRes?.status() ?? 0);
      await expect(page.getByRole("heading", { name: "Page introuvable" })).toBeVisible();

      // 2. Revoked member: denied on org index, portal index, and tenant workspace without leakage
      await page.context().clearCookies();
      await signInWithIsolatedUser(page, revokedA, SEED_LEARNER_PASSWORD);
      await page.goto("/fr/organization");
      await page.waitForURL(/\/fr\/dashboard$/, { timeout: 20_000 });
      await page.goto("/fr/portal/organization");
      await page.waitForURL(/\/fr\/dashboard$/, { timeout: 20_000 });

      await page.goto(`/fr/organization/${orgAId}`);
      await page.waitForURL(/\/fr\/dashboard$/, { timeout: 20_000 });
      await expect(page.getByText(`Institut Inclusif A ${suffix}`)).toHaveCount(0);
      await expect(page.getByText(crmEmail)).toHaveCount(0);

      const revokedPortalRes = await page.goto(`/fr/portal/organization/${orgAId}`);
      expect([200, 404]).toContain(revokedPortalRes?.status() ?? 0);
      await expect(page.getByRole("heading", { name: "Page introuvable" })).toBeVisible();
      await expect(page.getByText(`Institut Inclusif A ${suffix}`)).toHaveCount(0);
      await expect(page.getByText(crmEmail)).toHaveCount(0);

      // 3. VIEWER A (no ORGANIZATION persona): reaches Org A cohorts, NEVER sees CRM email or ownerA PII, shell has no persona-only links
      await page.context().clearCookies();
      await signInWithIsolatedUser(page, viewerA, SEED_LEARNER_PASSWORD);
      await page.goto(`/fr/organization/${orgAId}`);
      await expect(page.getByRole("heading", { name: `Institut Inclusif A ${suffix}` })).toBeVisible();
      await expect(page.getByText(cohortName)).toBeVisible();
      await expect(page.getByRole("status")).toBeVisible();
      await expect(page.getByText(crmEmail)).toHaveCount(0);
      await expect(page.getByText(ownerA.email)).toHaveCount(0);
      await expect(page.locator('a[href*="/organization/partenariat"]')).toHaveCount(0);
      await expect(page.locator('a[href*="/organization/profil"]')).toHaveCount(0);

      // 4. STAFF A (literally ZERO persona_membership rows): reaches /portal -> /organization & tenant workspace in FR & AR RTL,
      // sees staff panels (members + CRM), does NOT see MANAGER-only teachers panel, and shell links never break
      await page.context().clearCookies();
      await signInWithIsolatedUser(page, staffA, SEED_LEARNER_PASSWORD);
      await page.goto("/fr/portal");
      await page.waitForURL(/\/fr\/organization$/, { timeout: 20_000 });
      await expect(page.getByRole("heading", { level: 1, name: `Institut Inclusif A ${suffix}` })).toBeVisible();
      await expect(page.locator('a[href*="/organization/partenariat"]')).toHaveCount(0);
      await expect(page.locator('a[href*="/organization/profil"]')).toHaveCount(0);

      const staffProfileLink = page.locator('a[href="/fr/dashboard/profil"]:visible').first();
      await expect(staffProfileLink).toBeVisible();
      await staffProfileLink.click();
      await page.waitForURL(/\/fr\/dashboard\/profil$/, { timeout: 20_000 });

      await page.goto(`/fr/organization/${orgAId}`);
      await expect(page.getByRole("heading", { name: `Institut Inclusif A ${suffix}` })).toBeVisible();
      await expect(page.getByText(cohortName)).toBeVisible();
      await expect(page.getByText(crmEmail)).toBeVisible();
      await expect(page.getByRole("heading", { name: "Membres de l'organisation" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Formateurs affectés" })).toHaveCount(0);

      await page.goto(`/ar/organization/${orgAId}`);
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.locator("html")).toHaveAttribute("lang", "ar");
      await expect(page.getByText(crmEmail)).toBeVisible();

      // 5. OWNER A (no ORGANIZATION persona): reaches /portal/organization -> /organization & /portal/organization/[orgAId],
      // sees MANAGER-only Formateurs affectés panel, safe shell links, suspended org blocked, keyboard/reduced-motion + FR/AR RTL
      await page.context().clearCookies();
      await signInWithIsolatedUser(page, ownerA, SEED_LEARNER_PASSWORD);
      await page.goto("/fr/portal/organization");
      await page.waitForURL(/\/fr\/organization$/, { timeout: 20_000 });
      await expect(page.getByText(`Institut Suspendu ${suffix}`)).toHaveCount(0);
      await expect(page.locator('a[href*="/organization/partenariat"]')).toHaveCount(0);
      await expect(page.locator('a[href*="/organization/profil"]')).toHaveCount(0);

      await page.goto(`/fr/portal/organization/${orgAId}`);
      await page.waitForURL(new RegExp(`/fr/organization/${orgAId}$`), { timeout: 20_000 });
      await expect(page.getByText(cohortName)).toBeVisible();
      await expect(page.getByText(crmEmail)).toBeVisible();
      await expect(page.getByText(ownerA.email).first()).toBeVisible();
      await expect(page.getByRole("heading", { name: "Formateurs affectés" })).toBeVisible();

      // Programmatic keyboard focus + reduced-motion verification
      await page.keyboard.press("Tab");
      const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? "");
      expect(["A", "BUTTON", "INPUT", "SELECT"]).toContain(activeTag);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(page.getByRole("heading", { name: `Institut Inclusif A ${suffix}` })).toBeVisible();
      await page.emulateMedia({ reducedMotion: "no-preference" });

      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);
      if (testInfo.project.name === "chromium") {
        await page.setViewportSize({ width: 1440, height: 900 });
        await capturePhase11Screenshot(page, testInfo, "organization-tenant-fr-desktop");
      } else {
        await capturePhase11Screenshot(page, testInfo, "organization-tenant-fr-mobile");
      }

      await page.goto(`/ar/portal/organization/${orgAId}`);
      await page.waitForURL(new RegExp(`/ar/organization/${orgAId}$`), { timeout: 20_000 });
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.locator("html")).toHaveAttribute("lang", "ar");
      await expect(page.getByText(crmEmail)).toBeVisible();
      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);
      if (testInfo.project.name === "chromium") {
        await page.setViewportSize({ width: 1440, height: 900 });
        await capturePhase11Screenshot(page, testInfo, "organization-tenant-ar-rtl-desktop");
      } else {
        await capturePhase11Screenshot(page, testInfo, "organization-tenant-ar-rtl-mobile");
      }

      const suspendedRes = await page.goto(`/fr/organization/${orgSuspId}`);
      expect([200, 404]).toContain(suspendedRes?.status() ?? 0);
      await expect(page.getByRole("heading", { name: "Page introuvable" })).toBeVisible();
      await expect(page.getByText(`Institut Suspendu ${suffix}`)).toHaveCount(0);

      const suspendedPortalRes = await page.goto(`/fr/portal/organization/${orgSuspId}`);
      expect([200, 404]).toContain(suspendedPortalRes?.status() ?? 0);
      await expect(page.getByRole("heading", { name: "Page introuvable" })).toBeVisible();
    } finally {
      await withIsolatedDb(async (db) => {
        await db.query(`DELETE FROM crm_contact WHERE organization_id = $1`, [orgAId]);
        await db.query(`DELETE FROM cohort WHERE id = $1`, [cohortAId]);
        await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]);
        await db.query(`DELETE FROM organization WHERE id = ANY($1::text[])`, [[orgAId, orgBId, orgSuspId]]);
      });
      await Promise.all([
        admin.cleanup(),
        ownerA.cleanup(),
        staffA.cleanup(),
        viewerA.cleanup(),
        revokedA.cleanup(),
        ownerB.cleanup(),
      ]);
    }
  });
});
