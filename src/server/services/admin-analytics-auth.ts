import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/server/db";
import { organization, organizationMembership } from "@/server/db/schema";
import { hasAdminPermission } from "@/modules/admin/domain/permissions";
import { organizationRoleAtLeast, type OrganizationRole } from "@/modules/relationships/domain/permissions";

export type AdminAnalyticsScopeAuthResult =
  | {
      allowed: true;
      scope: "global";
      platformRole: "SUPER_ADMIN";
      organizationId: null;
      organizationName: null;
      actorOrgRole: null;
    }
  | {
      allowed: true;
      scope: "organization";
      platformRole: "ADMIN" | "SUPER_ADMIN";
      organizationId: string;
      organizationName: string;
      organizationStatus: string;
      actorOrgRole: OrganizationRole | "SUPER_ADMIN";
    }
  | {
      allowed: false;
      status: 403 | 404;
      reason: string;
    };

export interface AuthorizedAnalyticsOrganizationOption {
  id: string;
  name: string;
  slug: string;
  status: string;
  actorRole: OrganizationRole | "SUPER_ADMIN";
}

function hasAnalyticsPlatformCapabilities(role: string | null | undefined): boolean {
  return (
    hasAdminPermission(role, "overview.read") &&
    hasAdminPermission(role, "crm.read") &&
    hasAdminPermission(role, "learning.read")
  );
}

/**
 * Server-side authorization boundary for Phase 13 Cross-Domain Analytics:
 * - Requires platform admin capabilities (`overview.read`, `crm.read`, `learning.read`).
 * - Global scope (`organizationId` omitted or `"all"`) is granted EXCLUSIVELY to `SUPER_ADMIN`.
 *   Any non-`SUPER_ADMIN` caller attempting global/unscoped access is denied 403 with zero leakage.
 * - Specific-organization scope for non-`SUPER_ADMIN` requires:
 *   1) target `organization.status === "ACTIVE"`
 *   2) caller holds an `ACTIVE` `organization_membership` row in that exact organization with `role >= STAFF`
 *      (`OWNER`, `MANAGER`, `STAFF`). `VIEWER`, `REVOKED`, cross-org non-members, and `USER` are denied 403.
 * - `SUPER_ADMIN` querying a specific existing organization UUID succeeds (404 if UUID does not exist).
 */
export async function authorizeAdminAnalyticsAccess(input: {
  userId: string;
  platformRole: string | null | undefined;
  requestedOrganizationId?: string | null;
}): Promise<AdminAnalyticsScopeAuthResult> {
  if (!input.userId || !hasAnalyticsPlatformCapabilities(input.platformRole)) {
    return { allowed: false, status: 403, reason: "Platform analytics permission required" };
  }

  const isSuperAdmin = input.platformRole === "SUPER_ADMIN";
  const requestedOrg = input.requestedOrganizationId?.trim();

  if (!requestedOrg || requestedOrg === "all") {
    if (!isSuperAdmin) {
      return {
        allowed: false,
        status: 403,
        reason: "Global cross-organization analytics require SUPER_ADMIN",
      };
    }
    return {
      allowed: true,
      scope: "global",
      platformRole: "SUPER_ADMIN",
      organizationId: null,
      organizationName: null,
      actorOrgRole: null,
    };
  }

  if (isSuperAdmin) {
    const [org] = await db
      .select({
        id: organization.id,
        name: organization.name,
        status: organization.status,
      })
      .from(organization)
      .where(eq(organization.id, requestedOrg))
      .limit(1);

    if (!org) {
      return { allowed: false, status: 404, reason: "Organization not found" };
    }

    return {
      allowed: true,
      scope: "organization",
      platformRole: "SUPER_ADMIN",
      organizationId: org.id,
      organizationName: org.name,
      organizationStatus: org.status,
      actorOrgRole: "SUPER_ADMIN",
    };
  }

  const [row] = await db
    .select({
      role: organizationMembership.role,
      organizationId: organization.id,
      organizationName: organization.name,
      organizationStatus: organization.status,
    })
    .from(organizationMembership)
    .innerJoin(organization, eq(organizationMembership.organizationId, organization.id))
    .where(
      and(
        eq(organizationMembership.organizationId, requestedOrg),
        eq(organizationMembership.userId, input.userId),
        eq(organizationMembership.status, "ACTIVE"),
        eq(organization.status, "ACTIVE"),
      ),
    )
    .limit(1);

  if (!row || !organizationRoleAtLeast(row.role as OrganizationRole, "STAFF")) {
    return {
      allowed: false,
      status: 403,
      reason: "Active organization membership with sufficient role required",
    };
  }

  return {
    allowed: true,
    scope: "organization",
    platformRole: "ADMIN",
    organizationId: row.organizationId,
    organizationName: row.organizationName,
    organizationStatus: row.organizationStatus,
    actorOrgRole: row.role as OrganizationRole,
  };
}

/**
 * Bounded list of organizations selectable by the caller in the Admin Analytics UI.
 * Never returns organizations outside a non-`SUPER_ADMIN`'s active STAFF+ memberships.
 */
export async function listAuthorizedAnalyticsOrganizations(input: {
  userId: string;
  platformRole: string | null | undefined;
}): Promise<AuthorizedAnalyticsOrganizationOption[]> {
  if (!input.userId || !hasAnalyticsPlatformCapabilities(input.platformRole)) {
    return [];
  }

  if (input.platformRole === "SUPER_ADMIN") {
    const rows = await db
      .select({
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        status: organization.status,
      })
      .from(organization)
      .orderBy(asc(organization.name))
      .limit(200);

    return rows.map((row) => ({
      ...row,
      actorRole: "SUPER_ADMIN" as const,
    }));
  }

  const rows = await db
    .select({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      status: organization.status,
      role: organizationMembership.role,
    })
    .from(organizationMembership)
    .innerJoin(organization, eq(organizationMembership.organizationId, organization.id))
    .where(
      and(
        eq(organizationMembership.userId, input.userId),
        eq(organizationMembership.status, "ACTIVE"),
        eq(organization.status, "ACTIVE"),
        inArray(organizationMembership.role, ["OWNER", "MANAGER", "STAFF"]),
      ),
    )
    .orderBy(asc(organization.name))
    .limit(200);

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: row.status,
    actorRole: row.role as OrganizationRole,
  }));
}
