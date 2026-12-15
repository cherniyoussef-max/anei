import "server-only";
import { headers } from "next/headers";
import { auth } from "@/server/auth";
import { getSessionAssurance } from "@/server/auth/assurance";
import { getImpersonatedTargetUser, getImpersonationSession } from "@/server/auth/impersonation";

export type AssuredSessionResult = {
  session:
    | ((typeof auth.$Infer.Session) & {
        impersonation?: {
          active: boolean;
          impersonatorId: string;
          impersonatorName: string;
          impersonatorEmail: string;
        };
      })
    | null;
  assurance: Awaited<ReturnType<typeof getSessionAssurance>> | null;
};

/**
 * Single core implementation of session resolution (impersonation + Better Auth
 * session + OTP assurance). Accepts explicit request headers (or falls back to
 * Next.js `headers()`) without importing `next/navigation`, so both `session.ts`
 * (via React `cache()`) and Node/tsx API route handlers share the exact same
 * logic.
 */
export async function resolveAssuredSessionState(
  reqHeaders?: Headers,
  loadAssurance: typeof getSessionAssurance = getSessionAssurance,
): Promise<AssuredSessionResult> {
  let resolvedHeaders = reqHeaders;
  if (!resolvedHeaders) {
    try {
      resolvedHeaders = await headers();
    } catch {
      return { session: null, assurance: null };
    }
  }

  const impersonation = await getImpersonationSession(resolvedHeaders);
  if (impersonation) {
    const targetUser = await getImpersonatedTargetUser(impersonation.targetUserId);
    if (targetUser) {
      const syntheticSession = {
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
      } as unknown as NonNullable<AssuredSessionResult["session"]>;

      return {
        session: syntheticSession,
        assurance: {
          id: "impersonated-assurance",
          sessionId: `impersonated-${targetUser.id}`,
          userId: targetUser.id,
          method: "EMAIL" as const,
          verifiedAt: new Date(impersonation.startedAt),
          completedAt: new Date(impersonation.startedAt),
          expiresAt: new Date(impersonation.expiresAt),
          createdAt: new Date(impersonation.startedAt),
          updatedAt: new Date(impersonation.startedAt),
        },
      };
    }
  }

  const current = await auth.api.getSession({ headers: resolvedHeaders }).catch(() => null);
  if (!current) return { session: null, assurance: null };
  const assurance = await loadAssurance(current.session.id);
  return { session: current, assurance };
}

export async function resolveAssuredSession(reqHeaders?: Headers) {
  const { session, assurance } = await resolveAssuredSessionState(reqHeaders);
  return assurance ? session : null;
}

export async function getSessionFromRequest(reqHeaders?: Headers) {
  return resolveAssuredSession(reqHeaders);
}
