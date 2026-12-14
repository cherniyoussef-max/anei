import { and, asc, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { organization, organizationMembership, user, type OrganizationMembershipRow, type OrganizationRow } from "@/server/db/schema";
import { organizationRoleAtLeast, type OrganizationRole } from "@/modules/relationships/domain/permissions";

type DbClient = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Returns the caller's own ACTIVE membership row for an ACTIVE `organizationId`, or
 * undefined. This is the sole authorization primitive for org-scoped routes: the
 * `organizationId` from a URL/body is only ever a target to check against a
 * row owned by `userId`, never trusted as authorization by itself (see
 * docs/premium/SECURITY_MODEL.md §2).
 */
export async function getOwnOrganizationMembership(
  userId: string,
  organizationId: string,
): Promise<OrganizationMembershipRow | undefined> {
  const [row] = await db
    .select({ membership: organizationMembership })
    .from(organizationMembership)
    .innerJoin(organization, eq(organization.id, organizationMembership.organizationId))
    .where(
      and(
        eq(organizationMembership.userId, userId),
        eq(organizationMembership.organizationId, organizationId),
        eq(organizationMembership.status, "ACTIVE"),
        eq(organization.status, "ACTIVE"),
      ),
    )
    .limit(1);
  return row?.membership;
}

/** Membership row if the caller holds an ACTIVE membership of at least `minRole` in an ACTIVE `organizationId`. */
export async function requireOrgMembership(
  userId: string,
  organizationId: string,
  minRole: OrganizationRole = "VIEWER",
): Promise<OrganizationMembershipRow | null> {
  const membership = await getOwnOrganizationMembership(userId, organizationId);
  if (!membership) return null;
  return organizationRoleAtLeast(membership.role as OrganizationRole, minRole) ? membership : null;
}

/** The caller's own active organization memberships in active organizations (drives the organization portal). */
export async function getUserOrganizationMemberships(userId: string) {
  return db
    .select({ membership: organizationMembership, organization })
    .from(organizationMembership)
    .innerJoin(organization, eq(organization.id, organizationMembership.organizationId))
    .where(
      and(
        eq(organizationMembership.userId, userId),
        eq(organizationMembership.status, "ACTIVE"),
        eq(organization.status, "ACTIVE"),
      ),
    );
}

export async function getOrganizationMembers(organizationId: string): Promise<OrganizationMembershipRow[]> {
  return db.select().from(organizationMembership).where(eq(organizationMembership.organizationId, organizationId));
}

export async function getOrganizationMembersWithUsers(organizationId: string) {
  return db
    .select({
      membership: organizationMembership,
      memberUser: {
        id: user.id,
        name: user.name,
        email: user.email,
      },
    })
    .from(organizationMembership)
    .innerJoin(user, eq(user.id, organizationMembership.userId))
    .where(and(eq(organizationMembership.organizationId, organizationId), eq(organizationMembership.status, "ACTIVE")))
    .orderBy(asc(user.name));
}

export async function getOrganizationById(organizationId: string): Promise<OrganizationRow | undefined> {
  const [row] = await db.select().from(organization).where(eq(organization.id, organizationId)).limit(1);
  return row;
}

export async function getPrimaryOrganization(): Promise<OrganizationRow | undefined> {
  const [platformOrg] = await db.select().from(organization).where(eq(organization.slug, "anei-platform")).limit(1);
  if (platformOrg) return platformOrg;
  const [firstOrg] = await db.select().from(organization).limit(1);
  return firstOrg;
}

export async function countActiveOwners(client: DbClient, organizationId: string, excludeMembershipId?: string) {
  const rows = await client
    .select({ id: organizationMembership.id })
    .from(organizationMembership)
    .where(
      and(
        eq(organizationMembership.organizationId, organizationId),
        eq(organizationMembership.role, "OWNER"),
        eq(organizationMembership.status, "ACTIVE"),
      ),
    );
  return rows.filter((row) => row.id !== excludeMembershipId).length;
}
