import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Client } from "pg";
import { resolveAnalyticsWindow } from "@/modules/analytics/domain/filters";
import {
  authorizeAdminAnalyticsAccess,
  listAuthorizedAnalyticsOrganizations,
} from "@/server/services/admin-analytics-auth";
import {
  getCrossDomainAnalyticsOverview,
  getCrossDomainCohortAnalytics,
  getCrossDomainFunnelAnalytics,
  getCrossDomainUsageAnalytics,
} from "@/server/queries/admin-cross-domain-analytics";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const rawTestDbUrl = process.env.TEST_DATABASE_URL?.trim();

function assertDisposableLoopbackDbUrl(urlStr: string): string {
  const parsed = new URL(urlStr);
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Refusing integration test on non-loopback host "${parsed.hostname}"`);
  }
  const dbName = parsed.pathname.replace(/^\/+/, "");
  if (!dbName || dbName === "anei" || dbName.includes("prod")) {
    throw new Error(`Refusing integration test on non-disposable database "${dbName}"`);
  }
  return urlStr;
}

const url = rawTestDbUrl ? assertDisposableLoopbackDbUrl(rawTestDbUrl) : undefined;

async function withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
  assert.ok(url, "TEST_DATABASE_URL must be explicitly set to a disposable loopback PostgreSQL database");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function seedUser(
  client: Client,
  role: "USER" | "ADMIN" | "SUPER_ADMIN" = "ADMIN",
  label = "P13",
) {
  const id = crypto.randomUUID();
  await client.query(
    `insert into "user" (id, name, email, email_verified, role, profile_type, created_at, updated_at)
     values ($1, $2, $3, true, $4, 'learner', now(), now())`,
    [id, `${label} ${role}`, `p13-${id}@example.test`, role],
  );
  if (role === "ADMIN") {
    await client.query(
      `insert into admin_staff_role (user_id, role) values ($1, 'SUPPORT') on conflict do nothing`,
      [id],
    );
  }
  return id;
}

async function cleanupFixtureData(
  client: Client,
  ids: { orgIds: string[]; userIds: string[]; courseIds: string[] },
) {
  if (ids.orgIds.length) {
    await client.query(`delete from crm_broadcast where organization_id = any($1)`, [ids.orgIds]);
    await client.query(`delete from crm_automation_rule where organization_id = any($1)`, [ids.orgIds]);
    await client.query(`delete from whatsapp_message where organization_id = any($1)`, [ids.orgIds]);
    await client.query(`delete from whatsapp_template where organization_id = any($1)`, [ids.orgIds]);
    await client.query(`delete from whatsapp_account where organization_id = any($1)`, [ids.orgIds]);
    await client.query(`delete from account_invitation where organization_id = any($1)`, [ids.orgIds]);
    await client.query(`delete from admission where organization_id = any($1)`, [ids.orgIds]);
    await client.query(`delete from assessment where organization_id = any($1)`, [ids.orgIds]);
    await client.query(
      `delete from appointment_event where appointment_id in (select id from appointment where organization_id = any($1))`,
      [ids.orgIds],
    );
    await client.query(`delete from appointment where organization_id = any($1)`, [ids.orgIds]);
    await client.query(
      `delete from crm_contact_activity where contact_id in (select id from crm_contact where organization_id = any($1))`,
      [ids.orgIds],
    );
    await client.query(`delete from cohort where organization_id = any($1)`, [ids.orgIds]);
    await client.query(`delete from crm_contact where organization_id = any($1)`, [ids.orgIds]);
    await client.query(`delete from crm_pipeline_stage where organization_id = any($1)`, [ids.orgIds]);
    await client.query(`delete from crm_pipeline where organization_id = any($1)`, [ids.orgIds]);
    await client.query(`delete from organization where id = any($1)`, [ids.orgIds]);
  }
  if (ids.courseIds.length) {
    await client.query(`delete from certificates where course_id = any($1)`, [ids.courseIds]);
    await client.query(`delete from enrollments where course_id = any($1)`, [ids.courseIds]);
    await client.query(`delete from courses where id = any($1)`, [ids.courseIds]);
  }
  if (ids.userIds.length) {
    await client.query(`delete from audit_logs where actor_user_id = any($1)`, [ids.userIds]);
    await client.query(`delete from "user" where id = any($1)`, [ids.userIds]);
  }
}

test(
  "Phase 13 authorization: enforces SUPER_ADMIN global boundary, active STAFF+ org membership, and zero cross-tenant leakage",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const superAdminId = await seedUser(client, "SUPER_ADMIN", "Super");
      const managerAId = await seedUser(client, "ADMIN", "MgrA");
      const viewerAId = await seedUser(client, "ADMIN", "ViewA");
      const plainUserId = await seedUser(client, "USER", "Plain");

      const orgAId = crypto.randomUUID();
      const orgBId = crypto.randomUUID();
      const suspendedOrgId = crypto.randomUUID();

      await client.query(
        `insert into organization (id, name, slug, status, created_at, updated_at) values
          ($1, 'Analytics Org A', $4, 'ACTIVE', now(), now()),
          ($2, 'Analytics Org B', $5, 'ACTIVE', now(), now()),
          ($3, 'Analytics Suspended', $6, 'SUSPENDED', now(), now())`,
        [
          orgAId,
          orgBId,
          suspendedOrgId,
          `p13-a-${orgAId.slice(0, 8)}`,
          `p13-b-${orgBId.slice(0, 8)}`,
          `p13-s-${suspendedOrgId.slice(0, 8)}`,
        ],
      );

      await client.query(
        `insert into organization_membership (id, organization_id, user_id, role, status, created_at, updated_at) values
          ($1, $2, $3, 'MANAGER', 'ACTIVE', now(), now()),
          ($4, $2, $5, 'VIEWER', 'ACTIVE', now(), now()),
          ($6, $2, $7, 'OWNER', 'ACTIVE', now(), now()),
          ($8, $9, $3, 'OWNER', 'REVOKED', now(), now()),
          ($10, $11, $3, 'OWNER', 'ACTIVE', now(), now())`,
        [
          crypto.randomUUID(),
          orgAId,
          managerAId,
          crypto.randomUUID(),
          viewerAId,
          crypto.randomUUID(),
          plainUserId,
          crypto.randomUUID(),
          orgBId,
          crypto.randomUUID(),
          suspendedOrgId,
        ],
      );

      try {
        // SUPER_ADMIN: global and any org allowed; unknown org UUID returns 404
        const saGlobal = await authorizeAdminAnalyticsAccess({
          userId: superAdminId,
          platformRole: "SUPER_ADMIN",
          requestedOrganizationId: "all",
        });
        assert.equal(saGlobal.allowed, true);
        if (saGlobal.allowed) assert.equal(saGlobal.scope, "global");

        const saOmitted = await authorizeAdminAnalyticsAccess({
          userId: superAdminId,
          platformRole: "SUPER_ADMIN",
        });
        assert.equal(saOmitted.allowed, true);
        if (saOmitted.allowed) assert.equal(saOmitted.scope, "global");

        const saOrgB = await authorizeAdminAnalyticsAccess({
          userId: superAdminId,
          platformRole: "SUPER_ADMIN",
          requestedOrganizationId: orgBId,
        });
        assert.equal(saOrgB.allowed, true);

        const saMissing = await authorizeAdminAnalyticsAccess({
          userId: superAdminId,
          platformRole: "SUPER_ADMIN",
          requestedOrganizationId: crypto.randomUUID(),
        });
        assert.equal(saMissing.allowed, false);
        if (!saMissing.allowed) assert.equal(saMissing.status, 404);

        // Manager of Org A: Org A allowed; omitted / "all" / Org B (REVOKED) / Suspended Org denied 403
        const mgrAOk = await authorizeAdminAnalyticsAccess({
          userId: managerAId,
          platformRole: "ADMIN",
          requestedOrganizationId: orgAId,
        });
        assert.equal(mgrAOk.allowed, true);

        for (const badOrg of [undefined, "", "all", orgBId, suspendedOrgId]) {
          const denied = await authorizeAdminAnalyticsAccess({
            userId: managerAId,
            platformRole: "ADMIN",
            requestedOrganizationId: badOrg,
          });
          assert.equal(denied.allowed, false, `Manager A must be denied for "${String(badOrg)}"`);
          if (!denied.allowed) assert.equal(denied.status, 403);
        }

        // VIEWER in Org A and USER with OWNER in Org A are both denied 403
        const viewerDenied = await authorizeAdminAnalyticsAccess({
          userId: viewerAId,
          platformRole: "ADMIN",
          requestedOrganizationId: orgAId,
        });
        assert.equal(viewerDenied.allowed, false);

        const userDenied = await authorizeAdminAnalyticsAccess({
          userId: plainUserId,
          platformRole: "USER",
          requestedOrganizationId: orgAId,
        });
        assert.equal(userDenied.allowed, false);

        // Organization selector list bounds
        const mgrOrgs = await listAuthorizedAnalyticsOrganizations({
          userId: managerAId,
          platformRole: "ADMIN",
        });
        assert.deepEqual(
          mgrOrgs.items.map((o) => o.id),
          [orgAId],
        );
        assert.equal(mgrOrgs.total, 1);
        assert.equal(mgrOrgs.truncated, false);

        const viewerOrgs = await listAuthorizedAnalyticsOrganizations({
          userId: viewerAId,
          platformRole: "ADMIN",
        });
        assert.deepEqual(viewerOrgs.items, []);
        assert.equal(viewerOrgs.total, 0);

        const saOrgs = await listAuthorizedAnalyticsOrganizations({
          userId: superAdminId,
          platformRole: "SUPER_ADMIN",
        });
        assert.ok(saOrgs.items.some((o) => o.id === orgAId));
        assert.ok(saOrgs.items.some((o) => o.id === orgBId));
      } finally {
        await cleanupFixtureData(client, {
          orgIds: [orgAId, orgBId, suspendedOrgId],
          userIds: [superAdminId, managerAId, viewerAId, plainUserId],
          courseIds: [],
        });
      }
    });
  },
);

test(
  "Phase 13 accuracy & tenant isolation: funnel, cohort completion (quiz/progress != completion), usage, empty org, boundaries, and TZ rollover",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const staffAId = await seedUser(client, "ADMIN", "StaffA");
      const staffAIdleId = await seedUser(client, "ADMIN", "IdleA");
      const revokedStaffAId = await seedUser(client, "ADMIN", "RevA");
      const learnerA1Id = await seedUser(client, "USER", "LearnerA1");
      const learnerA2Id = await seedUser(client, "USER", "LearnerA2");
      const learnerA3Id = await seedUser(client, "USER", "LearnerA3");
      const learnerB1Id = await seedUser(client, "USER", "LearnerB1");

      const orgAId = crypto.randomUUID();
      const orgBId = crypto.randomUUID();
      const emptyOrgId = crypto.randomUUID();
      const courseId = crypto.randomUUID();

      await client.query(
        `insert into organization (id, name, slug, status, created_at, updated_at) values
          ($1, 'Accuracy Org A', $4, 'ACTIVE', now(), now()),
          ($2, 'Accuracy Org B', $5, 'ACTIVE', now(), now()),
          ($3, 'Accuracy Empty C', $6, 'ACTIVE', now(), now())`,
        [
          orgAId,
          orgBId,
          emptyOrgId,
          `p13-acc-a-${orgAId.slice(0, 8)}`,
          `p13-acc-b-${orgBId.slice(0, 8)}`,
          `p13-acc-c-${emptyOrgId.slice(0, 8)}`,
        ],
      );

      await client.query(
        `insert into organization_membership (id, organization_id, user_id, role, status, created_at, updated_at) values
          ($1, $2, $3, 'MANAGER', 'ACTIVE', now(), now()),
          ($4, $2, $5, 'STAFF', 'ACTIVE', now(), now()),
          ($6, $2, $7, 'STAFF', 'REVOKED', now(), now())`,
        [
          crypto.randomUUID(),
          orgAId,
          staffAId,
          crypto.randomUUID(),
          staffAIdleId,
          crypto.randomUUID(),
          revokedStaffAId,
        ],
      );

      await client.query(
        `insert into courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, objectives, published, price_millimes, created_at, updated_at)
         values ($1, $2, 'Formation P13', 'دورة 13', 'R', 'م', 'Desc', 'وصف', 'inclusion', 'beginner', 'online', 'Formateur', 60, '{"fr":["A"],"ar":["أ"]}'::jsonb, true, 0, now(), now())`,
        [courseId, `p13-course-${courseId.slice(0, 8)}`],
      );

      // Historical test window: 2025-05-01 .. 2025-05-10 in Africa/Tunis (UTC+1)
      // Midnight Tunis 2025-05-01 = 2025-04-30T23:00:00Z
      // Midnight Tunis 2025-05-11 (exclusive end) = 2025-05-10T23:00:00Z
      // Put a rollover event at 2025-05-01T23:30:00Z (= 2025-05-02 00:30 Africa/Tunis, 2025-05-01 23:30 UTC)
      // Put an out-of-window exact boundary event at 2025-05-10T23:00:00.000Z (= exact exclusive endUtc in Tunis -> excluded!)
      const tInside1 = "2025-05-01T23:30:00.000Z"; // May 2 in Tunis, May 1 in UTC
      const tInside2 = "2025-05-05T10:00:00.000Z"; // May 5 in both
      const tBoundaryEnd = "2025-05-10T23:00:00.000Z"; // Excluded in Tunis [May 1..May 10], INCLUDED in UTC [May 1..May 10] (< May 11 00:00Z)

      // Pipeline & stages for Org A
      const pipeA = crypto.randomUUID();
      const stageA1 = crypto.randomUUID();
      const stageA2 = crypto.randomUUID();
      await client.query(
        `insert into crm_pipeline (id, organization_id, name, created_at, updated_at) values ($1, $2, 'Intake A', $3, $3)`,
        [pipeA, orgAId, tInside1],
      );
      await client.query(
        `insert into crm_pipeline_stage (id, pipeline_id, organization_id, name, position, created_at, updated_at) values
          ($1, $3, $4, 'Lead', 1, $5, $5),
          ($2, $3, $4, 'Admitted', 2, $5, $5)`,
        [stageA1, stageA2, pipeA, orgAId, tInside1],
      );

      // Contacts in Org A:
      // cA1: ACTIVE, created tInside1, linked to learnerA1Id, reaches all steps (incl. Org A enrollment)
      // cA2: ACTIVE, created tInside2, linked to learnerA2Id (whose ONLY cohort enrollment is in ORG B — must NOT count as Org A enrollment!)
      // cA3: ARCHIVED, created tInside2 (must be excluded from activeContactsCreated, shown in archivedContactsCreatedExcluded)
      // cA4: ACTIVE, created at tBoundaryEnd (excluded in Tunis May 1..10, included in UTC May 1..10)
      const cA1 = crypto.randomUUID();
      const cA2 = crypto.randomUUID();
      const cA3 = crypto.randomUUID();
      const cA4Boundary = crypto.randomUUID();
      const cB1 = crypto.randomUUID();

      await client.query(
        `insert into crm_contact (id, organization_id, linked_user_id, first_name, last_name, status, current_stage_id, created_by_user_id, created_at, updated_at) values
          ($1, $6, $7, 'A1', 'One', 'ACTIVE', $10, $11, $12, $12),
          ($2, $6, $8, 'A2', 'Two', 'ACTIVE', $9, $11, $13, $13),
          ($3, $6, null, 'A3', 'Arch', 'ARCHIVED', null, $11, $13, $13),
          ($4, $6, null, 'A4', 'Bound', 'ACTIVE', $9, $11, $14, $14),
          ($5, $15, $16, 'B1', 'Foreign', 'ACTIVE', null, $11, $13, $13)`,
        [
          cA1,
          cA2,
          cA3,
          cA4Boundary,
          cB1,
          orgAId,
          learnerA1Id,
          learnerA2Id,
          stageA1,
          stageA2,
          staffAId,
          tInside1,
          tInside2,
          tBoundaryEnd,
          orgBId,
          learnerB1Id,
        ],
      );

      // Appointments: cA1 has 1 COMPLETED; cA2 has 1 CANCELLED (excluded from booked & completion denominator); cB1 has 1 COMPLETED
      const apptA1 = crypto.randomUUID();
      const apptA2Cancelled = crypto.randomUUID();
      const apptB1 = crypto.randomUUID();
      await client.query(
        `insert into appointment (id, organization_id, contact_id, assigned_to_user_id, created_by_user_id, type, start_at, end_at, status, completed_at, cancelled_at, created_at, updated_at) values
          ($1, $4, $5, $8, $8, 'ASSESSMENT', $9::timestamptz, $9::timestamptz + interval '1 hour', 'COMPLETED', $9::timestamptz, null, $9::timestamptz, $9::timestamptz),
          ($2, $4, $6, $8, $8, 'INFO_MEETING', $10::timestamptz, $10::timestamptz + interval '1 hour', 'CANCELLED', null, $10::timestamptz, $10::timestamptz, $10::timestamptz),
          ($3, $11, $7, $8, $8, 'ASSESSMENT', $10::timestamptz, $10::timestamptz + interval '1 hour', 'COMPLETED', $10::timestamptz, null, $10::timestamptz, $10::timestamptz)`,
        [apptA1, apptA2Cancelled, apptB1, orgAId, cA1, cA2, cB1, staffAId, tInside1, tInside2, orgBId],
      );
      await client.query(
        `insert into appointment_event (id, appointment_id, actor_user_id, event_type, created_at) values
          ($1, $2, $3, 'COMPLETED', $4)`,
        [crypto.randomUUID(), apptA1, staffAId, tInside2],
      );

      // Assessments: cA1 COMPLETED, cA2 DRAFT; cB1 COMPLETED
      const asmtA1 = crypto.randomUUID();
      const asmtA2 = crypto.randomUUID();
      const asmtB1 = crypto.randomUUID();
      await client.query(
        `insert into assessment (id, organization_id, contact_id, assessor_user_id, status, completed_at, created_at, updated_at) values
          ($1, $4, $5, $8, 'COMPLETED', $9, $9, $9),
          ($2, $4, $6, $8, 'DRAFT', null, $10, $10),
          ($3, $11, $7, $8, 'COMPLETED', $10, $10, $10)`,
        [asmtA1, asmtA2, asmtB1, orgAId, cA1, cA2, cB1, staffAId, tInside1, tInside2, orgBId],
      );

      // Admissions: cA1 ACCEPTED, cA2 REJECTED, cB1 ACCEPTED
      const admA1 = crypto.randomUUID();
      const admA2 = crypto.randomUUID();
      const admB1 = crypto.randomUUID();
      await client.query(
        `insert into admission (id, organization_id, contact_id, decision, decided_by_user_id, decided_at, created_at, updated_at) values
          ($1, $4, $5, 'ACCEPTED', $8, $9, $9, $9),
          ($2, $4, $6, 'REJECTED', $8, $10, $10, $10),
          ($3, $11, $7, 'ACCEPTED', $8, $10, $10, $10)`,
        [admA1, admA2, admB1, orgAId, cA1, cA2, cB1, staffAId, tInside1, tInside2, orgBId],
      );

      // Account invitations: cA1 CONSUMED, cA2 REVOKED, cB1 CONSUMED
      await client.query(
        `insert into account_invitation (id, organization_id, contact_id, admission_id, intended_persona, status, destination_phone, token_hash, token_expires_at, consumed_at, revoked_at, created_by_user_id, created_at, updated_at) values
          ($1, $4, $5, $6, 'STUDENT', 'CONSUMED', '+21620000001', $11, now() + interval '7 days', $12, null, $10, $12, $12),
          ($2, $4, $7, $8, 'STUDENT', 'REVOKED', '+21620000002', $13, now() + interval '7 days', null, $14, $10, $14, $14),
          ($3, $15, $9, $16, 'STUDENT', 'CONSUMED', '+21620000003', $17, now() + interval '7 days', $14, null, $10, $14, $14)`,
        [
          crypto.randomUUID(),
          crypto.randomUUID(),
          crypto.randomUUID(),
          orgAId,
          cA1,
          admA1,
          cA2,
          admA2,
          cB1,
          staffAId,
          crypto.randomUUID(),
          tInside1,
          crypto.randomUUID(),
          tInside2,
          orgBId,
          admB1,
          crypto.randomUUID(),
        ],
      );

      // CRM Contact Activity in Org A & Org B (actor = staffAId for Org A; revokedStaffAId logs in Org B)
      await client.query(
        `insert into crm_contact_activity (id, contact_id, actor_user_id, type, created_at) values
          ($1, $5, $6, 'STAGE_CHANGED', $8),
          ($2, $5, $6, 'NOTE_ADDED', $9),
          ($3, $5, $6, 'COURSE_ENROLLED', $9),
          ($4, $7, $10, 'STAGE_CHANGED', $9)`,
        [
          crypto.randomUUID(),
          crypto.randomUUID(),
          crypto.randomUUID(),
          crypto.randomUUID(),
          cA1,
          staffAId,
          cB1,
          tInside1,
          tInside2,
          revokedStaffAId,
        ],
      );

      // Cohorts & Enrollments:
      // Org A has:
      // - cohortA1 (ACTIVE, capacity 10):
      //     * enrA1 (learnerA1Id): status='completed', progress_percent=100, completed_at=tInside2, certificate issued!
      //     * enrA2 (learnerA3Id): status='active', progress_percent=95, completed_at=null (+ module quiz attempt passed + lesson progress completed -> MUST NOT count as completed!)
      //     * enrA3 (staffAId as user): status='cancelled', progress_percent=20 (MUST be excluded from denominator, tracked in cancelledEnrollmentsExcluded)
      // - cohortAEmpty (ACTIVE, capacity 5, 0 members -> completionRatePercent = null)
      // - cohortAArchived (ARCHIVED -> excluded from non-archived rollup, tracked in cohortsArchivedExcluded)
      // Org B has:
      // - cohortB1 (ACTIVE): enrB2 (learnerA2Id!) completed + certificate — proves cA2 does NOT count as Org A enrollment and cohortB1 never leaks into Org A!
      const cohortA1 = crypto.randomUUID();
      const cohortAEmpty = crypto.randomUUID();
      const cohortAArchived = crypto.randomUUID();
      const cohortB1 = crypto.randomUUID();
      await client.query(
        `insert into cohort (id, course_id, organization_id, name, status, capacity, created_by_user_id, created_at, updated_at) values
          ($1, $5, $6, 'Cohort A1', 'ACTIVE', 10, $8, $9, $9),
          ($2, $5, $6, 'Cohort A Empty', 'DRAFT', 5, $8, $9, $9),
          ($3, $5, $6, 'Cohort A Archived', 'ARCHIVED', 10, $8, $9, $9),
          ($4, $5, $7, 'Cohort B1', 'ACTIVE', 10, $8, $9, $9)`,
        [cohortA1, cohortAEmpty, cohortAArchived, cohortB1, courseId, orgAId, orgBId, staffAId, tInside1],
      );

      const enrA1 = crypto.randomUUID();
      const enrA2 = crypto.randomUUID();
      const enrA3Cancelled = crypto.randomUUID();
      const enrB2 = crypto.randomUUID();
      await client.query(
        `insert into enrollments (id, user_id, course_id, status, progress_percent, source, enrolled_at, completed_at) values
          ($1, $5, $9, 'completed', 100, 'ORGANIZATION', $10, $11),
          ($2, $6, $9, 'active', 95, 'ORGANIZATION', $10, null),
          ($3, $7, $9, 'cancelled', 20, 'ORGANIZATION', $10, null),
          ($4, $8, $9, 'completed', 100, 'ORGANIZATION', $10, $11)`,
        [enrA1, enrA2, enrA3Cancelled, enrB2, learnerA1Id, learnerA3Id, staffAId, learnerA2Id, courseId, tInside1, tInside2],
      );
      await client.query(
        `insert into cohort_membership (id, cohort_id, enrollment_id, created_at) values
          ($1, $2, $3, $4),
          ($5, $2, $6, $4),
          ($7, $2, $8, $4),
          ($9, $10, $11, $4)`,
        [
          crypto.randomUUID(),
          cohortA1,
          enrA1,
          tInside1,
          crypto.randomUUID(),
          enrA2,
          crypto.randomUUID(),
          enrA3Cancelled,
          crypto.randomUUID(),
          cohortB1,
          enrB2,
        ],
      );

      // Add completed lesson + passed module quiz attempt for enrA2 (status still 'active' @ 95%!)
      const modId = crypto.randomUUID();
      const lessonId = crypto.randomUUID();
      const qId = crypto.randomUUID();
      await client.query(
        `insert into course_modules (id, course_id, position, title_fr, title_ar, created_at) values ($1, $2, 1, 'Mod', 'وحدة', now())`,
        [modId, courseId],
      );
      await client.query(
        `insert into lessons (id, course_id, module_id, position, title_fr, title_ar, created_at) values ($1, $2, $3, 1, 'L1', 'درس', now())`,
        [lessonId, courseId, modId],
      );
      await client.query(
        `insert into lesson_progress (id, enrollment_id, lesson_id, completed, updated_at) values ($1, $2, $3, true, $4)`,
        [crypto.randomUUID(), enrA2, lessonId, tInside2],
      );
      await client.query(
        `insert into learning_assessment (id, course_id, module_id, title_fr, title_ar, published, created_at, updated_at) values ($1, $2, $3, 'Quiz', 'اختبار', true, now(), now())`,
        [qId, courseId, modId],
      );
      await client.query(
        `insert into learning_attempt (id, assessment_id, enrollment_id, user_id, attempt_number, status, started_at, expires_at, submitted_at, raw_points, max_points, percentage, passed)
         values ($1, $2, $3, $4, 1, 'GRADED', $5, $5::timestamptz + interval '1 hour', $5, 10, 10, 100, true)`,
        [crypto.randomUUID(), qId, enrA2, learnerA3Id, tInside2],
      );

      // Certificates: learnerA1 (Org A cohort) and learnerA2 (Org B cohort)
      await client.query(
        `insert into certificates (id, user_id, course_id, code, issued_at) values
          ($1, $3, $5, $6, $8),
          ($2, $4, $5, $7, $8)`,
        [
          crypto.randomUUID(),
          crypto.randomUUID(),
          learnerA1Id,
          learnerA2Id,
          courseId,
          `P13-CERT-A-${orgAId.slice(0, 6)}`,
          `P13-CERT-B-${orgBId.slice(0, 6)}`,
          tInside2,
        ],
      );

      // WhatsApp messages: Org A (1 DELIVERED, 1 FAILED), Org B (1 READ)
      await client.query(
        `insert into whatsapp_message (id, organization_id, contact_id, direction, message_type, status, created_at, updated_at) values
          ($1, $4, $5, 'OUTBOUND', 'TEMPLATE', 'DELIVERED', $7, $7),
          ($2, $4, $5, 'OUTBOUND', 'TEMPLATE', 'FAILED', $8, $8),
          ($3, $6, $9, 'OUTBOUND', 'TEMPLATE', 'READ', $8, $8)`,
        [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), orgAId, cA1, orgBId, tInside1, tInside2, cB1],
      );

      try {
        const tunisWindow = resolveAnalyticsWindow({
          period: "custom",
          from: "2025-05-01",
          to: "2025-05-10",
          timezone: "Africa/Tunis",
        });

        const orgAResult = await getCrossDomainAnalyticsOverview(
          { scope: "organization", organizationId: orgAId },
          tunisWindow,
        );

        // Funnel assertions for Org A in Tunis [2025-05-01..2025-05-10]:
        // cA1 (May 2 Tunis) & cA2 (May 5 Tunis) active; cA3 archived excluded; cA4Boundary excluded!
        assert.equal(orgAResult.funnel.intakeCohort.activeContactsCreated, 2);
        assert.equal(orgAResult.funnel.intakeCohort.archivedContactsCreatedExcluded, 1);
        assert.equal(orgAResult.funnel.intakeCohort.withBookedAppointment, 1, "Cancelled appointment must not count");
        assert.equal(orgAResult.funnel.intakeCohort.withCompletedAppointment, 1);
        assert.equal(orgAResult.funnel.intakeCohort.withCompletedAssessment, 1);
        assert.equal(orgAResult.funnel.intakeCohort.withAcceptedAdmission, 1);
        assert.equal(orgAResult.funnel.intakeCohort.withConsumedInvitation, 1);
        assert.equal(
          orgAResult.funnel.intakeCohort.withOrgEnrollment,
          1,
          "cA2 enrollment in Org B cohort must NEVER count toward Org A funnel conversion",
        );

        assert.equal(orgAResult.funnel.lifecycleInWindow.appointments.completed, 1);
        assert.equal(orgAResult.funnel.lifecycleInWindow.appointments.cancelled, 1);
        assert.equal(orgAResult.funnel.lifecycleInWindow.appointments.completionRatePercent, 100);
        assert.equal(orgAResult.funnel.lifecycleInWindow.admissions.accepted, 1);
        assert.equal(orgAResult.funnel.lifecycleInWindow.admissions.rejected, 1);
        assert.equal(orgAResult.funnel.lifecycleInWindow.admissions.acceptanceRatePercent, 50);
        assert.equal(orgAResult.funnel.lifecycleInWindow.stageTransitionsInWindow.eventCount, 1);

        // Cohort completion assertions for Org A:
        // cohortA1 + cohortAEmpty = 2 non-archived; cohortAArchived = 1 excluded.
        // Active roster = enrA1 (completed) + enrA2 (95% active + passed quiz -> NOT completed!) = 2; enrA3 cancelled = 1 excluded.
        assert.equal(orgAResult.cohorts.summary.cohortsTotalNonArchived, 2);
        assert.equal(orgAResult.cohorts.summary.cohortsArchivedExcluded, 1);
        assert.equal(orgAResult.cohorts.summary.activeRosterEnrollments, 2);
        assert.equal(orgAResult.cohorts.summary.cancelledEnrollmentsExcluded, 1);
        assert.equal(orgAResult.cohorts.summary.completedEnrollments, 1, "95% progress + module quiz pass != completion");
        assert.equal(orgAResult.cohorts.summary.overallCompletionRatePercent, 50);
        assert.equal(orgAResult.cohorts.summary.avgProgressPercent, 97.5);
        assert.equal(orgAResult.cohorts.summary.certificatesIssued, 1);
        const emptyRow = orgAResult.cohorts.cohorts.find((c) => c.cohortId === cohortAEmpty);
        assert.equal(emptyRow?.completionRatePercent, null, "Empty cohort rate must be null, never 0%");

        // Usage & daily trend assertions for Org A
        assert.equal(orgAResult.usage.memberships.activeMembers, 2);
        assert.equal(orgAResult.usage.memberships.revokedMembersExcluded, 1);
        assert.equal(orgAResult.usage.memberships.activeContributorsInWindow, 1);
        assert.equal(orgAResult.usage.memberships.staffAdoptionRatePercent, 50);
        assert.equal(orgAResult.usage.activityInWindow.crmActivitiesTotal, 3);
        assert.equal(orgAResult.usage.activityInWindow.whatsappOutboundDelivered, 1);
        assert.equal(orgAResult.usage.activityInWindow.whatsappOutboundFailed, 1);
        assert.equal(orgAResult.usage.activityInWindow.whatsappOutboundSuccessRatePercent, 50);

        // Check timezone rollover day placement: tInside1 (2025-05-01T23:30Z) is 2025-05-02 in Africa/Tunis
        const tunisDayMay1 = orgAResult.usage.dailyTrend.find((d) => d.date === "2025-05-01");
        const tunisDayMay2 = orgAResult.usage.dailyTrend.find((d) => d.date === "2025-05-02");
        assert.equal(tunisDayMay1?.contactsCreated, 0);
        assert.equal(tunisDayMay2?.contactsCreated, 1, "23:30Z belongs to next local day in Africa/Tunis (+01)");

        // Same dates in UTC: tInside1 is 2025-05-01, and tBoundaryEnd (2025-05-10T23:00Z) IS included in UTC!
        const utcWindow = resolveAnalyticsWindow({
          period: "custom",
          from: "2025-05-01",
          to: "2025-05-10",
          timezone: "UTC",
        });
        const orgAUtc = await getCrossDomainFunnelAnalytics(
          { scope: "organization", organizationId: orgAId },
          utcWindow,
        );
        const orgAUsageUtc = await getCrossDomainUsageAnalytics(
          { scope: "organization", organizationId: orgAId },
          utcWindow,
        );
        assert.equal(orgAUtc.intakeCohort.activeContactsCreated, 3, "tBoundaryEnd (23:00Z) is inside May 1..10 UTC");
        assert.equal(orgAUsageUtc.dailyTrend.find((d) => d.date === "2025-05-01")?.contactsCreated, 1);

        // Empty org check
        const emptyResult = await getCrossDomainAnalyticsOverview(
          { scope: "organization", organizationId: emptyOrgId },
          tunisWindow,
        );
        assert.equal(emptyResult.funnel.intakeCohort.activeContactsCreated, 0);
        assert.equal(emptyResult.cohorts.summary.overallCompletionRatePercent, null);
        assert.equal(emptyResult.usage.memberships.staffAdoptionRatePercent, null);

        // Global SUPER_ADMIN union check in the deterministic 2025-05 window
        const globalResult = await getCrossDomainAnalyticsOverview(
          { scope: "global", organizationId: null },
          tunisWindow,
        );
        assert.equal(globalResult.funnel.intakeCohort.activeContactsCreated, 3, "Global = Org A (2) + Org B (1)");
        assert.equal(globalResult.cohorts.summary.completedEnrollments, 2, "Global = Org A (1) + Org B (1)");

        // Verify read-only execution leaves entity row counts completely unchanged
        const countsBefore = await client.query<{ contacts: number; appts: number; cohorts: number }>(`
          select
            (select count(*)::int from crm_contact where organization_id = any($1)) as contacts,
            (select count(*)::int from appointment where organization_id = any($1)) as appts,
            (select count(*)::int from cohort where organization_id = any($1)) as cohorts
        `, [[orgAId, orgBId, emptyOrgId]]);
        await getCrossDomainCohortAnalytics({ scope: "organization", organizationId: orgAId }, tunisWindow);
        const countsAfter = await client.query<{ contacts: number; appts: number; cohorts: number }>(`
          select
            (select count(*)::int from crm_contact where organization_id = any($1)) as contacts,
            (select count(*)::int from appointment where organization_id = any($1)) as appts,
            (select count(*)::int from cohort where organization_id = any($1)) as cohorts
        `, [[orgAId, orgBId, emptyOrgId]]);
        assert.deepEqual(countsAfter.rows[0], countsBefore.rows[0]);

        // Measure EXPLAIN (ANALYZE, BUFFERS) on representative Phase 13 aggregate SQL plans
        const startIso = tunisWindow.startIso;
        const endIso = tunisWindow.endIso;
        const planFunnel = await client.query<{ "QUERY PLAN": string }>(
          `EXPLAIN (ANALYZE, BUFFERS)
           WITH created_contacts AS (
             SELECT id, organization_id, linked_user_id, status
             FROM crm_contact
             WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz AND organization_id = $3
           ), active_contacts AS (
             SELECT id, organization_id, linked_user_id FROM created_contacts WHERE status = 'ACTIVE'
           )
           SELECT count(*)::int FROM active_contacts`,
          [startIso, endIso, orgAId],
        );
        const planCohort = await client.query<{ "QUERY PLAN": string }>(
          `EXPLAIN (ANALYZE, BUFFERS)
           SELECT ch.id, count(e.id)::int
           FROM cohort ch
           LEFT JOIN cohort_membership cm ON cm.cohort_id = ch.id
           LEFT JOIN enrollments e ON e.id = cm.enrollment_id
           WHERE ch.organization_id = $1 AND ch.status <> 'ARCHIVED' AND ch.created_at < $2::timestamptz
           GROUP BY ch.id
           LIMIT 50`,
          [orgAId, endIso],
        );
        const planUsageDaily = await client.query<{ "QUERY PLAN": string }>(
          `EXPLAIN (ANALYZE, BUFFERS)
           SELECT (act.created_at AT TIME ZONE 'Africa/Tunis')::date AS d, count(*)::int
           FROM crm_contact_activity act
           INNER JOIN crm_contact c ON c.id = act.contact_id
           WHERE act.created_at >= $1::timestamptz AND act.created_at < $2::timestamptz AND c.organization_id = $3
           GROUP BY 1`,
          [startIso, endIso, orgAId],
        );
        console.info("EXPLAIN_FUNNEL:\n" + planFunnel.rows.map((r) => r["QUERY PLAN"]).join("\n"));
        console.info("EXPLAIN_COHORT:\n" + planCohort.rows.map((r) => r["QUERY PLAN"]).join("\n"));
        console.info("EXPLAIN_USAGE_DAILY:\n" + planUsageDaily.rows.map((r) => r["QUERY PLAN"]).join("\n"));
        assert.ok(planFunnel.rows.some((r) => r["QUERY PLAN"].includes("Execution Time:")));
        assert.ok(planCohort.rows.some((r) => r["QUERY PLAN"].includes("Execution Time:")));
        assert.ok(planUsageDaily.rows.some((r) => r["QUERY PLAN"].includes("Execution Time:")));
      } finally {
        await cleanupFixtureData(client, {
          orgIds: [orgAId, orgBId, emptyOrgId],
          userIds: [staffAId, staffAIdleId, revokedStaffAId, learnerA1Id, learnerA2Id, learnerA3Id, learnerB1Id],
          courseIds: [courseId],
        });
      }
    });
  },
);

test(
  "Phase 13 completeness & scale: 50 vs 51 pipeline stages, cross-org isolation, full-scope invariants, and >200 organization selector search/pagination",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const superAdminId = await seedUser(client, "SUPER_ADMIN", "ScaleSA");
      const mgrXId = await seedUser(client, "ADMIN", "ScaleMgrX");

      const orgXId = crypto.randomUUID();
      const orgYId = crypto.randomUUID();
      const bulkOrgIds: string[] = [];
      for (let i = 1; i <= 201; i++) {
        bulkOrgIds.push(crypto.randomUUID());
      }

      const pipeXId = crypto.randomUUID();
      const pipeYId = crypto.randomUUID();

      await client.query(
        `insert into organization (id, name, slug, status, created_at, updated_at) values
          ($1, 'Scale Stage Org X', $3, 'ACTIVE', now(), now()),
          ($2, 'Scale Stage Org Y', $4, 'ACTIVE', now(), now())`,
        [orgXId, orgYId, `p13-scale-x-${orgXId.slice(0, 8)}`, `p13-scale-y-${orgYId.slice(0, 8)}`],
      );

      // Bulk-insert 201 additional organizations to verify 200-entry selector sentinel and pagination
      const bulkValues: unknown[] = [];
      const bulkPlaceholders: string[] = [];
      for (let i = 0; i < bulkOrgIds.length; i++) {
        const num = String(i + 1).padStart(3, "0");
        const base = i * 3;
        bulkPlaceholders.push(`($${base + 1}, $${base + 2}, $${base + 3}, 'ACTIVE', now(), now())`);
        bulkValues.push(
          bulkOrgIds[i],
          `Scale Bulk Org ${num} ${orgXId.slice(0, 6)}`,
          `p13-bulk-${num}-${bulkOrgIds[i].slice(0, 8)}`,
        );
      }
      await client.query(
        `insert into organization (id, name, slug, status, created_at, updated_at) values ${bulkPlaceholders.join(",")}`,
        bulkValues,
      );

      // MgrX belongs ONLY to orgXId (not orgYId or any bulk org)
      await client.query(
        `insert into organization_membership (id, organization_id, user_id, role, status, created_at, updated_at)
         values ($1, $2, $3, 'MANAGER', 'ACTIVE', now(), now())`,
        [crypto.randomUUID(), orgXId, mgrXId],
      );

      await client.query(
        `insert into crm_pipeline (id, organization_id, name, created_at, updated_at) values
          ($1, $3, 'Pipeline X', now(), now()),
          ($2, $4, 'Pipeline Y', now(), now())`,
        [pipeXId, pipeYId, orgXId, orgYId],
      );

      // Seed exactly 50 stages in Org X and 3 stages in Org Y
      const stageXIds: string[] = [];
      const stageVals: unknown[] = [];
      const stagePhs: string[] = [];
      for (let i = 1; i <= 50; i++) {
        const sId = crypto.randomUUID();
        stageXIds.push(sId);
        const pos = String(i).padStart(2, "0");
        const base = (i - 1) * 4;
        stagePhs.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, ${i}, now(), now())`);
        stageVals.push(sId, pipeXId, orgXId, `Stage X-${pos}`);
      }
      await client.query(
        `insert into crm_pipeline_stage (id, pipeline_id, organization_id, name, position, created_at, updated_at)
         values ${stagePhs.join(",")}`,
        stageVals,
      );
      await client.query(
        `insert into crm_pipeline_stage (id, pipeline_id, organization_id, name, position, created_at, updated_at) values
          ($1, $4, $5, 'Stage Y-01', 1, now(), now()),
          ($2, $4, $5, 'Stage Y-02', 2, now(), now()),
          ($3, $4, $5, 'Stage Y-03', 3, now(), now())`,
        [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), pipeYId, orgYId],
      );

      // Seed active contacts inside window (1 on stage #1, 1 on stage #50, 1 without stage, plus 1 in Org Y)
      const tWin = "2025-08-05T10:00:00.000Z";
      await client.query(
        `insert into crm_contact (id, organization_id, first_name, last_name, status, current_stage_id, created_by_user_id, created_at, updated_at) values
          ($1, $5, 'C1', 'X', 'ACTIVE', $7, $9, $10, $10),
          ($2, $5, 'C50', 'X', 'ACTIVE', $8, $9, $10, $10),
          ($3, $5, 'CNoStage', 'X', 'ACTIVE', null, $9, $10, $10),
          ($4, $6, 'CY', 'Y', 'ACTIVE', null, $9, $10, $10)`,
        [
          crypto.randomUUID(),
          crypto.randomUUID(),
          crypto.randomUUID(),
          crypto.randomUUID(),
          orgXId,
          orgYId,
          stageXIds[0],
          stageXIds[49],
          mgrXId,
          tWin,
        ],
      );

      const win = resolveAnalyticsWindow({
        period: "custom",
        from: "2025-08-01",
        to: "2025-08-10",
        timezone: "Africa/Tunis",
      });

      try {
        // 1. Exactly 50 stages in Org X -> NOT truncated
        const res50 = await getCrossDomainFunnelAnalytics(
          { scope: "organization", organizationId: orgXId },
          win,
          { stagePage: 1 },
        );
        assert.equal(res50.currentStageSnapshot.totalStages, 50);
        assert.equal(res50.currentStageSnapshot.stages.length, 50);
        assert.equal(res50.currentStageSnapshot.stagesTruncated, false);
        assert.equal(res50.currentStageSnapshot.hasMoreStages, false);
        assert.equal(
          res50.currentStageSnapshot.stages.every((s) => s.organizationId === orgXId),
          true,
          "Org X stage snapshot must never include Org Y stages",
        );

        // 2. Add 51st stage + contact in Org X -> 51-row sentinel triggers truncation flag & page 2 reaches row #51
        const stage51Id = crypto.randomUUID();
        await client.query(
          `insert into crm_pipeline_stage (id, pipeline_id, organization_id, name, position, created_at, updated_at)
           values ($1, $2, $3, 'Stage X-51', 51, now(), now())`,
          [stage51Id, pipeXId, orgXId],
        );
        await client.query(
          `insert into crm_contact (id, organization_id, first_name, last_name, status, current_stage_id, created_by_user_id, created_at, updated_at)
           values ($1, $2, 'C51', 'X', 'ACTIVE', $3, $4, $5, $5)`,
          [crypto.randomUUID(), orgXId, stage51Id, mgrXId, tWin],
        );

        const res51Page1 = await getCrossDomainAnalyticsOverview(
          { scope: "organization", organizationId: orgXId },
          win,
          { stagePage: 1 },
        );
        assert.equal(res51Page1.funnel.currentStageSnapshot.totalStages, 51);
        assert.equal(res51Page1.funnel.currentStageSnapshot.stages.length, 50);
        assert.equal(res51Page1.funnel.currentStageSnapshot.stagesTruncated, true);
        assert.equal(res51Page1.funnel.currentStageSnapshot.hasMoreStages, true);
        assert.equal(res51Page1.funnel.intakeCohort.activeContactsCreated, 4);
        assert.equal(res51Page1.funnel.currentStageSnapshot.activeContactsWithoutStage, 1);

        const res51Page2 = await getCrossDomainAnalyticsOverview(
          { scope: "organization", organizationId: orgXId },
          win,
          { stagePage: 2 },
        );
        assert.equal(res51Page2.funnel.currentStageSnapshot.totalStages, 51);
        assert.equal(res51Page2.funnel.currentStageSnapshot.stagePage, 2);
        assert.equal(res51Page2.funnel.currentStageSnapshot.stages.length, 1);
        assert.equal(res51Page2.funnel.currentStageSnapshot.stages[0]?.stageName, "Stage X-51");
        assert.equal(res51Page2.funnel.currentStageSnapshot.stages[0]?.activeContactCount, 1);
        assert.equal(res51Page2.funnel.currentStageSnapshot.stagesTruncated, true);
        assert.equal(res51Page2.funnel.currentStageSnapshot.hasMoreStages, false);
        // Full-scope totals remain identical regardless of stage table page
        assert.equal(
          res51Page2.funnel.intakeCohort.activeContactsCreated,
          res51Page1.funnel.intakeCohort.activeContactsCreated,
        );
        assert.equal(
          res51Page2.funnel.currentStageSnapshot.activeContactsWithoutStage,
          res51Page1.funnel.currentStageSnapshot.activeContactsWithoutStage,
        );

        // Global scope sees Org X (51) + Org Y (3) = 54 stages -> truncated on page 1, 4 rows on page 2
        const globalPage2 = await getCrossDomainFunnelAnalytics(
          { scope: "global", organizationId: null },
          win,
          { stagePage: 2 },
        );
        assert.ok(globalPage2.currentStageSnapshot.totalStages >= 54);
        assert.equal(globalPage2.currentStageSnapshot.stagesTruncated, true);
        assert.ok(globalPage2.currentStageSnapshot.stages.some((s) => s.organizationId === orgYId));

        // 3. Organization selector pagination & search across > 200 organizations
        const saBulkPage1 = await listAuthorizedAnalyticsOrganizations({
          userId: superAdminId,
          platformRole: "SUPER_ADMIN",
          search: "p13-bulk-",
          page: 1,
          pageSize: 200,
        });
        assert.equal(saBulkPage1.total, 201);
        assert.equal(saBulkPage1.items.length, 200);
        assert.equal(saBulkPage1.truncated, true);
        assert.equal(saBulkPage1.hasMore, true);

        const saBulkPage2 = await listAuthorizedAnalyticsOrganizations({
          userId: superAdminId,
          platformRole: "SUPER_ADMIN",
          search: "p13-bulk-",
          page: 2,
          pageSize: 200,
        });
        assert.equal(saBulkPage2.total, 201);
        assert.equal(saBulkPage2.items.length, 1);
        assert.equal(saBulkPage2.truncated, true);
        assert.equal(saBulkPage2.hasMore, false);
        assert.equal(saBulkPage2.items[0]?.id, bulkOrgIds[200]);

        // Search reaches 201st org directly on page 1
        const saSearch201 = await listAuthorizedAnalyticsOrganizations({
          userId: superAdminId,
          platformRole: "SUPER_ADMIN",
          search: `Scale Bulk Org 201 ${orgXId.slice(0, 6)}`,
          page: 1,
          pageSize: 200,
        });
        assert.equal(saSearch201.total, 1);
        assert.equal(saSearch201.items[0]?.id, bulkOrgIds[200]);
        assert.equal(saSearch201.truncated, false);

        // Non-SUPER_ADMIN manager still sees strictly their 1 authorized org
        const mgrOrgList = await listAuthorizedAnalyticsOrganizations({
          userId: mgrXId,
          platformRole: "ADMIN",
        });
        assert.equal(mgrOrgList.total, 1);
        assert.deepEqual(
          mgrOrgList.items.map((o) => o.id),
          [orgXId],
        );
        assert.equal(mgrOrgList.truncated, false);

        // Delete the 201st bulk organization -> exact 200-entry boundary is NOT truncated
        await client.query(`delete from organization where id = $1`, [bulkOrgIds[200]]);
        const saExact200 = await listAuthorizedAnalyticsOrganizations({
          userId: superAdminId,
          platformRole: "SUPER_ADMIN",
          search: "p13-bulk-",
          page: 1,
          pageSize: 200,
        });
        assert.equal(saExact200.total, 200);
        assert.equal(saExact200.items.length, 200);
        assert.equal(saExact200.truncated, false);
        assert.equal(saExact200.hasMore, false);
      } finally {
        await cleanupFixtureData(client, {
          orgIds: [orgXId, orgYId, ...bulkOrgIds],
          userIds: [superAdminId, mgrXId],
          courseIds: [],
        });
      }
    });
  },
);
