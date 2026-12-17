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

const SEED_ADMIN_PASSWORD = process.env.TEST_SEED_PASSWORD ?? "DemoAdmin!!2026";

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

async function capturePhase13Screenshot(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  const dir = process.env.ANEI_P13_SCREENSHOT_DIR?.trim();
  const target = dir
    ? path.join(dir, `${name}-${testInfo.project.name}.png`)
    : testInfo.outputPath(`${name}-${testInfo.project.name}.png`);
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
  }
  await page.evaluate(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
    for (const el of document.querySelectorAll(".admin-table-scroll")) {
      el.scrollLeft = 0;
    }
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
  await page.screenshot({ path: target, fullPage: testInfo.project.name === "chromium" });
}

async function assertNoHorizontalOverflowAcrossWidths(
  page: Page,
  testInfo: TestInfo,
  widths: number[],
): Promise<void> {
  const checkOverflow = async (label: string) => {
    const metrics = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      let clippedRight = 0;
      for (const el of document.querySelectorAll("section, article, form")) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.right > vw + 2) {
          clippedRight = Math.max(clippedRight, Math.round(rect.right));
        }
      }
      return {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: vw,
        clippedRight,
      };
    });
    expect(
      metrics.scrollWidth,
      `horizontal overflow at ${label} (scrollWidth=${metrics.scrollWidth}, clientWidth=${metrics.clientWidth})`,
    ).toBeLessThanOrEqual(metrics.clientWidth);
    expect(
      metrics.clippedRight,
      `clipped content at ${label} (right=${metrics.clippedRight}, clientWidth=${metrics.clientWidth})`,
    ).toBeLessThanOrEqual(metrics.clientWidth + 2);
  };

  if (testInfo.project.name === "mobile-chromium") {
    await page.setViewportSize({ width: 375, height: 812 });
    await checkOverflow("375px");
    return;
  }

  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await checkOverflow(`${width}px`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.describe("Phase 13 Cross-Domain Analytics: RBAC, org isolation, HTTP contracts, FR/AR RTL & responsiveness", () => {
  test("Cross-domain analytics API enforces tenant & SUPER_ADMIN boundaries and renders FR/AR RTL dashboards cleanly", async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const suffix = randomUUID().replace(/-/g, "").slice(0, 10);

    const orgAId = randomUUID();
    const orgBId = randomUUID();
    const courseId = randomUUID();
    const cohortAId = randomUUID();
    const cohortBId = randomUUID();
    const contactAId = randomUUID();
    const contactBId = randomUUID();

    // Isolated worker-local users (cloned from seeded credential template, then role-scoped)
    const managerA = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `p13-mgr-a-${suffix}`,
      name: `Manager P13 ${suffix}`,
    });
    const viewerA = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `p13-vwr-a-${suffix}`,
      name: `Viewer P13 ${suffix}`,
    });
    const superAdmin = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `p13-super-${suffix}`,
      name: `SuperAdmin P13 ${suffix}`,
    });
    const plainUser = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `p13-user-${suffix}`,
      name: `User P13 ${suffix}`,
    });
    const learnerA = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `p13-lrn-a-${suffix}`,
      name: `LearnerA P13 ${suffix}`,
    });

    const tSeed = "2025-07-05T10:00:00.000Z";

    await withIsolatedDb(async (db) => {
      await db.query(`UPDATE "user" SET role = 'ADMIN' WHERE id = ANY($1)`, [[managerA.userId, viewerA.userId]]);
      await db.query(
        `INSERT INTO admin_staff_role (user_id, role)
         SELECT id, 'SUPPORT' FROM "user" WHERE id = ANY($1)
         ON CONFLICT (user_id, role) DO NOTHING`,
        [[managerA.userId, viewerA.userId]],
      );
      await db.query(`UPDATE "user" SET role = 'SUPER_ADMIN' WHERE id = $1`, [superAdmin.userId]);
      await db.query(`UPDATE "user" SET role = 'USER' WHERE id = ANY($1)`, [[plainUser.userId, learnerA.userId]]);

      await db.query(
        `INSERT INTO organization (id, name, slug, status, created_at, updated_at) VALUES
          ($1, $3, $4, 'ACTIVE', now(), now()),
          ($2, $5, $6, 'ACTIVE', now(), now())`,
        [
          orgAId,
          orgBId,
          `P13 Org A ${suffix}`,
          `p13-a-${suffix}`,
          `P13 Org B ${suffix}`,
          `p13-b-${suffix}`,
        ],
      );

      await db.query(
        `INSERT INTO organization_membership (id, organization_id, user_id, role, status, created_at, updated_at) VALUES
          ($1, $2, $3, 'MANAGER', 'ACTIVE', now(), now()),
          ($4, $2, $5, 'VIEWER', 'ACTIVE', now(), now()),
          ($6, $2, $7, 'OWNER', 'ACTIVE', now(), now())`,
        [
          randomUUID(),
          orgAId,
          managerA.userId,
          randomUUID(),
          viewerA.userId,
          randomUUID(),
          plainUser.userId,
        ],
      );

      await db.query(
        `INSERT INTO courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, objectives, published, price_millimes, created_at, updated_at)
         VALUES ($1, $2, 'Formation P13 E2E', 'دورة تحليلات 13', 'R', 'م', 'Desc', 'وصف', 'inclusion', 'beginner', 'online', 'Formateur', 45, '{"fr":["A"],"ar":["أ"]}'::jsonb, true, 0, now(), now())`,
        [courseId, `p13-e2e-${suffix}`],
      );

      await db.query(
        `INSERT INTO crm_contact (id, organization_id, linked_user_id, first_name, last_name, status, created_by_user_id, created_at, updated_at) VALUES
          ($1, $3, $4, 'Nadia', 'A', 'ACTIVE', $5, $6, $6),
          ($2, $7, null, 'Sami', 'B', 'ACTIVE', $5, $6, $6)`,
        [contactAId, contactBId, orgAId, learnerA.userId, managerA.userId, tSeed, orgBId],
      );

      await db.query(
        `INSERT INTO appointment (id, organization_id, contact_id, assigned_to_user_id, created_by_user_id, type, start_at, end_at, status, completed_at, created_at, updated_at) VALUES
          ($1, $3, $4, $6, $6, 'ASSESSMENT', $7::timestamptz, $7::timestamptz + interval '1 hour', 'COMPLETED', $7::timestamptz, $7::timestamptz, $7::timestamptz),
          ($2, $5, $8, $6, $6, 'ASSESSMENT', $7::timestamptz, $7::timestamptz + interval '1 hour', 'COMPLETED', $7::timestamptz, $7::timestamptz, $7::timestamptz)`,
        [randomUUID(), randomUUID(), orgAId, contactAId, orgBId, managerA.userId, tSeed, contactBId],
      );

      await db.query(
        `INSERT INTO cohort (id, course_id, organization_id, name, status, capacity, created_by_user_id, created_at, updated_at) VALUES
          ($1, $3, $4, $5, 'ACTIVE', 20, $6, $7, $7),
          ($2, $3, $8, $9, 'ACTIVE', 20, $6, $7, $7)`,
        [
          cohortAId,
          cohortBId,
          courseId,
          orgAId,
          `Cohorte Alpha ${suffix}`,
          managerA.userId,
          tSeed,
          orgBId,
          `Cohorte Beta ${suffix}`,
        ],
      );

      const enrA = randomUUID();
      const enrB = randomUUID();
      await db.query(
        `INSERT INTO enrollments (id, user_id, course_id, status, progress_percent, source, enrolled_at, completed_at) VALUES
          ($1, $3, $5, 'completed', 100, 'ORGANIZATION', $6, $6),
          ($2, $4, $5, 'active', 95, 'ORGANIZATION', $6, null)`,
        [enrA, enrB, learnerA.userId, plainUser.userId, courseId, tSeed],
      );
      await db.query(
        `INSERT INTO cohort_membership (id, cohort_id, enrollment_id, created_at) VALUES
          ($1, $2, $3, $4),
          ($5, $6, $7, $4)`,
        [randomUUID(), cohortAId, enrA, tSeed, randomUUID(), cohortBId, enrB],
      );

      const pipeAId = randomUUID();
      const pipeBId = randomUUID();
      await db.query(
        `INSERT INTO crm_pipeline (id, organization_id, name, created_at, updated_at) VALUES
          ($1, $3, 'Pipeline Alpha', now(), now()),
          ($2, $4, 'Pipeline Beta', now(), now())`,
        [pipeAId, pipeBId, orgAId, orgBId],
      );

      const stageVals: unknown[] = [];
      const stagePhs: string[] = [];
      let firstStageAId = "";
      for (let i = 1; i <= 51; i++) {
        const sid = randomUUID();
        if (i === 1) firstStageAId = sid;
        const pos = String(i).padStart(2, "0");
        const base = (i - 1) * 4;
        stagePhs.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, ${i}, now(), now())`);
        stageVals.push(sid, pipeAId, orgAId, `Stage Alpha ${pos}`);
      }
      await db.query(
        `INSERT INTO crm_pipeline_stage (id, pipeline_id, organization_id, name, position, created_at, updated_at)
         VALUES ${stagePhs.join(",")}`,
        stageVals,
      );
      await db.query(
        `INSERT INTO crm_pipeline_stage (id, pipeline_id, organization_id, name, position, created_at, updated_at) VALUES
          ($1, $3, $4, 'Stage Beta 01', 1, now(), now()),
          ($2, $3, $4, 'Stage Beta 02', 2, now(), now())`,
        [randomUUID(), randomUUID(), pipeBId, orgBId],
      );
      await db.query(`UPDATE crm_contact SET current_stage_id = $1 WHERE id = $2`, [firstStageAId, contactAId]);

      const bulkVals: unknown[] = [];
      const bulkPhs: string[] = [];
      for (let i = 1; i <= 201; i++) {
        const oid = randomUUID();
        const num = String(i).padStart(3, "0");
        const base = (i - 1) * 3;
        bulkPhs.push(`($${base + 1}, $${base + 2}, $${base + 3}, 'ACTIVE', now(), now())`);
        bulkVals.push(oid, `P13 Bulk Org ${suffix} ${num}`, `p13-e2e-bulk-${suffix}-${num}`);
      }
      await db.query(
        `INSERT INTO organization (id, name, slug, status, created_at, updated_at) VALUES ${bulkPhs.join(",")}`,
        bulkVals,
      );
    });

    try {
      // 1. Unauthenticated requests must return 403 without leaking aggregates
      for (const endpoint of [
        "/api/admin/analytics",
        "/api/admin/analytics/funnel",
        "/api/admin/analytics/cohorts",
        "/api/admin/analytics/usage",
      ]) {
        const res = await page.request.get(endpoint);
        expect(res.status()).toBe(403);
      }

      // 2. Authenticate as Org A MANAGER (platform ADMIN)
      await signInWithIsolatedUser(page, managerA, SEED_ADMIN_PASSWORD, {
        locale: "fr",
        assureSession: true,
      });

      // Manager A cannot omit organizationId, cannot pass "all", and cannot read Org B
      expect((await page.request.get("/api/admin/analytics")).status()).toBe(403);
      expect((await page.request.get("/api/admin/analytics?organizationId=all")).status()).toBe(403);
      expect((await page.request.get("/api/admin/analytics/funnel?organizationId=all")).status()).toBe(403);
      expect((await page.request.get(`/api/admin/analytics/cohorts?organizationId=${orgBId}`)).status()).toBe(403);
      expect((await page.request.get(`/api/admin/analytics/usage?organizationId=${orgBId}`)).status()).toBe(403);

      // Validation errors return 400 cleanly
      expect(
        (await page.request.get(`/api/admin/analytics?organizationId=not-a-uuid`)).status(),
      ).toBe(400);
      expect(
        (
          await page.request.get(
            `/api/admin/analytics?organizationId=${orgAId}&period=custom&from=2025-07-10&to=2025-07-01`,
          )
        ).status(),
      ).toBe(400);
      expect(
        (
          await page.request.get(
            `/api/admin/analytics?organizationId=${orgAId}&period=custom&from=2024-01-01&to=2025-07-01`,
          )
        ).status(),
      ).toBe(400);

      // Valid Org A read succeeds with exact Org A counts and 51-stage pagination sentinel
      const mgrOkRes = await page.request.get(
        `/api/admin/analytics?organizationId=${orgAId}&period=custom&from=2025-07-01&to=2025-07-15&timezone=Africa/Tunis`,
      );
      expect(mgrOkRes.status()).toBe(200);
      expect(mgrOkRes.headers()["cache-control"]).toBe("private, no-store");
      const mgrBody = await mgrOkRes.json();
      expect(mgrBody.scope).toBe("organization");
      expect(mgrBody.organization.id).toBe(orgAId);
      expect(mgrBody.funnel.intakeCohort.activeContactsCreated).toBe(1);
      expect(mgrBody.funnel.intakeCohort.withOrgEnrollment).toBe(1);
      expect(mgrBody.funnel.currentStageSnapshot.totalStages).toBe(51);
      expect(mgrBody.funnel.currentStageSnapshot.stages.length).toBe(50);
      expect(mgrBody.funnel.currentStageSnapshot.stagesTruncated).toBe(true);
      expect(mgrBody.funnel.currentStageSnapshot.hasMoreStages).toBe(true);
      expect(mgrBody.cohorts.summary.cohortsTotalNonArchived).toBe(1);
      expect(mgrBody.cohorts.summary.completedEnrollments).toBe(1);
      expect(mgrBody.authorizedOrganizations.total).toBe(1);
      expect(mgrBody.authorizedOrganizations.truncated).toBe(false);
      expect(JSON.stringify(mgrBody)).not.toContain(orgBId);
      expect(JSON.stringify(mgrBody)).not.toContain("Stage Beta");

      // Manager A page 2 of stages returns row #51 while keeping aggregate totals exact
      const mgrStagePage2Res = await page.request.get(
        `/api/admin/analytics/funnel?organizationId=${orgAId}&period=custom&from=2025-07-01&to=2025-07-15&timezone=Africa/Tunis&stagePage=2`,
      );
      expect(mgrStagePage2Res.status()).toBe(200);
      const mgrStagePage2 = await mgrStagePage2Res.json();
      expect(mgrStagePage2.funnel.intakeCohort.activeContactsCreated).toBe(1);
      expect(mgrStagePage2.funnel.currentStageSnapshot.stagePage).toBe(2);
      expect(mgrStagePage2.funnel.currentStageSnapshot.totalStages).toBe(51);
      expect(mgrStagePage2.funnel.currentStageSnapshot.stagesTruncated).toBe(true);
      expect(mgrStagePage2.funnel.currentStageSnapshot.hasMoreStages).toBe(false);
      expect(mgrStagePage2.funnel.currentStageSnapshot.stages.length).toBe(1);
      expect(mgrStagePage2.funnel.currentStageSnapshot.stages[0].stageName).toBe("Stage Alpha 51");

      // Read-only guarantee: POST must fail with 405
      const mutateRes = await page.request.post(`/api/admin/analytics?organizationId=${orgAId}`);
      expect(mutateRes.status()).toBe(405);

      // 3. VIEWER and USER must be denied 403 across all analytics routes
      const viewerCtx = await browser.newContext();
      try {
        const viewerPage = await viewerCtx.newPage();
        await signInWithIsolatedUser(viewerPage, viewerA, SEED_ADMIN_PASSWORD, {
          locale: "fr",
          assureSession: true,
        });
        expect(
          (await viewerPage.request.get(`/api/admin/analytics?organizationId=${orgAId}`)).status(),
        ).toBe(403);
      } finally {
        await viewerCtx.close();
      }

      const userCtx = await browser.newContext();
      try {
        const userPage = await userCtx.newPage();
        await signInWithIsolatedUser(userPage, plainUser, SEED_ADMIN_PASSWORD, {
          locale: "fr",
          assureSession: true,
        });
        expect(
          (await userPage.request.get(`/api/admin/analytics?organizationId=${orgAId}`)).status(),
        ).toBe(403);
      } finally {
        await userCtx.close();
      }

      // 4. SUPER_ADMIN can inspect global ("all"), >200 org selector truncation/search, and 404 on unknown UUID
      const saCtx = await browser.newContext({ viewport: testInfo.project.name === "mobile-chromium" ? { width: 375, height: 812 } : { width: 1440, height: 900 } });
      try {
        const saPage = await saCtx.newPage();
        await signInWithIsolatedUser(saPage, superAdmin, SEED_ADMIN_PASSWORD, {
          locale: "fr",
          assureSession: true,
        });
        const saGlobalRes = await saPage.request.get(
          `/api/admin/analytics?organizationId=all&period=custom&from=2025-07-01&to=2025-07-15&timezone=Africa/Tunis`,
        );
        expect(saGlobalRes.status()).toBe(200);
        const saGlobal = await saGlobalRes.json();
        expect(saGlobal.scope).toBe("global");
        expect(saGlobal.funnel.intakeCohort.activeContactsCreated).toBeGreaterThanOrEqual(2);
        expect(saGlobal.cohorts.cohorts.some((c: { cohortId: string }) => c.cohortId === cohortAId)).toBe(true);
        expect(saGlobal.cohorts.cohorts.some((c: { cohortId: string }) => c.cohortId === cohortBId)).toBe(true);
        expect(saGlobal.authorizedOrganizations.total).toBeGreaterThanOrEqual(203);
        expect(saGlobal.authorizedOrganizations.items.length).toBe(200);
        expect(saGlobal.authorizedOrganizations.truncated).toBe(true);
        expect(saGlobal.authorizedOrganizations.hasMore).toBe(true);

        const saSearchRes = await saPage.request.get(
          `/api/admin/analytics?organizationId=all&orgQ=${encodeURIComponent(`P13 Bulk Org ${suffix} 201`)}`,
        );
        expect(saSearchRes.status()).toBe(200);
        const saSearchBody = await saSearchRes.json();
        expect(saSearchBody.authorizedOrganizations.total).toBe(1);
        expect(saSearchBody.authorizedOrganizations.items[0].name).toBe(`P13 Bulk Org ${suffix} 201`);

        // Verify Manager A cannot access the 201st bulk org even by supplying its UUID directly
        const bulk201Id = saSearchBody.authorizedOrganizations.items[0].id;
        expect(
          (await page.request.get(`/api/admin/analytics?organizationId=${bulk201Id}`)).status(),
        ).toBe(403);

        const saMissingRes = await saPage.request.get(
          `/api/admin/analytics?organizationId=${randomUUID()}`,
        );
        expect(saMissingRes.status()).toBe(404);

        // SUPER_ADMIN UI: FR & AR org truncation notice + search + page 2 navigation
        await saPage.goto(`/fr/admin/analytics?organizationId=all&period=custom&from=2025-07-01&to=2025-07-15&timezone=Africa/Tunis`, {
          waitUntil: "networkidle",
        });
        await expect(saPage.getByTestId("analytics-org-truncation-notice")).toContainText(/Liste d’organisations partielle/i);
        await capturePhase13Screenshot(saPage, testInfo, "analytics-superadmin-orgs-fr");

        await saPage.locator("#analytics-org-search").fill(`P13 Org A ${suffix}`);
        await saPage.getByRole("button", { name: /Actualiser les indicateurs/i }).click();
        await saPage.waitForURL((u) => u.searchParams.get("orgQ") === `P13 Org A ${suffix}`);
        await saPage.locator("#analytics-org-select").selectOption(orgAId);
        await saPage.getByRole("button", { name: /Actualiser les indicateurs/i }).click();
        await saPage.waitForURL((u) => u.searchParams.get("organizationId") === orgAId);
        await expect(saPage.getByText(`Cohorte Alpha ${suffix}`)).toBeVisible();

        await saPage.goto(`/ar/admin/analytics?organizationId=all&period=custom&from=2025-07-01&to=2025-07-15&timezone=Africa/Tunis`, {
          waitUntil: "networkidle",
        });
        await expect(saPage.getByTestId("analytics-org-truncation-notice")).toContainText(/قائمة المؤسسات جزئية/);
        await capturePhase13Screenshot(saPage, testInfo, "analytics-superadmin-orgs-ar-rtl");
      } finally {
        await saCtx.close();
      }

      // 5. Manager A browser UI journey: FR desktop + mobile + stage truncation notice + keyboard focus + reduced motion
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(
        `/fr/admin/analytics?organizationId=${orgAId}&period=custom&from=2025-07-01&to=2025-07-15&timezone=Africa/Tunis`,
        { waitUntil: "networkidle" },
      );
      await expect(page.getByRole("heading", { level: 1, name: /Analytics inter-domaines/i })).toBeVisible();
      await expect(page.getByText(`Cohorte Alpha ${suffix}`)).toBeVisible();
      await expect(page.getByText(`Cohorte Beta ${suffix}`)).toHaveCount(0);
      await expect(page.getByTestId("analytics-stage-truncation-notice")).toContainText(/Affichage partiel du tableau des étapes : lignes 1–50 sur 51/);

      // Expand accessibility daily table & check keyboard focus visibility
      const summaryToggle = page.locator("details summary").first();
      await summaryToggle.focus();
      await expect(summaryToggle).toBeFocused();
      await summaryToggle.click();
      await expect(page.locator("details table tbody tr")).toHaveCount(15);

      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [375, 768, 1024, 1280, 1440]);
      await capturePhase13Screenshot(page, testInfo, "analytics-fr");

      // Click next stages page and verify Stage Alpha 51 loads while KPIs remain accurate
      await page.getByRole("link", { name: /Étapes suivantes/i }).click();
      await page.waitForURL((u) => u.searchParams.get("stagePage") === "2");
      await expect(page.getByText("Stage Alpha 51")).toBeVisible();
      await expect(page.getByTestId("analytics-stage-truncation-notice")).toContainText(/lignes 51–51 sur 51/);

      // Manager A trying ?organizationId=all in browser hits Next.js not-found boundary with zero global leakage
      await page.goto(`/fr/admin/analytics?organizationId=all`, { waitUntil: "networkidle" });
      await expect(page.getByRole("heading", { level: 1, name: /Page introuvable/i })).toBeVisible();
      await expect(page.getByText(`Cohorte Beta ${suffix}`)).toHaveCount(0);

      // 6. Arabic RTL browser UI journey + stage truncation pagination
      await page.goto(
        `/ar/admin/analytics?organizationId=${orgAId}&period=custom&from=2025-07-01&to=2025-07-15&timezone=Africa/Tunis`,
        { waitUntil: "networkidle" },
      );
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.locator("html")).toHaveAttribute("lang", "ar");
      await expect(page.getByRole("heading", { level: 1, name: /التحليلات الشاملة للمؤسسات/ })).toBeVisible();
      await expect(page.getByTestId("analytics-stage-truncation-notice")).toContainText(/عرض جزئي لجدول المراحل/);
      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [375, 768, 1024, 1280, 1440]);
      await capturePhase13Screenshot(page, testInfo, "analytics-ar-rtl");

      await page.getByRole("link", { name: /المراحل التالية/ }).click();
      await page.waitForURL((u) => u.searchParams.get("stagePage") === "2");
      await expect(page.getByText("Stage Alpha 51")).toBeVisible();
    } finally {
      await withIsolatedDb(async (db) => {
        await db.query(`DELETE FROM cohort WHERE id = ANY($1)`, [[cohortAId, cohortBId]]);
        await db.query(`DELETE FROM enrollments WHERE course_id = $1`, [courseId]);
        await db.query(`DELETE FROM courses WHERE id = $1`, [courseId]);
        await db.query(`DELETE FROM appointment WHERE organization_id = ANY($1)`, [[orgAId, orgBId]]);
        await db.query(`DELETE FROM crm_contact WHERE organization_id = ANY($1)`, [[orgAId, orgBId]]);
        await db.query(`DELETE FROM organization WHERE id = ANY($1) OR slug LIKE $2`, [[orgAId, orgBId], `p13-e2e-bulk-${suffix}-%`]);
      });
      await Promise.allSettled([
        managerA.cleanup(),
        viewerA.cleanup(),
        superAdmin.cleanup(),
        plainUser.cleanup(),
        learnerA.cleanup(),
      ]);
    }
  });
});
