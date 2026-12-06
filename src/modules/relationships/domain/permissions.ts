// Phase 2 authorization vocabulary: organization roles and cross-user
// relationship/assignment types. Distinct from both the platform security
// role (`user.role`) and product-facing personas
// (src/modules/personas/domain/permissions.ts) — see docs/premium/
// SECURITY_MODEL.md §1: PERSONA grants portal access, ORGANIZATION
// MEMBERSHIP grants org-scoped capability, RELATIONSHIP/ASSIGNMENT grants
// cross-user access to one specific student. All three are DB-authoritative
// and checked independently; a persona alone never implies the others.

export const organizationRoles = ["OWNER", "MANAGER", "STAFF", "VIEWER"] as const;
export type OrganizationRole = (typeof organizationRoles)[number];

const roleRank: Record<OrganizationRole, number> = { VIEWER: 0, STAFF: 1, MANAGER: 2, OWNER: 3 };

/** True if `role` meets or exceeds `minRole` in the OWNER > MANAGER > STAFF > VIEWER hierarchy. */
export function organizationRoleAtLeast(role: OrganizationRole, minRole: OrganizationRole): boolean {
  return roleRank[role] >= roleRank[minRole];
}

export const parentRelationshipTypes = ["MOTHER", "FATHER", "GUARDIAN", "OTHER"] as const;
export type ParentRelationshipType = (typeof parentRelationshipTypes)[number];

export const parentLinkStatuses = ["PENDING", "ACTIVE", "REVOKED"] as const;
export type ParentLinkStatus = (typeof parentLinkStatuses)[number];

export const parentLinkOrigins = ["NEW_CHILD", "ADMIN", "EXISTING_ACCOUNT", "LEGACY_BACKFILL"] as const;
export type ParentLinkOrigin = (typeof parentLinkOrigins)[number];

export const parentLinkVerificationStatuses = [
  "VERIFIED_NEW_CHILD",
  "VERIFIED_BY_STUDENT",
  "VERIFIED_BY_ADMIN",
  "PENDING_APPROVAL",
  "PENDING_ADMIN_REVIEW",
  "EXPIRED",
  "DECLINED",
  "CANCELLED",
  "LEGACY_UNREVIEWED",
  "REVOKED",
] as const;
export type ParentLinkVerificationStatus = (typeof parentLinkVerificationStatuses)[number];

/** Verification statuses representing explicitly verified family links required for new child-data access. */
export const verifiedParentLinkVerificationStatuses = [
  "VERIFIED_NEW_CHILD",
  "VERIFIED_BY_STUDENT",
  "VERIFIED_BY_ADMIN",
] as const;
export type VerifiedParentLinkVerificationStatus =
  (typeof verifiedParentLinkVerificationStatuses)[number];

/** Historical pre-Phase-01 status whose existing access is preserved pending explicit owner policy change. */
export const legacyPreservedParentLinkVerificationStatuses = ["LEGACY_UNREVIEWED"] as const;

/** All verification statuses permitted for existing active family-link reads and established care access. */
export const accessibleParentLinkVerificationStatuses = [
  ...verifiedParentLinkVerificationStatuses,
  ...legacyPreservedParentLinkVerificationStatuses,
] as const;

export function isVerifiedParentLinkVerificationStatus(status: string): boolean {
  return (verifiedParentLinkVerificationStatuses as readonly string[]).includes(status);
}

export function isAccessibleParentLinkVerificationStatus(status: string): boolean {
  return (accessibleParentLinkVerificationStatuses as readonly string[]).includes(status);
}

export function canAccessExistingChildData(link: {
  status: string;
  verificationStatus: string;
}): boolean {
  return (
    link.status === "ACTIVE" &&
    isAccessibleParentLinkVerificationStatus(link.verificationStatus)
  );
}

export function canGrantNewChildDataAccess(link: {
  status: string;
  verificationStatus: string;
}): boolean {
  return (
    link.status === "ACTIVE" &&
    isVerifiedParentLinkVerificationStatus(link.verificationStatus)
  );
}

export const parentLinkInvitationStatuses = ["PENDING", "ACCEPTED", "DECLINED", "CANCELLED", "EXPIRED"] as const;
export type ParentLinkInvitationStatus = (typeof parentLinkInvitationStatuses)[number];

export const assignmentStatuses = ["ACTIVE", "ENDED"] as const;
export type AssignmentStatus = (typeof assignmentStatuses)[number];
