import { getFreshSession } from "@/server/auth/session";
import { consumeRateLimit } from "@/server/security/rate-limit";
import {
  hasAdminPermission,
  hasAnyAdminPermission,
  type AdminPermission,
} from "@/modules/admin/domain/permissions";

// Admin authorization always reads a fresh, DB-backed session (see
// getFreshSession) rather than a cookie-cached one, so a demoted user loses
// elevated access on their very next admin request.

export async function getAdminSession() {
  const session = await getFreshSession();
  if (!session) return null;
  const role = String(session.user.role);
  if (role === "SUPER_ADMIN") return session;
  if (role === "ADMIN" && session.adminStaffRoles.length > 0) return session;
  return null;
}

export async function getSuperAdminSession() {
  const session = await getFreshSession();
  return session && String(session.user.role) === "SUPER_ADMIN" ? session : null;
}

export async function getAdminSessionFor(permission: AdminPermission) {
  const session = await getFreshSession();
  return session && hasAdminPermission(String(session.user.role), permission, session.adminStaffRoles)
    ? session
    : null;
}

export async function getAdminSessionForAny(permissions: readonly AdminPermission[]) {
  const session = await getFreshSession();
  return session && hasAnyAdminPermission(String(session.user.role), permissions, session.adminStaffRoles)
    ? session
    : null;
}

/**
 * Authenticated administrative traffic is still rate-limited. This protects the
 * database and audit log from compromised sessions or accidental automation.
 */
export function adminMutationRateLimit(userId: string) {
  return consumeRateLimit(`admin:${userId}`, 120, 60);
}
