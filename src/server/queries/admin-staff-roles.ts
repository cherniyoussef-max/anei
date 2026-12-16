import { cache } from "react";
import { asc, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { adminStaffRole } from "@/server/db/schema";
import { isAdminStaffRole, type AdminStaffRole } from "@/modules/admin/domain/permissions";

// React-cache-deduped per request: multiple authorization checks within the
// same render pass or API request hit PostgreSQL at most once per user.
export const getAdminStaffRolesForUser = cache(async (userId: string): Promise<AdminStaffRole[]> => {
  if (!userId) return [];
  const rows = await db
    .select({ role: adminStaffRole.role })
    .from(adminStaffRole)
    .where(eq(adminStaffRole.userId, userId))
    .orderBy(asc(adminStaffRole.role));

  return rows.map((row) => row.role).filter(isAdminStaffRole);
});
