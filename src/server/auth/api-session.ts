import "server-only";
import { headers } from "next/headers";
import { auth } from "@/server/auth";
import { getSessionAssurance } from "@/server/auth/assurance";
import { getImpersonatedTargetUser, getImpersonationSession } from "@/server/auth/impersonation";

/**
 * Resolves an assured session from explicit request headers (or Next.js `headers()`)
 * without importing `next/navigation`, so route handlers exercised directly in
 * Node/tsx security tests can enforce session assurance cleanly.
 */
export async function getSessionFromRequest(reqHeaders?: Headers) {
  let resolvedHeaders = reqHeaders;
  if (!resolvedHeaders) {
    try {
      resolvedHeaders = await headers();
    } catch {
      return null;
    }
  }

  const impersonation = await getImpersonationSession(resolvedHeaders);
  if (impersonation) {
    const targetUser = await getImpersonatedTargetUser(impersonation.targetUserId);
    if (targetUser) {
      return {
        session: {
          id: `impersonated-${targetUser.id}`,
          userId: targetUser.id,
          expiresAt: new Date(impersonation.expiresAt),
          createdAt: new Date(impersonation.startedAt),
          updatedAt: new Date(),
          token: "impersonated",
          ipAddress: null,
          userAgent: null,
        },
        user: {
          id: targetUser.id,
          name: targetUser.name,
          email: targetUser.email,
          emailVerified: targetUser.emailVerified,
          role: targetUser.role ?? "USER",
          locale: targetUser.locale ?? "fr",
          profileType: targetUser.profileType ?? "learner",
          createdAt: targetUser.createdAt,
          updatedAt: targetUser.updatedAt,
        },
        impersonation: {
          active: true,
          impersonatorId: impersonation.impersonatorId,
          impersonatorName: impersonation.impersonatorName,
          impersonatorEmail: impersonation.impersonatorEmail,
        },
      } as unknown as (typeof auth.$Infer.Session) & {
        impersonation?: {
          active: boolean;
          impersonatorId: string;
          impersonatorName: string;
          impersonatorEmail: string;
        };
      };
    }
  }

  const current = await auth.api.getSession({ headers: resolvedHeaders }).catch(() => null);
  if (!current) return null;
  const assurance = await getSessionAssurance(current.session.id);
  return assurance ? current : null;
}
