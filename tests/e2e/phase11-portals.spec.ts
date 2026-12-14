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
  test("Student & Teacher portals enforce /portal entries, same-org course cohort isolation, pending-review & wrong-persona denial, profile non-escalation, FR/AR RTL and responsive breakpoints", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const suffix = randomUUID().replace(/-/g, "").slice(0, 10);

    const orgId = randomUUID();
    const courseAId = randomUUID();
    const courseBId = randomUUID();
    const cohortAId = randomUUID();
    const cohortBId = randomUUID();
    const enrAId = randomUUID();
    const enrBId = randomUUID();
    const cohortNameA = `Cohorte Alpha ${suffix}`;
    const cohortNameB = `Cohorte Beta ${suffix}`;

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

    try {
      await withIsolatedDb(async (db) => {
        await db.query(
          `INSERT INTO organization (id, name, slug, status, created_at, updated_at)
           VALUES ($1, $2, $3, 'ACTIVE', now(), now())`,
          [orgId, `Centre Formation ${suffix}`, `p11-tc-${suffix}`],
        );

        await db.query(
          `INSERT INTO courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, price_millimes, published, objectives, created_at, updated_at)
           VALUES
             ($1, $2, $3, $4, 'Résumé', 'ملخص', 'Description', 'وصف', 'inclusion', 'beginner', 'online', 'Formateur ANEI', 120, 0, true, '{"fr":[],"ar":[]}'::jsonb, now(), now()),
             ($5, $6, $7, $8, 'Résumé', 'ملخص', 'Description', 'وصف', 'inclusion', 'beginner', 'online', 'Formateur ANEI', 120, 0, true, '{"fr":[],"ar":[]}'::jsonb, now(), now())`,
          [
            courseAId,
            `p11-course-a-${suffix}`,
            `Module Pédagogique A ${suffix}`,
            `الوحدة أ ${suffix}`,
            courseBId,
            `p11-course-b-${suffix}`,
            `Module Pédagogique B ${suffix}`,
            `الوحدة ب ${suffix}`,
          ],
        );

        await db.query(
          `INSERT INTO teacher_course_assignment (id, teacher_user_id, course_id, organization_id, status, created_by, created_at, updated_at)
           VALUES
             ($1, $2, $3, $4, 'ACTIVE', $5, now(), now()),
             ($6, $7, $8, $4, 'ACTIVE', $5, now(), now())`,
          [
            randomUUID(),
            teacherA.userId,
            courseAId,
            orgId,
            admin.userId,
            randomUUID(),
            teacherB.userId,
            courseBId,
          ],
        );

        await db.query(
          `INSERT INTO cohort (id, course_id, organization_id, name, status, capacity, created_by_user_id, created_at, updated_at)
           VALUES
             ($1, $2, $3, $4, 'ACTIVE', 15, $5, now(), now()),
             ($6, $7, $3, $8, 'ACTIVE', 15, $5, now(), now())`,
          [cohortAId, courseAId, orgId, cohortNameA, admin.userId, cohortBId, courseBId, cohortNameB],
        );

        await db.query(
          `INSERT INTO enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
           VALUES
             ($1, $2, $3, 'active', 0, now()),
             ($4, $5, $6, 'active', 0, now())`,
          [enrAId, studentA.userId, courseAId, enrBId, studentB.userId, courseBId],
        );

        await db.query(
          `INSERT INTO cohort_membership (id, cohort_id, enrollment_id, created_at)
           VALUES ($1, $2, $3, now()), ($4, $5, $6, now())`,
          [randomUUID(), cohortAId, enrAId, randomUUID(), cohortBId, enrBId],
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

      // 3. ACTIVE Teacher A: /portal/teacher -> /teacher, /teacher/cohortes isolation, responsive FR & AR RTL
      await page.context().clearCookies();
      await signInWithIsolatedUser(page, teacherA, SEED_LEARNER_PASSWORD);
      await page.goto("/fr/portal/teacher");
      await page.waitForURL(/\/fr\/teacher$/, { timeout: 20_000 });
      await expect(page.locator("h1")).toContainText(teacherA.name);

      // Cross-persona denial for TEACHER -> /specialist
      await page.goto("/fr/specialist");
      await page.waitForURL(/\/fr\/teacher/, { timeout: 20_000 });

      await page.goto("/fr/teacher/cohortes");
      await expect(page.getByText(cohortNameA)).toBeVisible();
      if (testInfo.project.name === "chromium") {
        await expect(page.getByRole("cell", { name: studentA.name })).toBeVisible();
      } else {
        await expect(page.locator("ul.md\\:hidden").getByText(studentA.name)).toBeVisible();
      }
      await expect(page.getByText(cohortNameB)).toHaveCount(0);
      await expect(page.getByText(studentB.name)).toHaveCount(0);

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
      await page.getByRole("link", { name: "Passer à l'interface en arabe" }).first().click();
      await page.waitForURL(/\/ar\/teacher\/cohortes/, { timeout: 20_000 });
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.locator("html")).toHaveAttribute("lang", "ar");
      await expect(page.getByText(cohortNameA)).toBeVisible();
      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);

      if (testInfo.project.name === "chromium") {
        await page.setViewportSize({ width: 1440, height: 900 });
        await capturePhase11Screenshot(page, testInfo, "teacher-cohortes-ar-rtl-desktop");
      } else {
        await capturePhase11Screenshot(page, testInfo, "teacher-cohortes-ar-rtl-mobile");
      }
    } finally {
      await withIsolatedDb(async (db) => {
        await db.query(`DELETE FROM cohort_membership WHERE cohort_id = ANY($1::text[])`, [[cohortAId, cohortBId]]);
        await db.query(`DELETE FROM enrollments WHERE id = ANY($1::text[])`, [[enrAId, enrBId]]);
        await db.query(`DELETE FROM cohort WHERE id = ANY($1::text[])`, [[cohortAId, cohortBId]]);
        await db.query(`DELETE FROM teacher_course_assignment WHERE organization_id = $1`, [orgId]);
        await db.query(`DELETE FROM courses WHERE id = ANY($1::text[])`, [[courseAId, courseBId]]);
        await db.query(`DELETE FROM organization WHERE id = $1`, [orgId]);
      });
      await Promise.all([
        admin.cleanup(),
        teacherA.cleanup(),
        teacherB.cleanup(),
        pendingTeacher.cleanup(),
        studentA.cleanup(),
        studentB.cleanup(),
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

  test("Organization portal enforces /organization/[orgId] & /portal/organization/[orgId] role scopes, cross-org 404, suspended-org 404, and FR/AR RTL", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
    const orgAId = randomUUID();
    const orgBId = randomUUID();
    const orgSuspId = randomUUID();
    const courseId = randomUUID();
    const cohortAId = randomUUID();
    const crmEmail = `crm-secret-${suffix}@example.test`;
    const cohortName = `Cohorte Org ${suffix}`;

    const admin = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `p11-o-adm-${suffix}`,
      name: `Admin Org ${suffix}`,
    });
    const ownerA = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-oa-${suffix}`,
      name: `Directrice Org A ${suffix}`,
      personaOverride: { persona: "ORGANIZATION", status: "ACTIVE" },
    });
    const viewerA = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-va-${suffix}`,
      name: `Observateur Org A ${suffix}`,
      personaOverride: { persona: "ORGANIZATION", status: "ACTIVE" },
    });
    const ownerB = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p11-ob-${suffix}`,
      name: `Directrice Org B ${suffix}`,
      personaOverride: { persona: "ORGANIZATION", status: "ACTIVE" },
    });

    try {
      await withIsolatedDb(async (db) => {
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
             ($4, $2, $5, 'VIEWER', 'ACTIVE', now(), now()),
             ($6, $7, $8, 'OWNER', 'ACTIVE', now(), now()),
             ($9, $10, $3, 'OWNER', 'ACTIVE', now(), now())`,
          [
            randomUUID(),
            orgAId,
            ownerA.userId,
            randomUUID(),
            viewerA.userId,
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

      // 1. Cross-org denial: Owner B accessing Org A's portal & /portal/organization/[orgAId] gets Not Found (no tenant data leak)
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

      // 2. VIEWER A: can view Org A cohorts, NEVER sees CRM email or ownerA PII
      await page.context().clearCookies();
      await signInWithIsolatedUser(page, viewerA, SEED_LEARNER_PASSWORD);
      await page.goto(`/fr/organization/${orgAId}`);
      await expect(page.getByRole("heading", { name: `Institut Inclusif A ${suffix}` })).toBeVisible();
      await expect(page.getByText(cohortName)).toBeVisible();
      await expect(page.getByRole("status")).toBeVisible();
      await expect(page.getByText(crmEmail)).toHaveCount(0);
      await expect(page.getByText(ownerA.email)).toHaveCount(0);

      // 3. OWNER A: sees Org A workspace + CRM contact + members, cannot open suspended org
      await page.context().clearCookies();
      await signInWithIsolatedUser(page, ownerA, SEED_LEARNER_PASSWORD);
      await page.goto("/fr/portal/organization");
      await page.waitForURL(/\/fr\/organization$/, { timeout: 20_000 });
      await expect(page.getByText(`Institut Suspendu ${suffix}`)).toHaveCount(0);

      await page.goto(`/fr/portal/organization/${orgAId}`);
      await page.waitForURL(new RegExp(`/fr/organization/${orgAId}$`), { timeout: 20_000 });
      await expect(page.getByText(cohortName)).toBeVisible();
      await expect(page.getByText(crmEmail)).toBeVisible();
      await expect(page.getByText(ownerA.email).first()).toBeVisible();

      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);
      if (testInfo.project.name === "chromium") {
        await page.setViewportSize({ width: 1440, height: 900 });
        await capturePhase11Screenshot(page, testInfo, "organization-tenant-fr-desktop");
      } else {
        await capturePhase11Screenshot(page, testInfo, "organization-tenant-fr-mobile");
      }

      await page.goto(`/ar/organization/${orgAId}`);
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
    } finally {
      await withIsolatedDb(async (db) => {
        await db.query(`DELETE FROM crm_contact WHERE organization_id = $1`, [orgAId]);
        await db.query(`DELETE FROM cohort WHERE id = $1`, [cohortAId]);
        await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]);
        await db.query(`DELETE FROM organization WHERE id = ANY($1::text[])`, [[orgAId, orgBId, orgSuspId]]);
      });
      await Promise.all([admin.cleanup(), ownerA.cleanup(), viewerA.cleanup(), ownerB.cleanup()]);
    }
  });
});
