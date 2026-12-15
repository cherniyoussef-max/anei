import { and, eq, max } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { db } from "@/server/db";
import { auditLogs, courseModules, courses } from "@/server/db/schema";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";

const schema = z.object({
  courseId: z.string().uuid(),
  position: z.number().int().min(1).max(1000).optional(),
  titleFr: z.string().trim().min(2).max(180),
  titleAr: z.string().trim().min(2).max(180),
  descriptionFr: z.string().trim().max(2000).default(""),
  descriptionAr: z.string().trim().max(2000).default(""),
}).strict();

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const session = await getAdminSessionFor("courses.update");
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
  const parsed = schema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "INVALID_INPUT", issues: parsed.error.flatten() }, { status: 400 });

  const result = await db.transaction(async (tx) => {
    const [course] = await tx
      .select({ id: courses.id })
      .from(courses)
      .where(eq(courses.id, parsed.data.courseId))
      .for("update");
    if (!course) {
      return { status: 404 as const, error: "COURSE_NOT_FOUND" as const };
    }

    let resolvedPosition = parsed.data.position;
    if (resolvedPosition !== undefined) {
      const [duplicate] = await tx
        .select({ id: courseModules.id })
        .from(courseModules)
        .where(
          and(
            eq(courseModules.courseId, parsed.data.courseId),
            eq(courseModules.position, resolvedPosition),
          ),
        )
        .limit(1);
      if (duplicate) {
        return { status: 409 as const, error: "POSITION_ALREADY_USED" as const };
      }
    } else {
      const [{ maxPos }] = await tx
        .select({ maxPos: max(courseModules.position) })
        .from(courseModules)
        .where(eq(courseModules.courseId, parsed.data.courseId));
      if ((maxPos ?? 0) >= 1000) {
        return { status: 409 as const, error: "POSITION_LIMIT_REACHED" as const };
      }
      resolvedPosition = (maxPos ?? 0) + 1;
    }

    const [created] = await tx
      .insert(courseModules)
      .values({ ...parsed.data, position: resolvedPosition })
      .returning();
    await tx.insert(auditLogs).values({
      actorUserId: session.user.id,
      action: "course_module.create",
      entityType: "course_module",
      entityId: created.id,
      metadata: { courseId: created.courseId },
    });
    return { status: 201 as const, module: created };
  });

  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ module: result.module }, { status: 201 });
}
