import {
  hasAdminPermission,
  hasAnyAdminPermission,
  type AdminPermission,
  type AdminStaffRole,
} from "./permissions";

export type AdminNavAccessRule =
  | { mode: "all"; permissions: readonly AdminPermission[] }
  | { mode: "any"; permissions: readonly AdminPermission[] };

export const ADMIN_NAV_PATH_RULES: Record<string, AdminNavAccessRule> = {
  "": { mode: "all", permissions: ["overview.read"] },
  "/analytics": { mode: "all", permissions: ["overview.read", "crm.read", "learning.read"] },
  "/marketing": { mode: "all", permissions: ["crm.read"] },
  "/users": { mode: "all", permissions: ["users.read"] },
  "/courses": { mode: "all", permissions: ["courses.read"] },
  "/courses/editor": { mode: "all", permissions: ["courses.create"] },
  "/tracks": { mode: "all", permissions: ["tracks.manage"] },
  "/enrollments": { mode: "all", permissions: ["enrollments.read"] },
  "/assessments": { mode: "all", permissions: ["results.read"] },
  "/certificates": { mode: "all", permissions: ["certificates.read"] },
  "/live": { mode: "all", permissions: ["live.manage"] },
  "/disponibilites": { mode: "all", permissions: ["availability.manage"] },
  "/resources": { mode: "all", permissions: ["resources.manage"] },
  "/crm/whatsapp": { mode: "all", permissions: ["crm.read"] },
  "/crm/instagram": { mode: "all", permissions: ["crm.read"] },
  "/crm/messenger": { mode: "all", permissions: ["crm.read"] },
  "/orders": { mode: "all", permissions: ["orders.read"] },
  "/payments": { mode: "all", permissions: ["payments.read"] },
  "/contacts": { mode: "all", permissions: ["contacts.read"] },
  "/news": { mode: "all", permissions: ["news.manage"] },
  "/institutions": { mode: "all", permissions: ["organizations.manage"] },
  "/verification": { mode: "all", permissions: ["verification.manage"] },
  "/avs": { mode: "any", permissions: ["verification.manage", "relationships.manage"] },
  "/care": { mode: "all", permissions: ["care.relationships.manage"] },
  "/approvals": { mode: "all", permissions: ["relationships.manage"] },
  "/team": { mode: "all", permissions: ["users.role.change"] },
  "/system": { mode: "all", permissions: ["system.read"] },
  "/audit": { mode: "all", permissions: ["audit.read"] },
};

export function canAccessAdminNavPath(
  role: string | null | undefined,
  path: string,
  staffRoles?: Iterable<AdminStaffRole> | null,
): boolean {
  const rule = ADMIN_NAV_PATH_RULES[path];
  if (!rule) return false;
  if (rule.mode === "any") {
    return hasAnyAdminPermission(role, rule.permissions, staffRoles);
  }
  return rule.permissions.every((permission) =>
    hasAdminPermission(role, permission, staffRoles),
  );
}

export function resolveAllowedAdminNavPaths(
  role: string | null | undefined,
  staffRoles?: Iterable<AdminStaffRole> | null,
): string[] {
  return Object.keys(ADMIN_NAV_PATH_RULES).filter((path) =>
    canAccessAdminNavPath(role, path, staffRoles),
  );
}
