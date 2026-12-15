import { and, eq, inArray, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { db } from "@/server/db";
import { auditLogs, courseModules, courses, lessons } from "@/server/db/schema";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";

const schema = z
  .object({
    courseId: z.string().uuid(),
    items: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            moduleId: z.string().uuid().nullable().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(1000),
  })
  .strict();

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }
  const session = await getAdminSessionFor("courses.update");
  if (!session) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const parsed = schema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { courseId, items } = parsed.data;
  const uniqueIds = new Set(items.map((item) => item.id));
  if (uniqueIds.size !== items.length) {
    return NextResponse.json({ error: "DUPLICATE_LESSON_IDS" }, { status: 400 });
  }

  const [course] = await db
    .select({ id: courses.id })
    .from(courses)
    .where(eq(courses.id, courseId))
    .limit(1);
  if (!course) {
    return NextResponse.json({ error: "COURSE_NOT_FOUND" }, { status: 404 });
  }

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${courseId}, 0))`);
    const existingLessons = await tx
      .select({ id: lessons.id })
      .from(lessons)
      .where(eq(lessons.courseId, courseId));

    const existingSet = new Set(existingLessons.map((row) => row.id));
    if (
      existingSet.size !== items.length ||
      items.some((item) => !existingSet.has(item.id))
    ) {
      return { error: "LESSON_SET_MISMATCH" as const };
    }

    const moduleIdsToCheck = Array.from(
      new Set(items.map((item) => item.moduleId).filter((m): m is string => Boolean(m))),
    );
    if (moduleIdsToCheck.length > 0) {
      const validModules = await tx
        .select({ id: courseModules.id })
        .from(courseModules)
        .where(
          and(
            eq(courseModules.courseId, courseId),
            inArray(courseModules.id, moduleIdsToCheck),
          ),
        );
      if (validModules.length !== moduleIdsToCheck.length) {
        return { error: "MODULE_NOT_FOUND" as const };
      }
    }

    const TEMP_OFFSET = 1_000_000;
    for (let i = 0; i < items.length; i += 1) {
      await tx
        .update(lessons)
        .set({ position: TEMP_OFFSET + i + 1 })
        .where(and(eq(lessons.id, items[i].id), eq(lessons.courseId, courseId)));
    }
    for (let i = 0; i < items.length; i += 1) {
      const patch: { position: number; moduleId?: string | null } = { position: i + 1 };
      if (items[i].moduleId !== undefined) {
        patch.moduleId = items[i].moduleId;
      }
      await tx
        .update(lessons)
        .set(patch)
        .where(and(eq(lessons.id, items[i].id), eq(lessons.courseId, courseId)));
    }

    await tx.insert(auditLogs).values({
      actorUserId: session.user.id,
      action: "lesson.reorder",
      entityType: "course",
      entityId: courseId,
      metadata: { count: items.length },
    });

    return { ok: true as const };
  });

  if ("error" in result) {
    const status = result.error === "MODULE_NOT_FOUND" ? 404 : 400;
    return NextResponse.json({ error: result.error }, { status });
  }

  return NextResponse.json({ ok: true });
}
