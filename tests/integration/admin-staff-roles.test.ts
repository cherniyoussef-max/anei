import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";
import { eq } from "drizzle-orm";

const url =
  process.env.TEST_DATABASE_URL ??
  (process.env.NODE_ENV !== "production" ? "postgresql://anei:anei@127.0.0.1:5432/anei" : undefined);

if (url) {
  process.env.TEST_DATABASE_URL = url;
  process.env.DATABASE_URL = url;
}

async function withDb<T>(
  fn: (
    client: Client,
    deps: {
      db: typeof import("@/server/db").db;
      schema: typeof import("@/server/db/schema");
      teamService: typeof import("@/server/services/admin-team");
      teamQueries: typeof import("@/modules/admin/queries/admin-team");
      staffRoleQueries: typeof import("@/server/queries/admin-staff-roles");
      analyticsAuth: typeof import("@/server/services/admin-analytics-auth");
      crmAuth: typeof import("@/server/services/crm-advanced-auth");
      permissions: typeof import("@/modules/admin/domain/permissions");
      navigation: typeof import("@/modules/admin/domain/navigation");
    },
  ) => Promise<T>,
): Promise<T> {
  if (!url) throw new Error("TEST_DATABASE_URL is required");
  const [
    { db },
    schema,
    teamService,
    teamQueries,
    staffRoleQueries,
    analyticsAuth,
    crmAuth,
    permissions,
    navigation,
  ] = await Promise.all([
    import("@/server/db"),
    import("@/server/db/schema"),
    import("@/server/services/admin-team"),
    import("@/modules/admin/queries/admin-team"),
    import("@/server/queries/admin-staff-roles"),
    import("@/server/services/admin-analytics-auth"),
    import("@/server/services/crm-advanced-auth"),
    import("@/modules/admin/domain/permissions"),
    import("@/modules/admin/domain/navigation"),
  ]);

  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client, {
      db,
      schema,
      teamService,
      teamQueries,
      staffRoleQueries,
      analyticsAuth,
      crmAuth,
      permissions,
      navigation,
    });
  } finally {
    await client.end();
  }
}

async function seedUser(
  client: Client,
  opts: {
    role?: "USER" | "ADMIN" | "SUPER_ADMIN";
    isPreviewAccount?: boolean;
    name?: string;
    emailPrefix?: string;
  } = {},
) {
  const id = crypto.randomUUID();
  const role = opts.role ?? "USER";
  await client.query(
    `insert into "user" (id, name, email, email_verified, role, profile_type, is_preview_account, created_at, updated_at)
     values ($1, $2, $3, true, $4, 'learner', $5, now(), now())`,
    [
      id,
      opts.name ?? `Role Test ${role} ${id.slice(0, 6)}`,
      `${opts.emailPrefix ?? "p14"}-${id}@example.test`,
      role,
      opts.isPreviewAccount ?? false,
    ],
  );
  return id;
}

test(
  "0079 migration: schema constraint, backfill idempotency, and SUPER_ADMIN/USER exclusion",
  { skip: !url },
  async () => {
    await withDb(async (client, { staffRoleQueries }) => {
      const createdUserIds: string[] = [];
      try {
        const legacyAdminId = await seedUser(client, { role: "ADMIN", name: "Legacy Admin" });
        const superId = await seedUser(client, { role: "SUPER_ADMIN", name: "Super Admin" });
        const plainUserId = await seedUser(client, { role: "USER", name: "Plain User" });
        createdUserIds.push(legacyAdminId, superId, plainUserId);

        // Enforce check constraint on role column
        await assert.rejects(
          client.query(
            `insert into admin_staff_role (user_id, role) values ($1, 'INVALID_ROLE')`,
            [legacyAdminId],
          ),
          /admin_staff_role_role_check/,
        );

        // Extract and run backfill statement from 0079_admin_staff_roles.sql twice
        const sqlText = await fs.readFile(
          path.join(process.cwd(), "drizzle/0079_admin_staff_roles.sql"),
          "utf8",
        );
        const backfillIdx = sqlText.indexOf("INSERT INTO \"admin_staff_role\"");
        assert.ok(backfillIdx >= 0, "Backfill INSERT must exist in 0079 migration");
        const backfillSql = sqlText.slice(backfillIdx);

        await client.query(backfillSql);
        await client.query(backfillSql);

        const adminRoles = await staffRoleQueries.getAdminStaffRolesForUser(legacyAdminId);
        assert.deepEqual([...adminRoles].sort(), ["CONTENT", "FINANCE", "SUPPORT", "VERIFICATION"]);

        const superRoles = await staffRoleQueries.getAdminStaffRolesForUser(superId);
        assert.deepEqual(superRoles, []);

        const userRoles = await staffRoleQueries.getAdminStaffRolesForUser(plainUserId);
        assert.deepEqual(userRoles, []);
      } finally {
        if (createdUserIds.length > 0) {
          await client.query(`delete from "user" where id = any($1)`, [createdUserIds]);
        }
      }
    });
  },
);

test(
  "Admin staff roles: permission boundaries across analytics, CRM org access, and nav sections",
  { skip: !url },
  async () => {
    await withDb(async (client, { analyticsAuth, crmAuth, permissions, navigation }) => {
      const createdUserIds: string[] = [];
      let orgId = "";

      try {
        const superId = await seedUser(client, { role: "SUPER_ADMIN" });
        const emptyAdminId = await seedUser(client, { role: "ADMIN" });
        const financeAdminId = await seedUser(client, { role: "ADMIN" });
        const supportAdminId = await seedUser(client, { role: "ADMIN" });
        const verificationAdminId = await seedUser(client, { role: "ADMIN" });
        const contentAdminId = await seedUser(client, { role: "ADMIN" });
        const plainUserId = await seedUser(client, { role: "USER" });

        createdUserIds.push(
          superId,
          emptyAdminId,
          financeAdminId,
          supportAdminId,
          verificationAdminId,
          contentAdminId,
          plainUserId,
        );

        await client.query(
          `insert into admin_staff_role (user_id, role) values
            ($1, 'FINANCE'),
            ($2, 'SUPPORT'),
            ($3, 'VERIFICATION'),
            ($4, 'CONTENT')`,
          [financeAdminId, supportAdminId, verificationAdminId, contentAdminId],
        );

        orgId = crypto.randomUUID();
        await client.query(
          `insert into organization (id, name, slug, status, created_at, updated_at)
           values ($1, 'Role Auth Org', $2, 'ACTIVE', now(), now())`,
          [orgId, `p14-org-${orgId.slice(0, 8)}`],
        );

        // Give every admin an ACTIVE MANAGER membership in orgId so only staff-role gates differentiate
        for (const uid of [emptyAdminId, financeAdminId, supportAdminId, verificationAdminId, contentAdminId]) {
          await client.query(
            `insert into organization_membership (id, organization_id, user_id, role, status, created_at, updated_at)
             values ($1, $2, $3, 'MANAGER', 'ACTIVE', now(), now())`,
            [crypto.randomUUID(), orgId, uid],
          );
        }

        // Analytics: requires overview.read + crm.read + learning.read -> empty ADMIN & FINANCE denied 403; SUPPORT allowed
        const emptyAnalytics = await analyticsAuth.authorizeAdminAnalyticsAccess({
          userId: emptyAdminId,
          platformRole: "ADMIN",
          requestedOrganizationId: orgId,
        });
        assert.equal(emptyAnalytics.allowed, false);
        assert.equal(emptyAnalytics.status, 403);

        const financeAnalytics = await analyticsAuth.authorizeAdminAnalyticsAccess({
          userId: financeAdminId,
          platformRole: "ADMIN",
          requestedOrganizationId: orgId,
        });
        assert.equal(financeAnalytics.allowed, false);
        assert.equal(financeAnalytics.status, 403);

        const supportAnalytics = await analyticsAuth.authorizeAdminAnalyticsAccess({
          userId: supportAdminId,
          platformRole: "ADMIN",
          requestedOrganizationId: orgId,
        });
        assert.equal(supportAnalytics.allowed, true);

        const superGlobalAnalytics = await analyticsAuth.authorizeAdminAnalyticsAccess({
          userId: superId,
          platformRole: "SUPER_ADMIN",
          requestedOrganizationId: "all",
        });
        assert.equal(superGlobalAnalytics.allowed, true);

        // CRM org access: requires crm.read / crm.manage -> SUPPORT allowed, FINANCE / CONTENT / VERIFICATION / empty ADMIN denied 403
        for (const deniedUid of [emptyAdminId, financeAdminId, verificationAdminId, contentAdminId, plainUserId]) {
          const deniedCrm = await crmAuth.authorizeAdminCrmOrgAccess({
            userId: deniedUid,
            platformRole: deniedUid === plainUserId ? "USER" : "ADMIN",
            organizationId: orgId,
            platformPermission: "crm.read",
          });
          assert.equal(deniedCrm.allowed, false, `Expected crm.read denial for ${deniedUid}`);
          assert.equal(deniedCrm.status, 403);
        }

        const supportCrm = await crmAuth.authorizeAdminCrmOrgAccess({
          userId: supportAdminId,
          platformRole: "ADMIN",
          organizationId: orgId,
          platformPermission: "crm.manage",
        });
        assert.equal(supportCrm.allowed, true);

        // Verify navigation paths resolved per role
        const financePaths = navigation.resolveAllowedAdminNavPaths("ADMIN", ["FINANCE"]);
        assert.deepEqual([...financePaths].sort(), ["", "/orders", "/payments"]);

        assert.equal(
          navigation.canAccessAdminNavPath("ADMIN", "/courses", ["FINANCE"]),
          false,
        );
        assert.equal(
          navigation.canAccessAdminNavPath("ADMIN", "/team", [
            "VERIFICATION",
            "FINANCE",
            "SUPPORT",
            "CONTENT",
          ]),
          false,
        );
        assert.equal(
          navigation.canAccessAdminNavPath("SUPER_ADMIN", "/team", []),
          true,
        );
        assert.equal(
          permissions.hasAdminPermission("ADMIN", "overview.read", []),
          false,
        );
      } finally {
        if (orgId) {
          await client.query(`delete from organization_membership where organization_id = $1`, [orgId]);
          await client.query(`delete from organization where id = $1`, [orgId]);
        }
        if (createdUserIds.length > 0) {
          await client.query(`delete from "user" where id = any($1)`, [createdUserIds]);
        }
      }
    });
  },
);

test(
  "Admin team service: invite, update roles, remove staff, self/last-super-admin guards, and audit logs",
  { skip: !url },
  async () => {
    await withDb(async (client, { db, schema, teamService, teamQueries }) => {
      const createdUserIds: string[] = [];
      try {
        const superId = await seedUser(client, { role: "SUPER_ADMIN", name: "Team Actor Super" });
        const candidateId = await seedUser(client, {
          role: "USER",
          name: "Candidate Finance",
          emailPrefix: "candidate-fin",
        });
        const previewUserId = await seedUser(client, {
          role: "USER",
          isPreviewAccount: true,
          name: "Preview Persona Account",
          emailPrefix: "preview-blocked",
        });
        createdUserIds.push(superId, candidateId, previewUserId);

        // Count only SUPER_ADMINs created by this test so unrelated rows never affect this check
        const superRows = await client.query<{ id: string }>(
          `select id from "user" where role = 'SUPER_ADMIN' and id = any($1)`,
          [createdUserIds],
        );
        const isOnlySuper = superRows.rowCount === 1;

        // Search filters out preview accounts & SUPER_ADMINs
        const candidates = await teamQueries.searchInvitableUsers(`candidate-fin-${candidateId}`, 50);
        assert.ok(candidates.some((c) => c.id === candidateId));
        const previewCandidates = await teamQueries.searchInvitableUsers(`preview-blocked-${previewUserId}`, 50);
        assert.ok(!previewCandidates.some((c) => c.id === previewUserId));
        const superCandidates = await teamQueries.searchInvitableUsers(`p14-${superId}`, 50);
        assert.ok(!superCandidates.some((c) => c.id === superId));

        // Preview account cannot be promoted
        const previewRes = await teamService.inviteAdminStaffMember({
          actorUserId: superId,
          userId: previewUserId,
          roles: ["FINANCE"],
        });
        assert.equal(previewRes.kind, "preview_account_forbidden");

        // Self-demotion prevented
        const selfInviteRes = await teamService.inviteAdminStaffMember({
          actorUserId: superId,
          userId: superId,
          roles: ["SUPPORT"],
        });
        assert.equal(selfInviteRes.kind, "cannot_demote_self");

        const selfRemoveRes = await teamService.removeAdminStaffMember({
          actorUserId: superId,
          targetUserId: superId,
        });
        assert.equal(selfRemoveRes.kind, "cannot_demote_self");

        // Another actor cannot remove last super admin if only 1 super admin exists
        if (isOnlySuper) {
          const fakeOtherActorId = await seedUser(client, { role: "USER", name: "Fake Actor" });
          createdUserIds.push(fakeOtherActorId);
          const lastSuperRes = await teamService.removeAdminStaffMember({
            actorUserId: fakeOtherActorId,
            targetUserId: superId,
          });
          assert.equal(lastSuperRes.kind, "last_super_admin");
        }

        // Empty roles rejected
        const emptyRolesRes = await teamService.inviteAdminStaffMember({
          actorUserId: superId,
          userId: candidateId,
          roles: [],
        });
        assert.equal(emptyRolesRes.kind, "invalid_roles");

        // Invite existing USER with FINANCE role
        const inviteRes = await teamService.inviteAdminStaffMember({
          actorUserId: superId,
          userId: candidateId,
          roles: ["FINANCE"],
        });
        assert.equal(inviteRes.kind, "ok");
        assert.equal(inviteRes.roleChanged, true);
        assert.deepEqual(inviteRes.member.staffRoles, ["FINANCE"]);

        const membersAfterInvite = await teamQueries.listAdminTeamMembers();
        const invited = membersAfterInvite.find((m) => m.id === candidateId);
        assert.ok(invited);
        assert.equal(invited.role, "ADMIN");
        assert.deepEqual(invited.staffRoles, ["FINANCE"]);

        // Update roles to FINANCE + SUPPORT
        const updateRes = await teamService.updateAdminStaffRoles({
          actorUserId: superId,
          targetUserId: candidateId,
          roles: ["SUPPORT", "FINANCE"],
        });
        assert.equal(updateRes.kind, "ok");
        assert.deepEqual(updateRes.member.staffRoles, ["FINANCE", "SUPPORT"]);

        // Super Admin immutable through updateAdminStaffRoles
        const otherSuperId = await seedUser(client, { role: "SUPER_ADMIN", name: "Second Super" });
        createdUserIds.push(otherSuperId);
        const superImmutableRes = await teamService.updateAdminStaffRoles({
          actorUserId: superId,
          targetUserId: otherSuperId,
          roles: ["FINANCE"],
        });
        assert.equal(superImmutableRes.kind, "super_admin_immutable");

        // Remove staff -> reverts to USER and removes all admin_staff_role rows
        const removeRes = await teamService.removeAdminStaffMember({
          actorUserId: superId,
          targetUserId: candidateId,
        });
        assert.equal(removeRes.kind, "ok");
        assert.equal(removeRes.roleChanged, true);
        assert.equal(removeRes.removedUserId, candidateId);

        const [afterUser] = await db
          .select({ role: schema.user.role })
          .from(schema.user)
          .where(eq(schema.user.id, candidateId));
        assert.equal(afterUser?.role, "USER");

        const remainingRoles = await db
          .select({ role: schema.adminStaffRole.role })
          .from(schema.adminStaffRole)
          .where(eq(schema.adminStaffRole.userId, candidateId));
        assert.equal(remainingRoles.length, 0);

        // Verify audit logs recorded before/after metadata for invite, update_roles, remove
        const logs = await db
          .select()
          .from(schema.auditLogs)
          .where(eq(schema.auditLogs.entityId, candidateId));

        const actions = new Set(logs.map((l) => l.action));
        assert.ok(actions.has("admin.team.invite"));
        assert.ok(actions.has("admin.team.roles.update"));
        assert.ok(actions.has("admin.team.remove"));

        for (const log of logs) {
          const meta = log.metadata as { before?: unknown; after?: unknown } | null;
          assert.ok(meta?.before, `Audit log ${log.action} must include before`);
          assert.ok(meta?.after, `Audit log ${log.action} must include after`);
        }
      } finally {
        if (createdUserIds.length > 0) {
          await client.query(`delete from audit_logs where actor_user_id = any($1) or entity_id = any($1)`, [
            createdUserIds,
          ]);
          await client.query(`delete from "user" where id = any($1)`, [createdUserIds]);
        }
      }
    });
  },
);
