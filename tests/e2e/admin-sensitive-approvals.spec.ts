import "dotenv/config";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { Client } from "pg";
import { expect, test } from "@playwright/test";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  verifyIsolatedRunDatabaseOwnership,
} from "./fixtures/isolated-auth";

const SEED_PASSWORD = process.env.TEST_SEED_PASSWORD ?? "DemoAdmin!!2026";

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

test.describe("Admin sensitive action approvals & safety workflow (Phase 10F)", () => {
  test("covers compose, review, reject, approve, reload, expiry, tampering, cross-user/org, concurrency, revocation, audit-failure reconcile, FR/AR RTL, and mobile", async ({
    browser,
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
    const orgAId = randomUUID();
    const orgBId = randomUUID();
    const courseApproveId = randomUUID();
    const courseRejectId = randomUUID();
    const courseExpireId = randomUUID();
    const courseRaceId = randomUUID();
    const courseRevokeId = randomUUID();
    const courseAuditFailId = randomUUID();
    const triggerName = `trg_p10f_audit_fail_${suffix}`;
    const triggerFnName = `fn_p10f_audit_fail_${suffix}`;

    const adminA = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `p10f-admin-a-${suffix}`,
      name: `Admin A ${suffix}`,
    });
    const otherAdminA = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `p10f-other-a-${suffix}`,
      name: `Other Admin A ${suffix}`,
    });
    const adminB = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `p10f-admin-b-${suffix}`,
      name: `Admin B ${suffix}`,
    });
    const teacher = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `p10f-teacher-${suffix}`,
      name: `Teacher P10F ${suffix}`,
      personaOverride: { persona: "TEACHER", status: "ACTIVE" },
    });

    await withIsolatedDb(async (db) => {
      await db.query(
        `UPDATE "user" SET created_at = now() - interval '30 days' WHERE id = ANY($1::text[])`,
        [[adminA.userId, otherAdminA.userId, adminB.userId, teacher.userId]],
      );
      await db.query(
        `INSERT INTO organization (id, name, slug, status, created_at, updated_at)
         VALUES
           ($1, $2, $3, 'ACTIVE', now(), now()),
           ($4, $5, $6, 'ACTIVE', now(), now())`,
        [
          orgAId,
          `Académie Inclusion A ${suffix}`,
          `p10f-org-a-${suffix}`,
          orgBId,
          `Académie Inclusion B ${suffix}`,
          `p10f-org-b-${suffix}`,
        ],
      );

      await db.query(
        `INSERT INTO organization_membership (id, organization_id, user_id, role, status, created_at, updated_at)
         VALUES
           ($1, $2, $3, 'OWNER', 'ACTIVE', now(), now()),
           ($4, $2, $5, 'MANAGER', 'ACTIVE', now(), now()),
           ($6, $7, $8, 'OWNER', 'ACTIVE', now(), now())`,
        [
          randomUUID(),
          orgAId,
          adminA.userId,
          randomUUID(),
          otherAdminA.userId,
          randomUUID(),
          orgBId,
          adminB.userId,
        ],
      );

      for (const [cId, label] of [
        [courseRejectId, `Cours Rejet ${suffix}`],
        [courseApproveId, `Cours Validation ${suffix}`],
        [courseExpireId, `Cours Expiration ${suffix}`],
        [courseRaceId, `Cours Concurrence ${suffix}`],
        [courseRevokeId, `Cours Révocation ${suffix}`],
        [courseAuditFailId, `Cours Réconciliation ${suffix}`],
      ] as const) {
        await db.query(
          `INSERT INTO courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
             category, level, mode, trainer_name, duration_minutes, price_millimes, objectives, published, created_at, updated_at)
           VALUES ($1, $2, $3, $4, 'Résumé', 'ملخص', 'Description', 'وصف',
             'inclusion', 'beginner', 'online', 'Formateur Test', 60, 0, '{"fr":[],"ar":[]}', true, now(), now())`,
          [cId, `p10f-course-${cId.slice(0, 8)}-${suffix}`, label, `دورة ${label}`],
        );
      }
    });

    const screenshotDir = `/tmp/anei-p10f-screenshots`;
    mkdirSync(screenshotDir, { recursive: true });
    const projectTag = testInfo.project.name.replace(/[^a-z0-9_-]/gi, "_");

    try {
      await signInWithIsolatedUser(page, adminA, SEED_PASSWORD, { locale: "fr" });

      if (testInfo.project.name === "chromium") {
        await page.setViewportSize({ width: 1440, height: 900 });
      }

      await page.goto("/fr/admin/approvals");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator("#approvals-org-select")).toHaveValue(orgAId, { timeout: 15_000 });

      // Confirm AI-gated endpoint remains disabled (ENABLE_AI=false in isolated server)
      const aiDisabledStatus = await page.evaluate(async (orgId) => {
        const res = await fetch("/api/ai/tools/propose", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ toolName: "assign_teacher", organizationId: orgId, arguments: {} }),
        });
        return res.status;
      }, orgAId);
      expect(aiDisabledStatus).toBe(403);

      // 1. Create -> Review -> Reject (zero DB mutation)
      await page.locator("#composer-teacher-select").selectOption(teacher.userId);
      await page.locator("#composer-course-select").selectOption(courseRejectId);
      await page.getByTestId("composer-propose-button").click();

      await expect(page.getByTestId("proposal-review-panel")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("proposal-review-panel")).toContainText(`Cours Rejet ${suffix}`);

      await page.getByTestId("reject-proposal-button").click();
      await expect(page.getByTestId("approvals-feedback")).toContainText("rejetée");

      await page.reload();
      await page.locator("#approvals-org-select").selectOption(orgAId);
      await expect(page.getByTestId("proposals-list")).toContainText("Rejeté");

      await withIsolatedDb(async (db) => {
        const r = await db.query(
          `SELECT count(*)::int AS cnt FROM teacher_course_assignment WHERE teacher_user_id = $1 AND course_id = $2`,
          [teacher.userId, courseRejectId],
        );
        expect(r.rows[0].cnt).toBe(0);
      });

      // 2. Create -> Reload persistence -> Tampered hash/args checks -> Approve (once)
      await page.locator("#composer-teacher-select").selectOption(teacher.userId);
      await page.locator("#composer-course-select").selectOption(courseApproveId);
      await page.getByTestId("composer-propose-button").click();

      const hashEl = page.getByTestId("proposal-input-hash");
      await expect(hashEl).toBeVisible({ timeout: 15_000 });
      const approveUrlRes = await page.evaluate(async (orgId) => {
        const res = await fetch(`/api/admin/tool-approvals?organizationId=${orgId}&status=PROPOSED`);
        return (await res.json()) as { proposals: Array<{ id: string; inputHash: string }> };
      }, orgAId);
      const approveExec = approveUrlRes.proposals[0];
      expect(approveExec).toBeTruthy();

      // Reload page and confirm pending proposal persists cleanly before decision
      await page.reload();
      await page.locator("#approvals-org-select").selectOption(orgAId);
      await page.getByTestId(`proposal-row-${approveExec.id}`).click();
      await expect(page.getByTestId("proposal-input-hash")).toHaveText(approveExec.inputHash);

      // Tampered hash and untrusted client arguments via fetch are rejected without execution
      const tamperStatuses = await page.evaluate(
        async ({ execId, orgId }) => {
          const r1 = await fetch(`/api/admin/tool-approvals/${execId}/confirm`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ expectedInputHash: "f".repeat(64), organizationId: orgId }),
          });
          const r2 = await fetch(`/api/admin/tool-approvals/${execId}/confirm`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              expectedInputHash: "f".repeat(64),
              organizationId: orgId,
              arguments: { teacherUserId: "tampered" },
            }),
          });
          return [r1.status, r2.status];
        },
        { execId: approveExec.id, orgId: orgAId },
      );
      expect(tamperStatuses).toEqual([409, 400]);

      // Approve through UI button -> succeeds once
      await page.getByTestId("confirm-proposal-button").click();
      await expect(page.getByTestId("approvals-feedback")).toContainText("exécutée avec succès", {
        timeout: 15_000,
      });
      await expect(
        page.getByTestId("proposal-review-panel").getByTestId(`proposal-status-${approveExec.id}`),
      ).toContainText("Exécuté");
      await expect(page.getByTestId("confirm-proposal-button")).toHaveCount(0);

      // Replay approve attempt fails 409 without duplicating assignment
      const replayStatus = await page.evaluate(
        async ({ execId, hash, orgId }) => {
          const res = await fetch(`/api/admin/tool-approvals/${execId}/confirm`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ expectedInputHash: hash, organizationId: orgId }),
          });
          return res.status;
        },
        { execId: approveExec.id, hash: approveExec.inputHash, orgId: orgAId },
      );
      expect(replayStatus).toBe(409);

      await withIsolatedDb(async (db) => {
        const r = await db.query(
          `SELECT count(*)::int AS cnt FROM teacher_course_assignment WHERE teacher_user_id = $1 AND course_id = $2 AND status = 'ACTIVE'`,
          [teacher.userId, courseApproveId],
        );
        expect(r.rows[0].cnt).toBe(1);
      });

      // Verify end_teacher_assignment works cleanly without unused reason & API rejects free-text reason (400)
      await page.locator("#composer-tool-select").selectOption("end_teacher_assignment");
      await expect(page.locator("#composer-reason-input")).toHaveCount(0);
      const rejectUnusedReasonStatus = await page.evaluate(async (orgId) => {
        const res = await fetch("/api/admin/tool-approvals", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            toolName: "end_teacher_assignment",
            organizationId: orgId,
            arguments: { assignmentId: crypto.randomUUID(), reason: "unused" },
          }),
        });
        return res.status;
      }, orgAId);
      expect(rejectUnusedReasonStatus).toBe(400);

      await page.getByTestId("composer-propose-button").click();
      await expect(page.getByTestId("proposal-review-panel")).toContainText("Clôturer l'affectation", {
        timeout: 15_000,
      });
      await page.getByTestId("reject-proposal-button").click();
      await expect(page.getByTestId("approvals-feedback")).toContainText("rejetée", { timeout: 15_000 });
      await expect(page.getByTestId("proposals-list")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId(`proposal-row-${approveExec.id}`)).toBeVisible({ timeout: 15_000 });
      await expect(page.locator("body")).not.toContainText("Chargement des propositions");
      await expect(page.locator("body")).not.toContainText("Exécution...");
      await page.locator("#composer-tool-select").selectOption("assign_teacher");

      // Capture FR screenshot cleanly scrolled to top (with settled queue + review panel)
      if (testInfo.project.name === "mobile-chromium") {
        await page.setViewportSize({ width: 375, height: 812 });
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: `${screenshotDir}/approvals-fr-${projectTag}.png`,
        fullPage: false,
      });
      await page.screenshot({ path: testInfo.outputPath(`approvals-fr-${projectTag}.png`), fullPage: false });
      const frOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(frOverflow).toBe(false);

      // 3. Cross-user & cross-org access denial using a separate proposal
      const crossCreate = await page.evaluate(
        async ({ tId, cId, orgId }) => {
          const res = await fetch("/api/admin/tool-approvals", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              toolName: "assign_teacher",
              organizationId: orgId,
              arguments: { teacherUserId: tId, courseId: cId },
            }),
          });
          return { status: res.status, data: await res.json() };
        },
        { tId: teacher.userId, cId: courseExpireId, orgId: orgAId },
      );
      expect(crossCreate.status).toBe(201);
      const expExecId = crossCreate.data.executionId as string;

      for (const [alienUser, alienOrg] of [
        [otherAdminA, orgAId],
        [adminB, orgBId],
      ] as const) {
        const ctx = await browser.newContext();
        const alienPage = await ctx.newPage();
        try {
          await signInWithIsolatedUser(alienPage, alienUser, SEED_PASSWORD, { locale: "fr" });
          const getDeny = await alienPage.evaluate(
            async ({ execId, orgId }) => {
              const res = await fetch(`/api/admin/tool-approvals/${execId}?organizationId=${orgId}`);
              return res.status;
            },
            { execId: expExecId, orgId: alienOrg },
          );
          expect(getDeny).toBe(403);
        } finally {
          await ctx.close();
        }
      }

      // 4. Expiry state
      await withIsolatedDb(async (db) => {
        await db.query(
          `UPDATE ai_tool_execution SET expires_at = now() - interval '2 minutes', requested_at = now() - interval '12 minutes' WHERE id = $1`,
          [expExecId],
        );
      });
      await page.reload();
      await page.locator("#approvals-org-select").selectOption(orgAId);
      await page.getByTestId(`proposal-row-${expExecId}`).click();
      await expect(
        page.getByTestId("proposal-review-panel").getByTestId(`proposal-status-${expExecId}`),
      ).toContainText("Expiré");
      await expect(page.getByTestId("confirm-proposal-button")).toHaveCount(0);

      // 5. Concurrent confirmations -> [200, 409] & single DB row
      const raceProposal = await page.evaluate(
        async ({ tId, cId, orgId }) => {
          const pRes = await fetch("/api/admin/tool-approvals", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              toolName: "assign_teacher",
              organizationId: orgId,
              arguments: { teacherUserId: tId, courseId: cId },
            }),
          });
          const created = (await pRes.json()) as { executionId: string };
          const dRes = await fetch(
            `/api/admin/tool-approvals/${created.executionId}?organizationId=${orgId}`,
          );
          const detail = (await dRes.json()) as { proposal: { id: string; inputHash: string } };
          const [c1, c2] = await Promise.all([
            fetch(`/api/admin/tool-approvals/${created.executionId}/confirm`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ expectedInputHash: detail.proposal.inputHash, organizationId: orgId }),
            }),
            fetch(`/api/admin/tool-approvals/${created.executionId}/confirm`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ expectedInputHash: detail.proposal.inputHash, organizationId: orgId }),
            }),
          ]);
          return [c1.status, c2.status].sort((a, b) => a - b);
        },
        { tId: teacher.userId, cId: courseRaceId, orgId: orgAId },
      );
      expect(raceProposal).toEqual([200, 409]);

      // 6. Permission revocation before approval
      const revokeProposal = await page.evaluate(
        async ({ tId, cId, orgId }) => {
          const pRes = await fetch("/api/admin/tool-approvals", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              toolName: "assign_teacher",
              organizationId: orgId,
              arguments: { teacherUserId: tId, courseId: cId },
            }),
          });
          const created = (await pRes.json()) as { executionId: string };
          const dRes = await fetch(
            `/api/admin/tool-approvals/${created.executionId}?organizationId=${orgId}`,
          );
          const detail = (await dRes.json()) as { proposal: { id: string; inputHash: string } };
          return detail.proposal;
        },
        { tId: teacher.userId, cId: courseRevokeId, orgId: orgAId },
      );

      await withIsolatedDb(async (db) => {
        await db.query(
          `UPDATE organization_membership SET status = 'REVOKED' WHERE organization_id = $1 AND user_id = $2`,
          [orgAId, adminA.userId],
        );
      });

      const revokedStatus = await page.evaluate(
        async ({ id, hash, orgId }) => {
          const res = await fetch(`/api/admin/tool-approvals/${id}/confirm`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ expectedInputHash: hash, organizationId: orgId }),
          });
          return res.status;
        },
        { id: revokeProposal.id, hash: revokeProposal.inputHash, orgId: orgAId },
      );
      expect(revokedStatus).toBe(403);

      // Restore adminA membership for remaining checks
      await withIsolatedDb(async (db) => {
        await db.query(
          `UPDATE organization_membership SET status = 'ACTIVE' WHERE organization_id = $1 AND user_id = $2`,
          [orgAId, adminA.userId],
        );
      });

      // 7. Post-action audit/ledger failure via real DB trigger -> non-retryable banner -> reconcile heals
      await page.reload();
      await page.locator("#approvals-org-select").selectOption(orgAId);
      await page.locator("#composer-teacher-select").selectOption(teacher.userId);
      await page.locator("#composer-course-select").selectOption(courseAuditFailId);
      await page.getByTestId("composer-propose-button").click();

      await expect(page.getByTestId("proposal-review-panel")).toContainText(`Cours Réconciliation ${suffix}`, {
        timeout: 15_000,
      });
      const auditFailExecId = (await page.locator('[data-testid="proposal-review-panel"] span.font-mono').first().textContent())?.trim();
      expect(auditFailExecId).toBeTruthy();

      // Install targeted trigger simulating audit_logs failure AFTER teacher_course_assignment commits
      await withIsolatedDb(async (db) => {
        await db.query(`
          CREATE OR REPLACE FUNCTION "${triggerFnName}"()
          RETURNS trigger AS $$
          BEGIN
            IF NEW.action = 'ai.tool.executed' AND NEW.entity_id = '${auditFailExecId}' THEN
              RAISE EXCEPTION 'SIMULATED_AUDIT_WRITE_FAILURE';
            END IF;
            RETURN NEW;
          END;
          $$ LANGUAGE plpgsql;
        `);
        await db.query(`
          CREATE TRIGGER "${triggerName}"
          BEFORE INSERT ON audit_logs
          FOR EACH ROW EXECUTE FUNCTION "${triggerFnName}"();
        `);
      });

      await page.getByTestId("confirm-proposal-button").click();
      await expect(page.getByTestId("committed-audit-pending-banner")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("confirm-proposal-button")).toHaveCount(0);

      // Reload verifies non-retryable committed state survives refresh
      await page.reload();
      await page.locator("#approvals-org-select").selectOption(orgAId);
      await page.getByTestId(`proposal-row-${auditFailExecId}`).click();
      await expect(page.getByTestId("committed-audit-pending-banner")).toBeVisible();
      await expect(page.getByTestId("confirm-proposal-button")).toHaveCount(0);

      // Verify REVOKED membership and SUSPENDED org block real-HTTP detail, reject, confirm, reconcile, and AI endpoints
      const beforeRevokeState = await withIsolatedDb(async (db) => {
        const execRes = await db.query(
          `SELECT id, status, ledger_status FROM ai_tool_execution WHERE id = ANY($1::text[]) ORDER BY id`,
          [[revokeProposal.id, auditFailExecId]],
        );
        const auditRes = await db.query(
          `SELECT count(*)::int AS cnt FROM audit_logs WHERE entity_id = ANY($1::text[])`,
          [[revokeProposal.id, auditFailExecId]],
        );
        return { execRows: execRes.rows, auditCount: auditRes.rows[0].cnt };
      });

      const assertBrowserRevocationMatrix = async () => {
        const resMatrix = await page.evaluate(
          async ({ orgId, propId, hash, recId }) => {
            const rList = await fetch(`/api/admin/tool-approvals?organizationId=${orgId}`);
            const listJson = await rList.json();
            const rDetail = await fetch(`/api/admin/tool-approvals/${propId}?organizationId=${orgId}`);
            const detailJson = await rDetail.json();
            const rReject = await fetch(`/api/admin/tool-approvals/${propId}/reject`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ organizationId: orgId }),
            });
            const rConfirm = await fetch(`/api/admin/tool-approvals/${propId}/confirm`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ expectedInputHash: hash, organizationId: orgId }),
            });
            const rReconcile = await fetch(`/api/admin/tool-approvals/${recId}/reconcile`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ organizationId: orgId }),
            });
            const rAiPending = await fetch(`/api/ai/tools/pending?organizationId=${orgId}`);
            const rAiReject = await fetch(`/api/ai/tools/reject`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ executionId: propId, organizationId: orgId }),
            });
            return {
              listStatus: rList.status,
              hasListProposals: "proposals" in listJson,
              detailStatus: rDetail.status,
              hasDetailProposal: "proposal" in detailJson,
              rejectStatus: rReject.status,
              confirmStatus: rConfirm.status,
              reconcileStatus: rReconcile.status,
              aiPendingStatus: rAiPending.status,
              aiRejectStatus: rAiReject.status,
            };
          },
          { orgId: orgAId, propId: revokeProposal.id, hash: revokeProposal.inputHash, recId: auditFailExecId! },
        );
        expect(resMatrix).toEqual({
          listStatus: 403,
          hasListProposals: false,
          detailStatus: 403,
          hasDetailProposal: false,
          rejectStatus: 403,
          confirmStatus: 403,
          reconcileStatus: 403,
          aiPendingStatus: 403,
          aiRejectStatus: 403,
        });

        await withIsolatedDb(async (db) => {
          const execRes = await db.query(
            `SELECT id, status, ledger_status FROM ai_tool_execution WHERE id = ANY($1::text[]) ORDER BY id`,
            [[revokeProposal.id, auditFailExecId]],
          );
          const auditRes = await db.query(
            `SELECT count(*)::int AS cnt FROM audit_logs WHERE entity_id = ANY($1::text[])`,
            [[revokeProposal.id, auditFailExecId]],
          );
          expect(execRes.rows).toEqual(beforeRevokeState.execRows);
          expect(auditRes.rows[0].cnt).toBe(beforeRevokeState.auditCount);
        });
      };

      await withIsolatedDb(async (db) => {
        await db.query(
          `UPDATE organization_membership SET status = 'REVOKED' WHERE organization_id = $1 AND user_id = $2`,
          [orgAId, adminA.userId],
        );
      });
      await assertBrowserRevocationMatrix();

      await withIsolatedDb(async (db) => {
        await db.query(
          `UPDATE organization_membership SET status = 'ACTIVE' WHERE organization_id = $1 AND user_id = $2`,
          [orgAId, adminA.userId],
        );
        await db.query(`UPDATE organization SET status = 'SUSPENDED' WHERE id = $1`, [orgAId]);
      });
      await assertBrowserRevocationMatrix();

      // Restore active organization + drop trigger so authorized manager can reconcile via UI
      await withIsolatedDb(async (db) => {
        await db.query(`UPDATE organization SET status = 'ACTIVE' WHERE id = $1`, [orgAId]);
        await db.query(`DROP TRIGGER IF EXISTS "${triggerName}" ON audit_logs`);
        await db.query(`DROP FUNCTION IF EXISTS "${triggerFnName}"()`);
      });

      await page.getByTestId("reconcile-proposal-button").click();
      await expect(
        page.getByTestId("proposal-review-panel").getByTestId(`proposal-status-${auditFailExecId}`),
      ).toContainText("Réconcilié", {
        timeout: 15_000,
      });
      await expect(page.getByTestId("committed-audit-pending-banner")).toHaveCount(0);

      await withIsolatedDb(async (db) => {
        const assignCount = await db.query(
          `SELECT count(*)::int AS cnt FROM teacher_course_assignment WHERE teacher_user_id = $1 AND course_id = $2`,
          [teacher.userId, courseAuditFailId],
        );
        expect(assignCount.rows[0].cnt).toBe(1);
        const auditCount = await db.query(
          `SELECT count(*)::int AS cnt FROM audit_logs WHERE entity_id = $1 AND action = 'ai.tool.executed'`,
          [auditFailExecId],
        );
        expect(auditCount.rows[0].cnt).toBe(1);
      });

      // 8. Arabic RTL view + settled queue wait + 375px mobile & desktop overflow verification + screenshots
      await page.goto("/ar/admin/approvals");
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.getByRole("heading", { level: 1 })).toContainText("موافقات الإجراءات الحساسة");
      await expect(page.locator("#approvals-org-select")).toHaveValue(orgAId, { timeout: 15_000 });
      await expect(page.getByTestId("proposals-list")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId(`proposal-row-${auditFailExecId}`)).toBeVisible({ timeout: 15_000 });
      await expect(page.locator("body")).not.toContainText("جاري تحميل المقترحات");
      await page.evaluate(() => window.scrollTo(0, 0));

      if (testInfo.project.name === "mobile-chromium") {
        await page.setViewportSize({ width: 375, height: 812 });
      }
      const arLayout = await page.evaluate(() => {
        const sel = document.getElementById("approvals-org-select");
        const rect = sel?.getBoundingClientRect();
        return {
          scrollOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
          selectInsideViewport: Boolean(rect && rect.left >= 0 && rect.right <= window.innerWidth + 1),
        };
      });
      expect(arLayout.scrollOverflow).toBe(false);
      expect(arLayout.selectInsideViewport).toBe(true);
      await page.screenshot({
        path: `${screenshotDir}/approvals-ar-rtl-${projectTag}.png`,
        fullPage: false,
      });
      await page.screenshot({
        path: testInfo.outputPath(`approvals-ar-rtl-${projectTag}.png`),
        fullPage: false,
      });
    } finally {
      await withIsolatedDb(async (db) => {
        await db.query(`DROP TRIGGER IF EXISTS "${triggerName}" ON audit_logs`).catch(() => undefined);
        await db.query(`DROP FUNCTION IF EXISTS "${triggerFnName}"()`).catch(() => undefined);
        await db.query(`DELETE FROM teacher_course_assignment WHERE teacher_user_id = $1`, [teacher.userId]).catch(() => undefined);
        await db.query(`DELETE FROM audit_logs WHERE actor_user_id = ANY($1::text[])`, [[adminA.userId, otherAdminA.userId, adminB.userId]]).catch(() => undefined);
        await db.query(`DELETE FROM ai_tool_execution WHERE user_id = ANY($1::text[])`, [[adminA.userId, otherAdminA.userId, adminB.userId]]).catch(() => undefined);
        await db.query(`DELETE FROM ai_conversation WHERE user_id = ANY($1::text[])`, [[adminA.userId, otherAdminA.userId, adminB.userId]]).catch(() => undefined);
        await db.query(`DELETE FROM courses WHERE id = ANY($1::text[])`, [[courseRejectId, courseApproveId, courseExpireId, courseRaceId, courseRevokeId, courseAuditFailId]]).catch(() => undefined);
        await db.query(`DELETE FROM organization_membership WHERE organization_id = ANY($1::text[])`, [[orgAId, orgBId]]).catch(() => undefined);
        await db.query(`DELETE FROM organization WHERE id = ANY($1::text[])`, [[orgAId, orgBId]]).catch(() => undefined);
      });
      await teacher.cleanup();
      await adminB.cleanup();
      await otherAdminA.cleanup();
      await adminA.cleanup();
    }
  });
});
