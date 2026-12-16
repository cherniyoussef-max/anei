import { count, eq, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { adminStaffRole, auditLogs, user } from "@/server/db/schema";
import { isAdminStaffRole, type AdminStaffRole } from "@/modules/admin/domain/permissions";

const ADMIN_ROLE_TX_LOCK = 615946241;

function dedupeRoles(roles: readonly AdminStaffRole[]): AdminStaffRole[] {
  return [...new Set(roles)].filter(isAdminStaffRole).sort();
}

export type InviteAdminStaffResult =
  | {
      kind: "ok";
      member: { id: string; name: string; email: string; role: "ADMIN"; staffRoles: AdminStaffRole[] };
      roleChanged: boolean;
    }
  | {
      kind:
        | "not_found"
        | "invalid_roles"
        | "preview_account_forbidden"
        | "cannot_demote_self"
        | "last_super_admin";
    };

export async function inviteAdminStaffMember(input: {
  actorUserId: string;
  userId?: string;
  email?: string;
  roles: readonly AdminStaffRole[];
}): Promise<InviteAdminStaffResult> {
  const uniqueRoles = dedupeRoles(input.roles);
  if (uniqueRoles.length === 0) return { kind: "invalid_roles" };

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${ADMIN_ROLE_TX_LOCK})`);

    const normalizedEmail = input.email?.trim().toLowerCase();
    const [target] = await tx
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        isPreviewAccount: user.isPreviewAccount,
      })
      .from(user)
      .where(
        input.userId
          ? eq(user.id, input.userId)
          : sql`lower(${user.email}) = ${normalizedEmail ?? ""}`,
      )
      .limit(1);

    if (!target) return { kind: "not_found" as const };
    if (target.isPreviewAccount) return { kind: "preview_account_forbidden" as const };
    if (target.id === input.actorUserId) return { kind: "cannot_demote_self" as const };

    if (target.role === "SUPER_ADMIN") {
      const [{ value }] = await tx.select({ value: count() }).from(user).where(eq(user.role, "SUPER_ADMIN"));
      if (value <= 1) return { kind: "last_super_admin" as const };
    }

    const beforeRows = await tx
      .select({ role: adminStaffRole.role })
      .from(adminStaffRole)
      .where(eq(adminStaffRole.userId, target.id));
    const beforeRoles = beforeRows.map((r) => r.role).filter(isAdminStaffRole).sort();

    const now = new Date();
    if (target.role !== "ADMIN") {
      await tx.update(user).set({ role: "ADMIN", updatedAt: now }).where(eq(user.id, target.id));
    }

    await tx.delete(adminStaffRole).where(eq(adminStaffRole.userId, target.id));
    await tx.insert(adminStaffRole).values(
      uniqueRoles.map((role) => ({
        userId: target.id,
        role,
        grantedBy: input.actorUserId,
        grantedAt: now,
      })),
    );

    await tx.insert(auditLogs).values({
      actorUserId: input.actorUserId,
      action: "admin.team.invite",
      entityType: "user",
      entityId: target.id,
      metadata: {
        targetEmail: target.email,
        before: { role: target.role, staffRoles: beforeRoles },
        after: { role: "ADMIN", staffRoles: uniqueRoles },
      },
    });

    return {
      kind: "ok" as const,
      member: {
        id: target.id,
        name: target.name,
        email: target.email,
        role: "ADMIN" as const,
        staffRoles: uniqueRoles,
      },
      roleChanged: target.role !== "ADMIN",
    };
  });
}

export type UpdateAdminStaffRolesResult =
  | {
      kind: "ok";
      member: { id: string; name: string; email: string; role: "ADMIN"; staffRoles: AdminStaffRole[] };
    }
  | {
      kind:
        | "not_found"
        | "invalid_roles"
        | "preview_account_forbidden"
        | "cannot_demote_self"
        | "last_super_admin"
        | "super_admin_immutable"
        | "not_staff";
    };

export async function updateAdminStaffRoles(input: {
  actorUserId: string;
  targetUserId: string;
  roles: readonly AdminStaffRole[];
}): Promise<UpdateAdminStaffRolesResult> {
  const uniqueRoles = dedupeRoles(input.roles);
  if (uniqueRoles.length === 0) return { kind: "invalid_roles" };

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${ADMIN_ROLE_TX_LOCK})`);

    const [target] = await tx
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        isPreviewAccount: user.isPreviewAccount,
      })
      .from(user)
      .where(eq(user.id, input.targetUserId))
      .limit(1);

    if (!target) return { kind: "not_found" as const };
    if (target.isPreviewAccount) return { kind: "preview_account_forbidden" as const };
    if (target.id === input.actorUserId) return { kind: "cannot_demote_self" as const };

    if (target.role === "SUPER_ADMIN") {
      const [{ value }] = await tx.select({ value: count() }).from(user).where(eq(user.role, "SUPER_ADMIN"));
      if (value <= 1) return { kind: "last_super_admin" as const };
      return { kind: "super_admin_immutable" as const };
    }

    if (target.role !== "ADMIN") {
      return { kind: "not_staff" as const };
    }

    const beforeRows = await tx
      .select({ role: adminStaffRole.role })
      .from(adminStaffRole)
      .where(eq(adminStaffRole.userId, target.id));
    const beforeRoles = beforeRows.map((r) => r.role).filter(isAdminStaffRole).sort();

    const now = new Date();
    await tx.delete(adminStaffRole).where(eq(adminStaffRole.userId, target.id));
    await tx.insert(adminStaffRole).values(
      uniqueRoles.map((role) => ({
        userId: target.id,
        role,
        grantedBy: input.actorUserId,
        grantedAt: now,
      })),
    );

    await tx.insert(auditLogs).values({
      actorUserId: input.actorUserId,
      action: "admin.team.roles.update",
      entityType: "user",
      entityId: target.id,
      metadata: {
        targetEmail: target.email,
        before: { role: target.role, staffRoles: beforeRoles },
        after: { role: "ADMIN", staffRoles: uniqueRoles },
      },
    });

    return {
      kind: "ok" as const,
      member: {
        id: target.id,
        name: target.name,
        email: target.email,
        role: "ADMIN" as const,
        staffRoles: uniqueRoles,
      },
    };
  });
}

export type RemoveAdminStaffResult =
  | { kind: "ok"; removedUserId: string; roleChanged: boolean }
  | { kind: "not_found" | "cannot_demote_self" | "last_super_admin" | "not_staff" };

export async function removeAdminStaffMember(input: {
  actorUserId: string;
  targetUserId: string;
}): Promise<RemoveAdminStaffResult> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${ADMIN_ROLE_TX_LOCK})`);

    const [target] = await tx
      .select({
        id: user.id,
        email: user.email,
        role: user.role,
      })
      .from(user)
      .where(eq(user.id, input.targetUserId))
      .limit(1);

    if (!target) return { kind: "not_found" as const };
    if (target.id === input.actorUserId) return { kind: "cannot_demote_self" as const };

    if (target.role === "SUPER_ADMIN") {
      const [{ value }] = await tx.select({ value: count() }).from(user).where(eq(user.role, "SUPER_ADMIN"));
      if (value <= 1) return { kind: "last_super_admin" as const };
    }

    if (target.role === "USER") {
      return { kind: "not_staff" as const };
    }

    const beforeRows = await tx
      .select({ role: adminStaffRole.role })
      .from(adminStaffRole)
      .where(eq(adminStaffRole.userId, target.id));
    const beforeRoles = beforeRows.map((r) => r.role).filter(isAdminStaffRole).sort();

    await tx.delete(adminStaffRole).where(eq(adminStaffRole.userId, target.id));
    await tx.update(user).set({ role: "USER", updatedAt: new Date() }).where(eq(user.id, target.id));

    await tx.insert(auditLogs).values({
      actorUserId: input.actorUserId,
      action: "admin.team.remove",
      entityType: "user",
      entityId: target.id,
      metadata: {
        targetEmail: target.email,
        before: { role: target.role, staffRoles: beforeRoles },
        after: { role: "USER", staffRoles: [] },
      },
    });

    return {
      kind: "ok" as const,
      removedUserId: target.id,
      roleChanged: target.role !== "USER",
    };
  });
}
