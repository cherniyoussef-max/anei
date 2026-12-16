import { and, asc, desc, eq, ilike, inArray, or } from "drizzle-orm";
import { db } from "@/server/db";
import { adminStaffRole, user } from "@/server/db/schema";
import { isAdminStaffRole, type AdminStaffRole } from "@/modules/admin/domain/permissions";

export interface AdminTeamMember {
  id: string;
  name: string;
  email: string;
  role: "ADMIN" | "SUPER_ADMIN";
  staffRoles: AdminStaffRole[];
  createdAt: Date;
  lastGrantedAt: Date | null;
}

export interface AdminTeamCandidate {
  id: string;
  name: string;
  email: string;
  locale: string;
  emailVerified: boolean;
  createdAt: Date;
}

function escapeIlikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function listAdminTeamMembers(): Promise<AdminTeamMember[]> {
  const [members, roleRows] = await Promise.all([
    db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
      })
      .from(user)
      .where(inArray(user.role, ["ADMIN", "SUPER_ADMIN"]))
      .orderBy(desc(user.role), asc(user.name), asc(user.id)),
    db
      .select({
        userId: adminStaffRole.userId,
        role: adminStaffRole.role,
        grantedAt: adminStaffRole.grantedAt,
      })
      .from(adminStaffRole)
      .orderBy(asc(adminStaffRole.role)),
  ]);

  const rolesByUser = new Map<string, { roles: AdminStaffRole[]; lastGrantedAt: Date | null }>();
  for (const row of roleRows) {
    if (!isAdminStaffRole(row.role)) continue;
    const current = rolesByUser.get(row.userId) ?? { roles: [], lastGrantedAt: null };
    current.roles.push(row.role);
    if (!current.lastGrantedAt || row.grantedAt > current.lastGrantedAt) {
      current.lastGrantedAt = row.grantedAt;
    }
    rolesByUser.set(row.userId, current);
  }

  return members.map((member) => {
    const entry = rolesByUser.get(member.id);
    return {
      id: member.id,
      name: member.name,
      email: member.email,
      role: member.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : "ADMIN",
      staffRoles: member.role === "SUPER_ADMIN" ? [] : (entry?.roles ?? []),
      createdAt: member.createdAt,
      lastGrantedAt: member.role === "SUPER_ADMIN" ? null : (entry?.lastGrantedAt ?? null),
    };
  });
}

export async function searchInvitableUsers(query: string, limit = 12): Promise<AdminTeamCandidate[]> {
  const trimmed = query.trim().slice(0, 120);
  const safeLimit = Math.max(1, Math.min(25, Math.trunc(limit)));
  const escaped = trimmed ? `%${escapeIlikePattern(trimmed)}%` : null;

  return db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      locale: user.locale,
      emailVerified: user.emailVerified,
      createdAt: user.createdAt,
    })
    .from(user)
    .where(
      and(
        eq(user.role, "USER"),
        eq(user.isPreviewAccount, false),
        escaped ? or(ilike(user.name, escaped), ilike(user.email, escaped)) : undefined,
      ),
    )
    .orderBy(asc(user.name), asc(user.email))
    .limit(safeLimit);
}
