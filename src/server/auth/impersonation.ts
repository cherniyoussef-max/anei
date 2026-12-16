import "server-only";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { env } from "@/server/env";
import { db } from "@/server/db";
import { auditLogs, personaMembership, user } from "@/server/db/schema";
import { hasAdminPermission } from "@/modules/admin/domain/permissions";
import type { Persona } from "@/modules/personas/domain/permissions";
import { getAdminStaffRolesForUser } from "@/server/queries/admin-staff-roles";
import {
  extractImpersonationCookie,
  IMPERSONATION_COOKIE_NAME,
  IMPERSONATION_TTL_MS,
  signImpersonationToken,
  verifyImpersonationToken,
  type ImpersonationMode,
  type ImpersonationPayload,
} from "@/server/auth/impersonation-token";

export {
  IMPERSONATION_COOKIE_NAME,
  IMPERSONATION_TTL_MS,
  signImpersonationToken,
  verifyImpersonationToken,
  type ImpersonationMode,
  type ImpersonationPayload,
};

/**
 * Returns the active impersonation/preview payload if present, cryptographically valid,
 * the impersonator still holds the required admin role/permission in PostgreSQL,
 * and (in preview mode) the target user is still a flagged preview account.
 */
export async function getImpersonationSession(headersList?: Headers): Promise<ImpersonationPayload | null> {
  let token: string | undefined;

  if (headersList) {
    token = extractImpersonationCookie(headersList.get("cookie"));
  }

  if (!token) {
    try {
      const cookieStore = await cookies();
      token = cookieStore.get(IMPERSONATION_COOKIE_NAME)?.value;
    } catch {
      // Non-request context
    }
  }

  if (!token) return null;

  const payload = verifyImpersonationToken(token);
  if (!payload) return null;

  // Strict enterprise gate: verify impersonator is STILL a valid active admin in live database
  const [impersonator] = await db
    .select({ id: user.id, role: user.role })
    .from(user)
    .where(eq(user.id, payload.impersonatorId))
    .limit(1);

  if (payload.mode === "preview") {
    if (!impersonator) return null;
    const staffRoles =
      impersonator.role === "ADMIN" ? await getAdminStaffRolesForUser(impersonator.id) : [];
    if (!hasAdminPermission(impersonator.role, "personas.preview", staffRoles)) {
      return null;
    }
    const [previewTarget] = await db
      .select({ id: user.id, role: user.role, isPreviewAccount: user.isPreviewAccount })
      .from(user)
      .where(eq(user.id, payload.targetUserId))
      .limit(1);
    if (!previewTarget || !previewTarget.isPreviewAccount || previewTarget.role !== "USER") {
      return null;
    }
    return payload;
  }

  if (!impersonator || impersonator.role !== "SUPER_ADMIN") {
    return null;
  }

  return payload;
}

export async function getImpersonatedTargetUser(targetUserId: string) {
  const [targetUser] = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      role: user.role,
      locale: user.locale,
      profileType: user.profileType,
      isPreviewAccount: user.isPreviewAccount,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    })
    .from(user)
    .where(eq(user.id, targetUserId))
    .limit(1);

  return targetUser ?? null;
}

export async function resolvePreviewTargetForPersona(persona: Persona) {
  const [target] = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      locale: user.locale,
    })
    .from(user)
    .innerJoin(personaMembership, eq(personaMembership.userId, user.id))
    .where(
      and(
        eq(user.isPreviewAccount, true),
        eq(user.role, "USER"),
        eq(personaMembership.persona, persona),
        eq(personaMembership.status, "ACTIVE"),
      ),
    )
    .orderBy(desc(personaMembership.isPrimary), user.createdAt)
    .limit(1);

  return target ?? null;
}

export async function isImpersonationActive(headersList?: Headers): Promise<boolean> {
  const session = await getImpersonationSession(headersList);
  return Boolean(session);
}

export async function isPreviewModeActive(headersList?: Headers): Promise<boolean> {
  const session = await getImpersonationSession(headersList);
  return session?.mode === "preview";
}

export async function getActivePreviewBannerData(): Promise<{
  persona: Persona;
  expiresAt: number;
  initialRemainingMs: number;
} | null> {
  const session = await getImpersonationSession();
  if (!session || session.mode !== "preview" || !session.previewPersona) {
    return null;
  }
  return {
    persona: session.previewPersona,
    expiresAt: session.expiresAt,
    initialRemainingMs: Math.max(0, session.expiresAt - Date.now()),
  };
}

export function setImpersonationCookie(response: NextResponse, token: string, expiresAt: Date) {
  response.cookies.set({
    name: IMPERSONATION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
    maxAge: Math.floor(IMPERSONATION_TTL_MS / 1000),
  });
}

export function clearImpersonationCookie(response: NextResponse) {
  response.cookies.set({
    name: IMPERSONATION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: new Date(0),
    maxAge: 0,
  });
}

export async function recordImpersonationAudit(
  adminId: string,
  targetUserId: string,
  action: "start" | "stop",
  metadata?: Record<string, unknown>,
) {
  try {
    await db.insert(auditLogs).values({
      actorUserId: adminId,
      action: action === "start" ? "user.impersonate.start" : "user.impersonate.stop",
      entityType: "user",
      entityId: targetUserId,
      metadata: metadata || {},
    });
  } catch {
    // Audit logging is non-blocking
  }
}

export async function recordViewAsAudit(
  adminId: string,
  action: "view_as.start" | "view_as.exit",
  targetUserId: string,
  metadata?: Record<string, unknown>,
) {
  try {
    await db.insert(auditLogs).values({
      actorUserId: adminId,
      action,
      entityType: "user",
      entityId: targetUserId,
      metadata: metadata || {},
    });
  } catch {
    // Audit logging is non-blocking
  }
}
