import "dotenv/config";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, test } from "@playwright/test";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  verifyIsolatedRunDatabaseOwnership,
} from "./fixtures/isolated-auth";

const SEED_PASSWORD = process.env.TEST_SEED_PASSWORD ?? "DemoAdmin!!2026";
const SEED_LEARNER_PASSWORD = process.env.TEST_LEARNER_PASSWORD ?? "DemoLearner!2026";
const AI_ENABLED_MODE = process.env.ANEI_E2E_ENABLE_AI === "true";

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

test.describe("Real Next.js HTTP /api/ai/tools/* routes (enabled & disabled modes)", () => {
  test("verifies /api/ai/tools/pending, propose, reject, and confirm over real HTTP with org revocation, suspension, cross-user/org denial, org-null safety, and disabled-gate 403", async ({
    browser,
    page,
  }) => {
    test.setTimeout(150_000);
    const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
    const orgAId = randomUUID();
    const orgBId = randomUUID();
    const course1Id = randomUUID();
    const course2Id = randomUUID();
    const course3Id = randomUUID();

    const adminA = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `ai-rt-admin-a-${suffix}`,
      name: `AI Route Admin A ${suffix}`,
    });
    const otherAdminA = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `ai-rt-other-a-${suffix}`,
      name: `AI Route Other A ${suffix}`,
    });
    const adminB = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `ai-rt-admin-b-${suffix}`,
      name: `AI Route Admin B ${suffix}`,
    });
    const teacher = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `ai-rt-teacher-${suffix}`,
      name: `AI Route Teacher ${suffix}`,
      personaOverride: { persona: "TEACHER", status: "ACTIVE" },
    });
    const learner = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: `ai-rt-learner-${suffix}`,
      name: `AI Route Learner ${suffix}`,
    });

    await withIsolatedDb(async (db) => {
      await db.query(
        `UPDATE "user" SET created_at = now() - interval '30 days' WHERE id = ANY($1::text[])`,
        [[adminA.userId, otherAdminA.userId, adminB.userId, teacher.userId, learner.userId]],
      );

      await db.query(
        `INSERT INTO organization (id, name, slug, status, created_at, updated_at)
         VALUES
           ($1, $2, $3, 'ACTIVE', now(), now()),
           ($4, $5, $6, 'ACTIVE', now(), now())`,
        [orgAId, `Org AI A ${suffix}`, `ai-rt-org-a-${suffix}`, orgBId, `Org AI B ${suffix}`, `ai-rt-org-b-${suffix}`],
      );

      await db.query(
        `INSERT INTO organization_membership (id, organization_id, user_id, role, status, created_at, updated_at)
         VALUES
           ($1, $2, $3, 'OWNER', 'ACTIVE', now(), now()),
           ($4, $2, $5, 'MANAGER', 'ACTIVE', now(), now()),
           ($6, $7, $8, 'OWNER', 'ACTIVE', now(), now())`,
        [randomUUID(), orgAId, adminA.userId, randomUUID(), otherAdminA.userId, randomUUID(), orgBId, adminB.userId],
      );

      for (const [cId, title] of [
        [course1Id, `Cours AI 1 ${suffix}`],
        [course2Id, `Cours AI 2 ${suffix}`],
        [course3Id, `Cours AI 3 ${suffix}`],
      ] as const) {
        await db.query(
          `INSERT INTO courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
             category, level, mode, trainer_name, duration_minutes, price_millimes, objectives, published, created_at, updated_at)
           VALUES ($1, $2, $3, $4, 'Sum', 'ملخص', 'Desc', 'وصف',
             'inclusion', 'beginner', 'online', 'Trainer', 60, 0, '{"fr":[],"ar":[]}', true, now(), now())`,
          [cId, `ai-rt-course-${cId.slice(0, 8)}-${suffix}`, title, `دورة ${title}`],
        );
      }
    });

    try {
      await signInWithIsolatedUser(page, adminA, SEED_PASSWORD, { locale: "fr" });

      if (!AI_ENABLED_MODE) {
        // Default / production-safe posture: ENABLE_AI=false rejects every /api/ai/tools/* route with 403
        const disabledStatuses = await page.evaluate(async (orgId) => {
          const rPending = await fetch(`/api/ai/tools/pending?organizationId=${orgId}`);
          const rPendingJson = await rPending.json();
          const rPropose = await fetch("/api/ai/tools/propose", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ toolName: "assign_teacher", organizationId: orgId, arguments: {} }),
          });
          const rReject = await fetch("/api/ai/tools/reject", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ executionId: "00000000-0000-4000-8000-000000000001", organizationId: orgId }),
          });
          const rConfirm = await fetch("/api/ai/tools/confirm", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              executionId: "00000000-0000-4000-8000-000000000001",
              expectedInputHash: "0".repeat(64),
              organizationId: orgId,
            }),
          });
          return {
            pendingStatus: rPending.status,
            hasProposals: "proposals" in rPendingJson,
            proposeStatus: rPropose.status,
            rejectStatus: rReject.status,
            confirmStatus: rConfirm.status,
          };
        }, orgAId);

        expect(disabledStatuses).toEqual({
          pendingStatus: 403,
          hasProposals: false,
          proposeStatus: 403,
          rejectStatus: 403,
          confirmStatus: 403,
        });
        return;
      }

      // -----------------------------------------------------------------------
      // ENABLE_AI=true real Next.js HTTP route verification (zero live LLM keys)
      // -----------------------------------------------------------------------
      // 1. Authorized active OWNER (adminA) creates orgA proposals via both /api/ai/tools/propose and
      // /api/admin/tool-approvals (201), keeping execHold pending for revocation & suspension checks
      const created = await page.evaluate(
        async ({ tId, c1, c2, c3, orgId }) => {
          const postPropose = (url: string, courseId: string) =>
            fetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                toolName: "assign_teacher",
                organizationId: orgId,
                arguments: { teacherUserId: tId, courseId },
              }),
            }).then(async (r) => ({ status: r.status, body: (await r.json()) as { executionId?: string } }));

          const pRejectNow = await postPropose("/api/ai/tools/propose", c1);
          const pHold = await postPropose("/api/ai/tools/propose", c2);
          const pAdminComposer = await postPropose("/api/admin/tool-approvals", c3);
          const listRes = await fetch(`/api/ai/tools/pending?organizationId=${orgId}`);
          const listBody = (await listRes.json()) as {
            proposals: Array<{ id: string; inputHash: string; status: string; organizationId: string | null }>;
          };
          return { pRejectNow, pHold, pAdminComposer, listStatus: listRes.status, listBody };
        },
        { tId: teacher.userId, c1: course1Id, c2: course2Id, c3: course3Id, orgId: orgAId },
      );

      expect(created.pRejectNow.status).toBe(201);
      expect(created.pHold.status).toBe(201);
      expect(created.pAdminComposer.status).toBe(201);
      expect(created.pAdminComposer.body.executionId).toBeTruthy();
      expect(created.listStatus).toBe(200);
      const execRejectNow = created.pRejectNow.body.executionId!;
      const execHold = created.pHold.body.executionId!;
      const holdItem = created.listBody.proposals.find((p) => p.id === execHold);
      expect(holdItem).toBeTruthy();

      // Seed an additional proposal belonging to otherAdminA in orgA and adminB in orgB so scoping is verified
      const otherCtx = await browser.newContext();
      const otherPage = await otherCtx.newPage();
      let otherExecId = "";
      try {
        await signInWithIsolatedUser(otherPage, otherAdminA, SEED_PASSWORD, { locale: "fr" });
        const otherRes = await otherPage.evaluate(
          async ({ tId, cId, orgId }) => {
            const p = await fetch("/api/ai/tools/propose", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                toolName: "assign_teacher",
                organizationId: orgId,
                arguments: { teacherUserId: tId, courseId: cId },
              }),
            });
            return { status: p.status, body: (await p.json()) as { executionId: string } };
          },
          { tId: teacher.userId, cId: course3Id, orgId: orgAId },
        );
        expect(otherRes.status).toBe(201);
        otherExecId = otherRes.body.executionId;

        // Cross-user isolation: adminA's pending list must NOT include otherAdminA's proposal,
        // and otherAdminA cannot reject adminA's proposal
        const crossUserRejectStatus = await otherPage.evaluate(
          async ({ execId, orgId }) => {
            const r = await fetch("/api/ai/tools/reject", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ executionId: execId, organizationId: orgId }),
            });
            return r.status;
          },
          { execId: execHold, orgId: orgAId },
        );
        expect(crossUserRejectStatus).toBe(403);
      } finally {
        await otherCtx.close();
      }

      // Cross-org isolation: adminB (OWNER of orgB) denied reading pending list or rejecting/confirming orgA
      const orgBCtx = await browser.newContext();
      const orgBPage = await orgBCtx.newPage();
      try {
        await signInWithIsolatedUser(orgBPage, adminB, SEED_PASSWORD, { locale: "fr" });
        const crossOrgChecks = await orgBPage.evaluate(
          async ({ orgA, execId, hash }) => {
            const rList = await fetch(`/api/ai/tools/pending?organizationId=${orgA}`);
            const listJson = await rList.json();
            const rReject = await fetch("/api/ai/tools/reject", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ executionId: execId, organizationId: orgA }),
            });
            const rConfirm = await fetch("/api/ai/tools/confirm", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ executionId: execId, expectedInputHash: hash, organizationId: orgA }),
            });
            return {
              listStatus: rList.status,
              hasProposals: "proposals" in listJson,
              rejectStatus: rReject.status,
              confirmStatus: rConfirm.status,
            };
          },
          { orgA: orgAId, execId: execHold, hash: holdItem!.inputHash },
        );
        expect(crossOrgChecks).toEqual({
          listStatus: 403,
          hasProposals: false,
          rejectStatus: 403,
          confirmStatus: 403,
        });
      } finally {
        await orgBCtx.close();
      }

      // Active adminA list returns only adminA's orgA proposals (excludes otherAdminA & orgB),
      // and adminA can reject their own proposal cleanly
      const activeListAndReject = await page.evaluate(
        async ({ orgId, ownId, alienId, rejectId }) => {
          const rList = await fetch(`/api/ai/tools/pending?organizationId=${orgId}`);
          const listJson = (await rList.json()) as { proposals: Array<{ id: string }> };
          const rReject = await fetch("/api/ai/tools/reject", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ executionId: rejectId, organizationId: orgId }),
          });
          return {
            listStatus: rList.status,
            hasOwn: listJson.proposals.some((p) => p.id === ownId),
            hasAlien: listJson.proposals.some((p) => p.id === alienId),
            rejectStatus: rReject.status,
          };
        },
        { orgId: orgAId, ownId: execHold, alienId: otherExecId, rejectId: execRejectNow },
      );
      expect(activeListAndReject).toEqual({
        listStatus: 200,
        hasOwn: true,
        hasAlien: false,
        rejectStatus: 200,
      });

      // Set past TTL on execHold to also prove no lazy EXPIRED mutation happens once access is revoked
      await withIsolatedDb(async (db) => {
        await db.query(
          `UPDATE ai_tool_execution SET expires_at = now() - interval '2 minutes' WHERE id = $1`,
          [execHold],
        );
      });

      const baselineState = await withIsolatedDb(async (db) => {
        const execRes = await db.query(
          `SELECT id, status, ledger_status, rejected_at, expired_at FROM ai_tool_execution WHERE user_id = $1 ORDER BY id`,
          [adminA.userId],
        );
        const convRes = await db.query(
          `SELECT count(*)::int AS cnt FROM ai_conversation WHERE user_id = $1`,
          [adminA.userId],
        );
        const auditRes = await db.query(
          `SELECT count(*)::int AS cnt FROM audit_logs WHERE actor_user_id = $1`,
          [adminA.userId],
        );
        return { rows: execRes.rows, convCount: convRes.rows[0].cnt, auditCount: auditRes.rows[0].cnt };
      });

      const assertAiRoutesDeniedWithoutMutation = async () => {
        const checks = await page.evaluate(
          async ({ orgId, execId, hash, tId, cId }) => {
            const proposePayload = JSON.stringify({
              toolName: "assign_teacher",
              organizationId: orgId,
              arguments: { teacherUserId: tId, courseId: cId },
            });
            const rPropose = await fetch("/api/ai/tools/propose", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: proposePayload,
            });
            const proposeJson = (await rPropose.json()) as { executionId?: string };
            const rAdminPropose = await fetch("/api/admin/tool-approvals", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: proposePayload,
            });
            const adminProposeJson = (await rAdminPropose.json()) as { executionId?: string };
            const rPendingExplicit = await fetch(`/api/ai/tools/pending?organizationId=${orgId}`);
            const explicitJson = await rPendingExplicit.json();
            const rPendingNull = await fetch("/api/ai/tools/pending");
            const nullJson = (await rPendingNull.json()) as { proposals: Array<{ id: string }> };
            const rRejectExplicit = await fetch("/api/ai/tools/reject", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ executionId: execId, organizationId: orgId }),
            });
            const rRejectOmittedOrg = await fetch("/api/ai/tools/reject", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ executionId: execId }),
            });
            const rConfirmExplicit = await fetch("/api/ai/tools/confirm", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ executionId: execId, expectedInputHash: hash, organizationId: orgId }),
            });
            const rConfirmOmittedOrg = await fetch("/api/ai/tools/confirm", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ executionId: execId, expectedInputHash: hash }),
            });
            return {
              proposeStatus: rPropose.status,
              proposeHasExecutionId: "executionId" in proposeJson,
              adminProposeStatus: rAdminPropose.status,
              adminProposeHasExecutionId: "executionId" in adminProposeJson,
              pendingExplicitStatus: rPendingExplicit.status,
              hasExplicitProposals: "proposals" in explicitJson,
              pendingNullStatus: rPendingNull.status,
              leakedOrgInNullList: nullJson.proposals.some((p) => p.id === execId),
              rejectExplicitStatus: rRejectExplicit.status,
              rejectOmittedOrgStatus: rRejectOmittedOrg.status,
              confirmExplicitStatus: rConfirmExplicit.status,
              confirmOmittedOrgStatus: rConfirmOmittedOrg.status,
            };
          },
          { orgId: orgAId, execId: execHold, hash: holdItem!.inputHash, tId: teacher.userId, cId: course3Id },
        );

        expect(checks).toEqual({
          proposeStatus: 403,
          proposeHasExecutionId: false,
          adminProposeStatus: 403,
          adminProposeHasExecutionId: false,
          pendingExplicitStatus: 403,
          hasExplicitProposals: false,
          pendingNullStatus: 200,
          leakedOrgInNullList: false,
          rejectExplicitStatus: 403,
          rejectOmittedOrgStatus: 403,
          confirmExplicitStatus: 403,
          confirmOmittedOrgStatus: 403,
        });

        await withIsolatedDb(async (db) => {
          const execRes = await db.query(
            `SELECT id, status, ledger_status, rejected_at, expired_at FROM ai_tool_execution WHERE user_id = $1 ORDER BY id`,
            [adminA.userId],
          );
          const convRes = await db.query(
            `SELECT count(*)::int AS cnt FROM ai_conversation WHERE user_id = $1`,
            [adminA.userId],
          );
          const auditRes = await db.query(
            `SELECT count(*)::int AS cnt FROM audit_logs WHERE actor_user_id = $1`,
            [adminA.userId],
          );
          expect(execRes.rows).toEqual(baselineState.rows);
          expect(convRes.rows[0].cnt).toBe(baselineState.convCount);
          expect(auditRes.rows[0].cnt).toBe(baselineState.auditCount);
        });
      };

      // 2. Revoke membership -> real HTTP pending & reject & confirm denied 403 with 0 DB/audit changes
      await withIsolatedDb(async (db) => {
        await db.query(
          `UPDATE organization_membership SET status = 'REVOKED' WHERE organization_id = $1 AND user_id = $2`,
          [orgAId, adminA.userId],
        );
      });
      await assertAiRoutesDeniedWithoutMutation();

      // 3. Restore membership, suspend organization -> real HTTP pending & reject & confirm denied 403 with 0 DB/audit changes
      await withIsolatedDb(async (db) => {
        await db.query(
          `UPDATE organization_membership SET status = 'ACTIVE' WHERE organization_id = $1 AND user_id = $2`,
          [orgAId, adminA.userId],
        );
        await db.query(`UPDATE organization SET status = 'SUSPENDED' WHERE id = $1`, [orgAId]);
      });
      await assertAiRoutesDeniedWithoutMutation();

      // 4. Preserve safe actor-scoped org-null proposals over real HTTP for authenticated learner
      const nonOrgExecId = randomUUID();
      const nonOrgConvId = randomUUID();
      await withIsolatedDb(async (db) => {
        await db.query(
          `INSERT INTO ai_conversation (id, user_id, organization_id, title, status, created_at, updated_at)
           VALUES ($1, $2, NULL, 'OrgNull Conv', 'ACTIVE', now(), now())`,
          [nonOrgConvId, learner.userId],
        );
        await db.query(
          `INSERT INTO ai_tool_execution
             (id, conversation_id, user_id, organization_id, tool_name, risk_level, input_hash, safe_input_preview, status, ledger_status, requested_at, expires_at)
           VALUES ($1, $2, $3, NULL, 'create_appointment', 'BUSINESS_WRITE', $4, '{"redacted":false}'::jsonb, 'PROPOSED', 'PENDING', now(), now() + interval '10 minutes')`,
          [nonOrgExecId, nonOrgConvId, learner.userId, "b".repeat(64)],
        );
      });

      const learnerCtx = await browser.newContext();
      const learnerPage = await learnerCtx.newPage();
      try {
        await signInWithIsolatedUser(learnerPage, learner, SEED_LEARNER_PASSWORD, { locale: "fr" });
        const learnerResult = await learnerPage.evaluate(async (execId) => {
          const rList = await fetch("/api/ai/tools/pending");
          const listBody = (await rList.json()) as { proposals: Array<{ id: string }> };
          const rReject = await fetch("/api/ai/tools/reject", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ executionId: execId }),
          });
          return {
            listStatus: rList.status,
            hasOwnOrgNull: listBody.proposals.some((p) => p.id === execId),
            rejectStatus: rReject.status,
          };
        }, nonOrgExecId);
        expect(learnerResult).toEqual({
          listStatus: 200,
          hasOwnOrgNull: true,
          rejectStatus: 200,
        });
      } finally {
        await learnerCtx.close();
      }
    } finally {
      await withIsolatedDb(async (db) => {
        await db.query(`DELETE FROM teacher_course_assignment WHERE teacher_user_id = $1`, [teacher.userId]).catch(() => undefined);
        await db.query(`DELETE FROM audit_logs WHERE actor_user_id = ANY($1::text[])`, [[adminA.userId, otherAdminA.userId, adminB.userId, learner.userId]]).catch(() => undefined);
        await db.query(`DELETE FROM ai_tool_execution WHERE user_id = ANY($1::text[])`, [[adminA.userId, otherAdminA.userId, adminB.userId, learner.userId]]).catch(() => undefined);
        await db.query(`DELETE FROM ai_conversation WHERE user_id = ANY($1::text[])`, [[adminA.userId, otherAdminA.userId, adminB.userId, learner.userId]]).catch(() => undefined);
        await db.query(`DELETE FROM courses WHERE id = ANY($1::text[])`, [[course1Id, course2Id, course3Id]]).catch(() => undefined);
        await db.query(`DELETE FROM organization_membership WHERE organization_id = ANY($1::text[])`, [[orgAId, orgBId]]).catch(() => undefined);
        await db.query(`DELETE FROM organization WHERE id = ANY($1::text[])`, [[orgAId, orgBId]]).catch(() => undefined);
      });
      await learner.cleanup();
      await teacher.cleanup();
      await adminB.cleanup();
      await otherAdminA.cleanup();
      await adminA.cleanup();
    }
  });
});
