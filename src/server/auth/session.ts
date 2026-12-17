import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/server/auth";
import type { Locale } from "@/types";
import {
  hasAdminPermission,
  hasAnyAdminPermission,
  type AdminPermission,
  type AdminStaffRole,
} from "@/modules/admin/domain/permissions";
import {
  requireOrganizationAccessCheck,
  requirePersonaCheck,
  resolveAvailableSpaces,
  resolveLearnerSpaceAccessCheck,
  resolveOrganizationShellProfileHref,
  type Persona,
  type PersonaSpaceOption,
} from "@/modules/personas/domain/permissions";
import type { OrganizationRole } from "@/modules/relationships/domain/permissions";
import { getAdminStaffRolesForUser } from "@/server/queries/admin-staff-roles";
import { getUserPersonas } from "@/server/queries/personas";
import {
  getOrganizationById,
  getUserOrganizationMemberships,
  requireOrgMembership as checkOrgMembership,
} from "@/server/queries/organizations";
import { getSessionAssurance } from "@/server/auth/assurance";
import { resolveAssuredSessionState } from "@/server/auth/api-session";

/**
 * Request-scoped memoization of getSessionAssurance, keyed implicitly by
 * sessionId via React's cache(). getFreshSession() and requireAdmin()/
 * requireAdminPermission() each need the assurance row for the same
 * session within the same request (page + layout, or a helper calling
 * getFreshSession then re-checking assurance) — without this wrapper that
 * was a second, uncached DB round trip on every admin page render. This
 * does not change freshness semantics: cache() resets every request, so a
 * newly-completed or newly-expired assurance is still read correctly on
 * the next request.
 */
const getCachedSessionAssurance = cache((sessionId: string) => getSessionAssurance(sessionId));
const getCachedAdminStaffRoles = cache((userId: string) => getAdminStaffRolesForUser(userId));

const getAssuredSessionState = cache(async () => {
  const { session: current, assurance } = await resolveAssuredSessionState(
    undefined,
    getCachedSessionAssurance,
  );
  return { session: current, assurance };
});

export async function getSession() {
  const { session, assurance } = await getAssuredSessionState();
  return assurance ? session : null;
}

export async function getSessionWithAssurance() {
  return getAssuredSessionState();
}

/**
 * Same as getSession(), but bypasses Better Auth's cookieCache and reads the
 * session + role straight from the database. cookieCache (session.cookieCache,
 * maxAge 60s) can otherwise keep serving a role that was true up to 60 seconds
 * ago, which is not acceptable for authorization decisions: a demoted
 * ADMIN/SUPER_ADMIN must lose elevated access on their very next request, not
 * after the cache happens to expire. Every admin authorization path
 * (getAdminSession/getSuperAdminSession/getAdminSessionFor, requireAdmin,
 * requireAdminPermission) must go through this, not getSession().
 * Wrapped in React's cache() so a single request (e.g. an admin layout and
 * page both authorizing) only pays for one DB round trip.
 *
 * Also loads admin_staff_role rows once per request for ADMIN users and caches
 * them on the session object so individual permission checks require zero
 * additional DB queries.
 */
export const getFreshSession = cache(async () => {
  let reqHeaders: Headers;
  try {
    reqHeaders = await headers();
  } catch {
    return null;
  }
  const current = await auth.api.getSession({ headers: reqHeaders, query: { disableCookieCache: true } });
  if (!current) return null;
  const assurance = await getCachedSessionAssurance(current.session.id);
  if (!assurance) return null;
  const adminStaffRoles: AdminStaffRole[] =
    String(current.user.role) === "ADMIN" ? await getCachedAdminStaffRoles(current.user.id) : [];
  return { ...current, adminStaffRoles };
});

/**
 * Reads the primary Better Auth session straight from the database without
 * enforcing session assurance. Only for routes that explicitly inspect
 * `getSessionAssurance()` themselves (e.g. to return 403 ASSURANCE_REQUIRED).
 */
export async function getFreshPrimarySession(reqHeaders?: Headers) {
  let resolvedHeaders = reqHeaders;
  if (!resolvedHeaders) {
    try {
      resolvedHeaders = await headers();
    } catch {
      return null;
    }
  }
  return auth.api.getSession({ headers: resolvedHeaders, query: { disableCookieCache: true } });
}

/**
 * Deletes every Better Auth session row for a user via Better Auth's internal
 * (non-public) adapter API — better-auth does not expose per-user session
 * revocation outside its optional Admin plugin, which ANEI does not enable.
 * This is defense in depth only: it shortens how long an old browser session
 * stays valid at all, but authorization correctness after a role change comes
 * from getFreshSession() above, not from this call succeeding. Covered by
 * tests/integration/admin-role-session.test.ts against a real database.
 */
export async function revokeUserSessions(userId: string) {
  const context = await auth.$context;
  await context.internalAdapter.deleteUserSessions(userId);
}

async function resolveCurrentProtectedPath(locale: Locale, explicitTarget?: string): Promise<string> {
  if (explicitTarget) return explicitTarget;
  try {
    const reqHeaders = await headers();
    const pathname = reqHeaders.get("x-anei-pathname");
    const search = reqHeaders.get("x-anei-search") ?? "";
    if (pathname && pathname.startsWith(`/${locale}/`)) {
      return `${pathname}${search}`;
    }
  } catch {
    // headers() might not be available in non-request contexts
  }
  return `/${locale}/dashboard`;
}

export async function requireUser(locale: Locale, targetPath?: string) {
  const { session: current, assurance } = await getSessionWithAssurance();
  const target = await resolveCurrentProtectedPath(locale, targetPath);
  const nextParam = `?next=${encodeURIComponent(target)}`;
  if (!current) redirect(`/${locale}/connexion${nextParam}`);
  if (!assurance) redirect(`/${locale}/verification-channel${nextParam}`);
  return current;
}

export async function requirePrimaryUser(locale: Locale, targetPath?: string) {
  const current = await auth.api.getSession({ headers: await headers() });
  const target = await resolveCurrentProtectedPath(locale, targetPath);
  const nextParam = `?next=${encodeURIComponent(target)}`;
  if (!current) redirect(`/${locale}/connexion${nextParam}`);
  return current;
}

export async function hasAdminConsoleAccess(user: { id: string; role?: string | null }): Promise<boolean> {
  const role = String(user.role ?? "");
  if (role === "SUPER_ADMIN") return true;
  if (role !== "ADMIN") return false;
  const staffRoles = await getCachedAdminStaffRoles(user.id);
  return hasAdminPermission(role, "overview.read", staffRoles);
}

export async function requireAdmin(locale: Locale) {
  const current = await getFreshSession();
  if (!current) redirect(`/${locale}/connexion?next=${encodeURIComponent(`/${locale}/admin`)}`);
  const assurance = await getCachedSessionAssurance(current.session.id);
  if (!assurance) redirect(`/${locale}/verification-channel?next=${encodeURIComponent(`/${locale}/admin`)}`);
  const role = current.user.role as string | undefined;
  if (role !== "SUPER_ADMIN" && (role !== "ADMIN" || current.adminStaffRoles.length === 0)) {
    redirect(`/${locale}/dashboard`);
  }
  return current;
}

export async function requireAdminPermission(locale: Locale, permission: AdminPermission) {
  const current = await getFreshSession();
  if (!current) redirect(`/${locale}/connexion?next=${encodeURIComponent(`/${locale}/admin`)}`);
  const assurance = await getCachedSessionAssurance(current.session.id);
  if (!assurance) redirect(`/${locale}/verification-channel?next=${encodeURIComponent(`/${locale}/admin`)}`);
  if (!hasAdminPermission(String(current.user.role), permission, current.adminStaffRoles)) {
    redirect(`/${locale}/dashboard`);
  }
  return current;
}

export async function requireAnyAdminPermission(locale: Locale, permissions: readonly AdminPermission[]) {
  const current = await getFreshSession();
  if (!current) redirect(`/${locale}/connexion?next=${encodeURIComponent(`/${locale}/admin`)}`);
  const assurance = await getCachedSessionAssurance(current.session.id);
  if (!assurance) redirect(`/${locale}/verification-channel?next=${encodeURIComponent(`/${locale}/admin`)}`);
  if (!hasAnyAdminPermission(String(current.user.role), permissions, current.adminStaffRoles)) {
    redirect(`/${locale}/dashboard`);
  }
  return current;
}

const orgIdParamSchema = z.string().trim().min(1).max(128);

/**
 * Server-side portal gate: verifies the authenticated user genuinely holds
 * the given persona with ACTIVE status, straight from the DB (never trusts
 * client state, nav visibility, or URL naming). Missing persona -> user's primary portal or dashboard;
 * present but not yet ACTIVE (PENDING_REVIEW/SUSPENDED/REJECTED) ->
 * pending-review page, never the portal itself.
 */
export async function requireActivePersona(locale: Locale, persona: Persona) {
  const portalPath = `/${locale}${
    persona === "STUDENT"
      ? "/dashboard"
      : persona === "TEACHER"
        ? "/teacher"
        : persona === "AVS"
          ? "/avs/espace"
          : persona === "PARENT"
            ? "/parent"
            : persona === "SPECIALIST"
              ? "/specialist"
              : "/organization"
  }`;
  const current = await requireUser(locale, portalPath);
  if (["ADMIN", "SUPER_ADMIN"].includes(String(current.user.role))) redirect(`/${locale}/admin`);
  const memberships = await getUserPersonas(current.user.id);
  const verdict = requirePersonaCheck(memberships, persona);
  if (!verdict.allowed) redirect(`/${locale}${verdict.redirectPath}`);
  return current;
}

export const requirePersona = requireActivePersona;

/**
 * Server-side organization portal gate: enforces authenticated assured session,
 * ACTIVE membership of at least `minRole` within an ACTIVE organization.
 * Returns `notFound()` on non-member, revoked membership, or suspended/missing org
 * so private organization IDs cannot be enumerated across tenants.
 */
export async function requireOrgMembership(
  locale: Locale,
  organizationId: string,
  minRole: OrganizationRole = "VIEWER",
) {
  const parsed = orgIdParamSchema.safeParse(organizationId);
  if (!parsed.success) notFound();
  const orgId = parsed.data;
  const current = await requireUser(locale, `/${locale}/organization/${encodeURIComponent(orgId)}`);
  if (["ADMIN", "SUPER_ADMIN"].includes(String(current.user.role))) redirect(`/${locale}/admin`);
  const [membership, org] = await Promise.all([
    checkOrgMembership(current.user.id, orgId, minRole),
    getOrganizationById(orgId),
  ]);
  if (!membership || !org || org.status !== "ACTIVE") {
    notFound();
  }
  return { session: current, membership, organization: org };
}

/**
 * Server-side organization portal entry guard:
 * Active organization membership authorizes portal access even when the user
 * does not hold an `ORGANIZATION` persona row; active `ORGANIZATION` persona
 * holders also retain access to legacy partnership routes. Users holding neither
 * are redirected to `/pending-review` (if their `ORGANIZATION` persona is not
 * active) or to their primary persona portal / learner dashboard.
 */
export async function requireOrganizationAccess(locale: Locale, targetPath?: string) {
  const current = await requireUser(locale, targetPath ?? `/${locale}/organization`);
  if (["ADMIN", "SUPER_ADMIN"].includes(String(current.user.role))) redirect(`/${locale}/admin`);
  const [memberships, personaMemberships] = await Promise.all([
    getUserOrganizationMemberships(current.user.id),
    getUserPersonas(current.user.id),
  ]);
  const verdict = requireOrganizationAccessCheck(memberships.length, personaMemberships);
  if (!verdict.allowed) redirect(`/${locale}${verdict.redirectPath}`);
  return {
    session: current,
    memberships,
    hasOrganizationPersona: verdict.hasOrganizationPersona,
    profileHref: resolveOrganizationShellProfileHref(locale, personaMemberships),
  };
}

/**
 * Server-side learner space guard for `/dashboard/*` sub-routes (formations,
 * ressources, certificats, notifications, profil). Rejects non-STUDENT personas
 * without an ACTIVE STUDENT persona and redirects non-ACTIVE STUDENT holders
 * to `/pending-review`.
 */
export async function requireLearnerSpaceAccess(
  locale: Locale,
  options?: { allowNoPersonaFallback?: boolean; targetPath?: string },
) {
  const current = await requireUser(locale, options?.targetPath);
  if (["ADMIN", "SUPER_ADMIN"].includes(String(current.user.role))) {
    return current;
  }
  const [memberships, orgMemberships] = await Promise.all([
    getUserPersonas(current.user.id),
    options?.allowNoPersonaFallback ? Promise.resolve([]) : getUserOrganizationMemberships(current.user.id),
  ]);
  const verdict = resolveLearnerSpaceAccessCheck(memberships, {
    allowNoPersonaFallback: options?.allowNoPersonaFallback,
    activeOrgMembershipCount: orgMemberships.length,
  });
  if (!verdict.allowed) redirect(`/${locale}${verdict.redirectPath}`);
  return current;
}

/**
 * Resolves all active persona spaces a user can switch between in the sidebar/shell.
 */
export async function getUserAvailableSpaces(
  locale: Locale,
  userId: string,
  currentPersona: Persona,
): Promise<PersonaSpaceOption[]> {
  const [memberships, orgMemberships] = await Promise.all([
    getUserPersonas(userId),
    getUserOrganizationMemberships(userId),
  ]);
  return resolveAvailableSpaces(locale, currentPersona, memberships, orgMemberships.length);
}

