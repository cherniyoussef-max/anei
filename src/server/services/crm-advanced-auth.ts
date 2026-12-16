import { and, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { organization, organizationMembership } from "@/server/db/schema";
import { hasAdminPermission, type AdminPermission, type AdminStaffRole } from "@/modules/admin/domain/permissions";
import { organizationRoleAtLeast, type OrganizationRole } from "@/modules/relationships/domain/permissions";
import { getAdminStaffRolesForUser } from "@/server/queries/admin-staff-roles";

export type AdminCrmOrgAccessResult =
  | {
      allowed: true;
      actorRole: OrganizationRole;
      organizationId: string;
      organizationName: string;
    }
  | {
      allowed: false;
      status: 403;
      reason: string;
    };

/**
 * Canonical server-side authorization rule for all Phase 12 Advanced CRM
 * endpoints and pages:
 * 1. Caller must hold the live platform permission (`crm.read` or `crm.manage`).
 * 2. Target organization must exist and have status === "ACTIVE".
 * 3. Caller must hold an ACTIVE `organization_membership` row in that exact
 *    organization with at least `minOrgRole` (defaulting to STAFF; VIEWER and
 *    non-members / REVOKED memberships are strictly denied without leakage).
 */
export async function authorizeAdminCrmOrgAccess(input: {
  userId: string;
  platformRole: string | null | undefined;
  adminStaffRoles?: readonly AdminStaffRole[];
  organizationId: string;
  platformPermission: Extract<AdminPermission, "crm.read" | "crm.manage">;
  minOrgRole?: OrganizationRole;
}): Promise<AdminCrmOrgAccessResult> {
  const staffRoles =
    input.platformRole === "ADMIN"
      ? (input.adminStaffRoles ?? (await getAdminStaffRolesForUser(input.userId)))
      : [];
  if (!input.userId || !hasAdminPermission(input.platformRole, input.platformPermission, staffRoles)) {
    return { allowed: false, status: 403, reason: "Platform admin permission required" };
  }

  const minRole = input.minOrgRole ?? "STAFF";
  const [row] = await db
    .select({
      role: organizationMembership.role,
      organizationName: organization.name,
    })
    .from(organizationMembership)
    .innerJoin(organization, eq(organizationMembership.organizationId, organization.id))
    .where(
      and(
        eq(organizationMembership.organizationId, input.organizationId),
        eq(organizationMembership.userId, input.userId),
        eq(organizationMembership.status, "ACTIVE"),
        eq(organization.status, "ACTIVE"),
      ),
    )
    .limit(1);

  if (!row || !organizationRoleAtLeast(row.role as OrganizationRole, minRole)) {
    return {
      allowed: false,
      status: 403,
      reason: "Active organization membership with sufficient role required",
    };
  }

  return {
    allowed: true,
    actorRole: row.role as OrganizationRole,
    organizationId: input.organizationId,
    organizationName: row.organizationName,
  };
}
