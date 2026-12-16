import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { adminStaffRoles } from "@/modules/admin/domain/permissions";
import { listAdminTeamMembers, searchInvitableUsers } from "@/modules/admin/queries/admin-team";
import { adminMutationRateLimit, getSuperAdminSession } from "@/server/auth/admin";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { revokeUserSessions } from "@/server/auth/session";
import { isSudoModeActive } from "@/server/auth/sudo";
import { invalidateAdminUserCaches } from "@/server/cache/admin-users";
import { logger } from "@/server/security/logger";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { inviteAdminStaffMember } from "@/server/services/admin-team";

const noStore = { "Cache-Control": "private, no-store" } as const;

const inviteSchema = z
  .object({
    userId: z.string().uuid().optional(),
    email: z.string().trim().email().max(254).optional(),
    roles: z.array(z.enum(adminStaffRoles)).min(1).max(adminStaffRoles.length),
  })
  .strict()
  .refine((data) => Boolean(data.userId) !== Boolean(data.email), {
    message: "Provide either userId or email",
  });

export async function GET(request: Request) {
  const session = await getSuperAdminSession();
  if (!session) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore });
  }

  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q")?.trim() ?? "";

  const [members, candidates] = await Promise.all([
    listAdminTeamMembers(),
    q.length > 0 ? searchInvitableUsers(q) : Promise.resolve([]),
  ]);

  return NextResponse.json({ ok: true, members, candidates }, { headers: noStore });
}

export async function POST(request: Request) {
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

  const rawBody = await readLimitedJson(request).catch(() => null);
  const parsed = inviteSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400, headers: noStore });
  }

  const result = await inviteAdminStaffMember({
    actorUserId: session.user.id,
    userId: parsed.data.userId,
    email: parsed.data.email,
    roles: parsed.data.roles,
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
    }
  }

  if (result.roleChanged) {
    try {
      await revokeUserSessions(result.member.id);
    } catch (error) {
      logger.error("admin.team_invite_session_revocation_failed", {
        userId: result.member.id,
        error: String(error),
      });
    }
  }
  await invalidateAdminUserCaches(result.member.id);

  return NextResponse.json({ ok: true, member: result.member }, { status: 201, headers: noStore });
}
