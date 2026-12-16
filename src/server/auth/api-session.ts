import "server-only";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { getSessionAssurance } from "@/server/auth/assurance";
import {
  getImpersonatedTargetUser,
  getImpersonationSession,
  isPreviewModeActive,
  type ImpersonationMode,
} from "@/server/auth/impersonation";
import type { Persona } from "@/modules/personas/domain/permissions";

export type ImpersonationContext = {
  active: boolean;
  mode: ImpersonationMode;
  previewPersona?: Persona;
  impersonatorId: string;
  impersonatorName: string;
  impersonatorEmail: string;
  startedAt: number;
  expiresAt: number;
};

export type AssuredSessionResult = {
  session:
    | ((typeof auth.$Infer.Session) & {
        impersonation?: ImpersonationContext;
        previewReadOnly?: boolean;
      })
    | null;
  assurance: Awaited<ReturnType<typeof getSessionAssurance>> | null;
};

export class PreviewReadOnlyError extends Error {
  readonly code = "PREVIEW_READ_ONLY";

  constructor(message = "Preview mode is read-only.") {
    super(message);
    this.name = "PreviewReadOnlyError";
  }
}

export function isPreviewSession(
  session: { impersonation?: { active?: boolean; mode?: ImpersonationMode }; previewReadOnly?: boolean } | null | undefined,
): boolean {
  return Boolean(session?.previewReadOnly || (session?.impersonation?.active && session.impersonation.mode === "preview"));
}

/**
 * Single core implementation of session resolution (impersonation/preview + Better Auth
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
    const mode: ImpersonationMode = impersonation.mode === "preview" ? "preview" : "impersonate";
    const targetUser = await getImpersonatedTargetUser(impersonation.targetUserId);
    if (targetUser && (mode !== "preview" || (targetUser.isPreviewAccount && targetUser.role === "USER"))) {
      const syntheticSession = {
        session: {
          id: `${mode === "preview" ? "preview" : "impersonated"}-${targetUser.id}`,
          userId: targetUser.id,
          expiresAt: new Date(impersonation.expiresAt),
          createdAt: new Date(impersonation.startedAt),
          updatedAt: new Date(),
          token: mode === "preview" ? "preview" : "impersonated",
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
          mode,
          previewPersona: impersonation.previewPersona,
          impersonatorId: impersonation.impersonatorId,
          impersonatorName: impersonation.impersonatorName,
          impersonatorEmail: impersonation.impersonatorEmail,
          startedAt: impersonation.startedAt,
          expiresAt: impersonation.expiresAt,
        },
        previewReadOnly: mode === "preview",
      } as unknown as NonNullable<AssuredSessionResult["session"]>;

      return {
        session: syntheticSession,
        assurance: {
          id: `${mode === "preview" ? "preview" : "impersonated"}-assurance`,
          sessionId: `${mode === "preview" ? "preview" : "impersonated"}-${targetUser.id}`,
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

/**
 * Secondary server-side preview write guard for route handlers that may be
 * invoked without passing through `src/proxy.ts`.
 */
export async function rejectIfPreviewReadOnly(reqHeaders?: Headers): Promise<NextResponse | null> {
  if (await isPreviewModeActive(reqHeaders)) {
    return NextResponse.json(
      {
        error: "PREVIEW_READ_ONLY",
        message: "Action bloquée en mode prévisualisation (lecture seule).",
      },
      { status: 403 },
    );
  }
  return null;
}
