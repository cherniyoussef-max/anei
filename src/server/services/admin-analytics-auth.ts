import { and, asc, count, eq, ilike, inArray, or, type SQL } from "drizzle-orm";
import { db } from "@/server/db";
import { organization, organizationMembership } from "@/server/db/schema";
import { hasAdminPermission, type AdminStaffRole } from "@/modules/admin/domain/permissions";
import { organizationRoleAtLeast, type OrganizationRole } from "@/modules/relationships/domain/permissions";
import { getAdminStaffRolesForUser } from "@/server/queries/admin-staff-roles";

export const MAX_AUTHORIZED_ORG_OPTIONS = 200;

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

export interface AuthorizedOrganizationsPage {
  items: AuthorizedAnalyticsOrganizationOption[];
  total: number;
  page: number;
  pageSize: number;
  search: string;
  truncated: boolean;
  hasMore: boolean;
}

function escapeIlikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

async function resolveAnalyticsStaffRoles(
  userId: string,
  platformRole: string | null | undefined,
  provided?: readonly AdminStaffRole[],
): Promise<readonly AdminStaffRole[]> {
  if (platformRole !== "ADMIN") return [];
  if (provided !== undefined) return provided;
  return getAdminStaffRolesForUser(userId);
}

function hasAnalyticsPlatformCapabilities(
  role: string | null | undefined,
  staffRoles?: readonly AdminStaffRole[],
): boolean {
  return (
    hasAdminPermission(role, "overview.read", staffRoles) &&
    hasAdminPermission(role, "crm.read", staffRoles) &&
    hasAdminPermission(role, "learning.read", staffRoles)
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
  adminStaffRoles?: readonly AdminStaffRole[];
  requestedOrganizationId?: string | null;
}): Promise<AdminAnalyticsScopeAuthResult> {
  const staffRoles = await resolveAnalyticsStaffRoles(
    input.userId,
    input.platformRole,
    input.adminStaffRoles,
  );
  if (!input.userId || !hasAnalyticsPlatformCapabilities(input.platformRole, staffRoles)) {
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
 * Bounded, searchable, paginated list of organizations selectable in the Admin
 * Analytics UI. Uses a `pageSize + 1` sentinel and explicit `total`/`truncated`
 * metadata. Server-side `authorizeAdminAnalyticsAccess` remains authoritative on
 * every request regardless of selector contents.
 */
export async function listAuthorizedAnalyticsOrganizations(input: {
  userId: string;
  platformRole: string | null | undefined;
  adminStaffRoles?: readonly AdminStaffRole[];
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<AuthorizedOrganizationsPage> {
  const page = Math.max(1, Math.min(10_000, Math.trunc(input.page ?? 1)));
  const pageSize = Math.max(1, Math.min(MAX_AUTHORIZED_ORG_OPTIONS, Math.trunc(input.pageSize ?? MAX_AUTHORIZED_ORG_OPTIONS)));
  const search = (input.search ?? "").trim();
  const offset = (page - 1) * pageSize;

  const staffRoles = await resolveAnalyticsStaffRoles(
    input.userId,
    input.platformRole,
    input.adminStaffRoles,
  );
  if (!input.userId || !hasAnalyticsPlatformCapabilities(input.platformRole, staffRoles)) {
    return { items: [], total: 0, page, pageSize, search, truncated: false, hasMore: false };
  }

  const searchPredicate: SQL | undefined = search
    ? or(
        ilike(organization.name, `%${escapeIlikePattern(search)}%`),
        ilike(organization.slug, `%${escapeIlikePattern(search)}%`),
      )
    : undefined;

  if (input.platformRole === "SUPER_ADMIN") {
    const [countRows, rawRows] = await Promise.all([
      db
        .select({ value: count() })
        .from(organization)
        .where(searchPredicate),
      db
        .select({
          id: organization.id,
          name: organization.name,
          slug: organization.slug,
          status: organization.status,
        })
        .from(organization)
        .where(searchPredicate)
        .orderBy(asc(organization.name), asc(organization.id))
        .limit(pageSize + 1)
        .offset(offset),
    ]);

    const total = Number(countRows[0]?.value ?? 0);
    const hasMore = rawRows.length > pageSize;
    const bounded = rawRows.slice(0, pageSize);

    return {
      items: bounded.map((row) => ({ ...row, actorRole: "SUPER_ADMIN" as const })),
      total,
      page,
      pageSize,
      search,
      truncated: total > bounded.length || page > 1 || hasMore,
      hasMore,
    };
  }

  const membershipPredicate = and(
    eq(organizationMembership.userId, input.userId),
    eq(organizationMembership.status, "ACTIVE"),
    eq(organization.status, "ACTIVE"),
    inArray(organizationMembership.role, ["OWNER", "MANAGER", "STAFF"]),
    searchPredicate,
  );

  const [countRows, rawRows] = await Promise.all([
    db
      .select({ value: count() })
      .from(organizationMembership)
      .innerJoin(organization, eq(organizationMembership.organizationId, organization.id))
      .where(membershipPredicate),
    db
      .select({
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        status: organization.status,
        role: organizationMembership.role,
      })
      .from(organizationMembership)
      .innerJoin(organization, eq(organizationMembership.organizationId, organization.id))
      .where(membershipPredicate)
      .orderBy(asc(organization.name), asc(organization.id))
      .limit(pageSize + 1)
      .offset(offset),
  ]);

  const total = Number(countRows[0]?.value ?? 0);
  const hasMore = rawRows.length > pageSize;
  const bounded = rawRows.slice(0, pageSize);

  return {
    items: bounded.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      status: row.status,
      actorRole: row.role as OrganizationRole,
    })),
    total,
    page,
    pageSize,
    search,
    truncated: total > bounded.length || page > 1 || hasMore,
    hasMore,
  };
}

/**
 * Resolves the first authorized active organization ID for a non-`SUPER_ADMIN`
 * caller cleanly without applying selector search/page filters.
 */
export async function getDefaultAuthorizedAnalyticsOrganizationId(input: {
  userId: string;
  platformRole: string | null | undefined;
  adminStaffRoles?: readonly AdminStaffRole[];
}): Promise<string | null> {
  const staffRoles = await resolveAnalyticsStaffRoles(
    input.userId,
    input.platformRole,
    input.adminStaffRoles,
  );
  if (!input.userId || !hasAnalyticsPlatformCapabilities(input.platformRole, staffRoles)) {
    return null;
  }
  const [row] = await db
    .select({ id: organization.id })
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
    .orderBy(asc(organization.name), asc(organization.id))
    .limit(1);

  return row?.id ?? null;
}
