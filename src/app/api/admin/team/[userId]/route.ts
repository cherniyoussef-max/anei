import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { adminStaffRoles } from "@/modules/admin/domain/permissions";
import { adminMutationRateLimit, getSuperAdminSession } from "@/server/auth/admin";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { revokeUserSessions } from "@/server/auth/session";
import { isSudoModeActive } from "@/server/auth/sudo";
import { invalidateAdminUserCaches } from "@/server/cache/admin-users";
import { logger } from "@/server/security/logger";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { removeAdminStaffMember, updateAdminStaffRoles } from "@/server/services/admin-team";

const noStore = { "Cache-Control": "private, no-store" } as const;

const idSchema = z.string().uuid();
const updateSchema = z
  .object({
    roles: z.array(z.enum(adminStaffRoles)).min(1).max(adminStaffRoles.length),
  })
  .strict();

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403, headers: noStore });
  }

  const session = await getSuperAdminSession();
  if (!session || (await isImpersonationActive(await headers()))) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore });
  }

  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { ...noStore, "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const sudoActive = await isSudoModeActive(request, session.user.id);
  if (!sudoActive) {
    return NextResponse.json(
      {
        error: "SUDO_REQUIRED",
        message: "Mode Sudo requis : veuillez confirmer votre mot de passe administrateur.",
      },
      { status: 403, headers: noStore },
    );
  }

  const parsedId = idSchema.safeParse((await params).userId);
  const parsedBody = updateSchema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsedId.success || !parsedBody.success) {
    return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400, headers: noStore });
  }

  const result = await updateAdminStaffRoles({
    actorUserId: session.user.id,
    targetUserId: parsedId.data,
    roles: parsedBody.data.roles,
  });

  if (result.kind !== "ok") {
    switch (result.kind) {
      case "not_found":
        return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404, headers: noStore });
      case "invalid_roles":
        return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400, headers: noStore });
      case "cannot_demote_self":
        return NextResponse.json({ error: "CANNOT_DEMOTE_SELF" }, { status: 409, headers: noStore });
      case "last_super_admin":
        return NextResponse.json({ error: "LAST_SUPER_ADMIN" }, { status: 409, headers: noStore });
      case "preview_account_forbidden":
        return NextResponse.json({ error: "PREVIEW_ACCOUNT_FORBIDDEN" }, { status: 409, headers: noStore });
      case "super_admin_immutable":
        return NextResponse.json({ error: "SUPER_ADMIN_IMMUTABLE" }, { status: 409, headers: noStore });
      case "not_staff":
        return NextResponse.json({ error: "NOT_ADMIN_STAFF" }, { status: 409, headers: noStore });
    }
  }

  await invalidateAdminUserCaches(result.member.id);
  return NextResponse.json({ ok: true, member: result.member }, { headers: noStore });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403, headers: noStore });
  }

  const session = await getSuperAdminSession();
  if (!session || (await isImpersonationActive(await headers()))) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore });
  }

  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { ...noStore, "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const sudoActive = await isSudoModeActive(request, session.user.id);
  if (!sudoActive) {
    return NextResponse.json(
      {
        error: "SUDO_REQUIRED",
        message: "Mode Sudo requis : veuillez confirmer votre mot de passe administrateur.",
      },
      { status: 403, headers: noStore },
    );
  }

  const parsedId = idSchema.safeParse((await params).userId);
  if (!parsedId.success) {
    return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400, headers: noStore });
  }

  const result = await removeAdminStaffMember({
    actorUserId: session.user.id,
    targetUserId: parsedId.data,
  });

  if (result.kind !== "ok") {
    switch (result.kind) {
      case "not_found":
        return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404, headers: noStore });
      case "cannot_demote_self":
        return NextResponse.json({ error: "CANNOT_DEMOTE_SELF" }, { status: 409, headers: noStore });
      case "last_super_admin":
        return NextResponse.json({ error: "LAST_SUPER_ADMIN" }, { status: 409, headers: noStore });
      case "not_staff":
        return NextResponse.json({ error: "NOT_ADMIN_STAFF" }, { status: 409, headers: noStore });
    }
  }

  if (result.roleChanged) {
    try {
      await revokeUserSessions(result.removedUserId);
    } catch (error) {
      logger.error("admin.team_remove_session_revocation_failed", {
        userId: result.removedUserId,
        error: String(error),
      });
    }
  }
  await invalidateAdminUserCaches(result.removedUserId);

  return NextResponse.json({ ok: true, removedUserId: result.removedUserId }, { headers: noStore });
}
