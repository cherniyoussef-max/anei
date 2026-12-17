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
  saveJourneyShot,
} from "./helpers";

test.describe("Journey 05: Teacher and Organization main flows (FR 1440 & AR 375)", () => {
  for (const scenario of [
    { locale: "fr" as const, width: 1440, height: 900 },
    { locale: "ar" as const, width: 375, height: 812 },
  ]) {
    test(`${scenario.locale.toUpperCase()} ${scenario.width}: Teacher classroom & cohorts + Organization partnership request`, async ({
      browser,
      baseURL,
    }, testInfo) => {
      test.skip(testInfo.project.name === "mobile-chromium", "Runs explicit 1440px FR and 375px AR viewports.");
      test.setTimeout(180_000);
      test.skip(!process.env.TEST_DATABASE_URL || !baseURL, "Requires TEST_DATABASE_URL and PLAYWRIGHT_BASE_URL.");

      const ar = scenario.locale === "ar";
      const db = new Client({ connectionString: getTestDbUrl() });
      await db.connect();

      const teacher = await createIsolatedUser({
        templateEmail: "teacher@anei.local",
        prefix: `j05-teacher-${scenario.locale}`,
        personaOverride: { persona: "TEACHER", status: "ACTIVE" },
      });
      const orgUser = await createIsolatedUser({
        templateEmail: "organization@anei.local",
        prefix: `j05-org-${scenario.locale}`,
        personaOverride: { persona: "ORGANIZATION", status: "ACTIVE" },
      });

      const studentDisplayName = ar ? `يوسف ${randomUUID().slice(0, 4)}` : `Youssef ${randomUUID().slice(0, 4)}`;
      const orgRequestText = ar
        ? `طلب مرافقة مؤسساتية تجريبي ${randomUUID().slice(0, 6)}`
        : `Demande d'accompagnement inclusif ${randomUUID().slice(0, 6)}`;

      try {
        await verifyIsolatedRunDatabaseOwnership(db);

        // 1. Teacher flow
        const teacherCtx = await browser.newContext({ baseURL, viewport: { width: scenario.width, height: scenario.height } });
        const teacherPage = await teacherCtx.newPage();
        const teacherTracker = attachRuntimeErrorTracker(teacherPage);

        try {
          await signInWithIsolatedUser(teacherPage, teacher, "DemoProf!!2026Tunisie", { locale: scenario.locale });
          await teacherPage.goto(`/${scenario.locale}/teacher`);
          await expect(teacherPage.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
          await expect(teacherPage.locator("h1")).toBeVisible();
          await assertNoHorizontalOverflow(teacherPage, `teacher-home-${scenario.locale}-${scenario.width}`);
          await saveJourneyShot(teacherPage, `j05-teacher-home-${scenario.locale}-${scenario.width}.png`);

          // Cohorts
          await teacherPage.goto(`/${scenario.locale}/teacher/cohortes`);
          await expect(teacherPage.locator("h1")).toBeVisible();
          await assertNoHorizontalOverflow(teacherPage, `teacher-cohortes-${scenario.locale}-${scenario.width}`);

          // Inclusive classroom: add a student & verify DB persistence
          await teacherPage.goto(`/${scenario.locale}/teacher/classe-inclusive`);
          await expect(teacherPage.locator("h1")).toBeVisible();
          const studentInput = teacherPage.getByPlaceholder(ar ? "اسم تلميذ جديد..." : "Nom d'un nouvel élève...");
          await studentInput.fill(studentDisplayName);

          const addStudentPromise = teacherPage.waitForResponse(
            (res) => res.url().endsWith("/api/teacher/classroom/student") && res.request().method() === "POST",
          );
          await teacherPage.getByRole("button", { name: ar ? "إضافة" : "Ajouter", exact: true }).click();
          expect((await addStudentPromise).ok()).toBe(true);
          await expect(teacherPage.locator("main")).toContainText(studentDisplayName);
          await assertNoHorizontalOverflow(teacherPage, `teacher-classroom-${scenario.locale}-${scenario.width}`);
          await saveJourneyShot(teacherPage, `j05-teacher-classroom-${scenario.locale}-${scenario.width}.png`);

          const studentRow = await db.query<{ display_name: string }>(
            `SELECT display_name FROM teacher_classroom_students WHERE teacher_user_id = $1 AND display_name = $2`,
            [teacher.userId, studentDisplayName],
          );
          expect(studentRow.rows[0]?.display_name).toBe(studentDisplayName);

          // Assistant & Profile
          await teacherPage.goto(`/${scenario.locale}/teacher/assistant`);
          await expect(teacherPage.locator("main")).toBeVisible();
          await assertNoHorizontalOverflow(teacherPage, `teacher-assistant-${scenario.locale}-${scenario.width}`);

          await teacherPage.goto(`/${scenario.locale}/teacher/profil`);
          await expect(teacherPage.locator("h1")).toBeVisible();
          await assertNoHorizontalOverflow(teacherPage, `teacher-profil-${scenario.locale}-${scenario.width}`);

          expect(teacherTracker.getErrors()).toEqual([]);
        } finally {
          await teacherCtx.close();
        }

        // 2. Organization flow
        const orgCtx = await browser.newContext({ baseURL, viewport: { width: scenario.width, height: scenario.height } });
        const orgPage = await orgCtx.newPage();
        const orgTracker = attachRuntimeErrorTracker(orgPage);

        try {
          await signInWithIsolatedUser(orgPage, orgUser, "DemoInst!!2026Tunisie", { locale: scenario.locale });
          await orgPage.goto(`/${scenario.locale}/organization`);
          await expect(orgPage.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
          await expect(orgPage.locator("h1")).toBeVisible();
          await assertNoHorizontalOverflow(orgPage, `org-home-${scenario.locale}-${scenario.width}`);
          await saveJourneyShot(orgPage, `j05-org-home-${scenario.locale}-${scenario.width}.png`);

          // Partnership workspace: submit service request on ?tab=ask
          await orgPage.goto(`/${scenario.locale}/organization/partenariat?tab=ask`);
          const textarea = orgPage.locator("textarea").first();
          await expect(textarea).toBeVisible({ timeout: 15_000 });
          await textarea.fill(orgRequestText);

          const reqPromise = orgPage.waitForResponse(
            (res) => res.url().endsWith("/api/establishment/requests") && res.request().method() === "POST",
          );
          await orgPage.getByRole("button", { name: ar ? "تأكيد وإرسال الطلب للأكاديمية" : "Transmettre la demande" }).click();
          expect((await reqPromise).ok()).toBe(true);

          // Verify request appears in DB & tracking view
          await orgPage.goto(`/${scenario.locale}/organization/partenariat?tab=track`);
          await expect(orgPage.locator("main")).toContainText(orgRequestText);
          await assertNoHorizontalOverflow(orgPage, `org-track-${scenario.locale}-${scenario.width}`);
          await saveJourneyShot(orgPage, `j05-org-track-${scenario.locale}-${scenario.width}.png`);

          const estReqRow = await db.query<{ id: string }>(
            `SELECT r.id
             FROM establishment_service_requests r
             JOIN partner_establishments e ON e.id = r.establishment_id
             WHERE e.manager_user_id = $1 AND r.situation_description = $2`,
            [orgUser.userId, orgRequestText],
          );
          expect(estReqRow.rowCount).toBe(1);

          await orgPage.goto(`/${scenario.locale}/organization/profil`);
          await expect(orgPage.locator("h1")).toBeVisible();
          await assertNoHorizontalOverflow(orgPage, `org-profil-${scenario.locale}-${scenario.width}`);

          expect(orgTracker.getErrors()).toEqual([]);
        } finally {
          await orgCtx.close();
        }
      } finally {
        await db.query(`DELETE FROM teacher_classroom_students WHERE teacher_user_id = $1`, [teacher.userId]).catch(() => undefined);
        await db.query(`DELETE FROM teacher_evaluations WHERE teacher_user_id = $1`, [teacher.userId]).catch(() => undefined);
        await db.query(`DELETE FROM teacher_classrooms WHERE teacher_user_id = $1`, [teacher.userId]).catch(() => undefined);
        await db.query(`DELETE FROM partner_establishments WHERE manager_user_id = $1`, [orgUser.userId]).catch(() => undefined);
        await teacher.cleanup();
        await orgUser.cleanup();
        await db.end();
      }
    });
  }
});
