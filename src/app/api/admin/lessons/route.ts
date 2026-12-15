import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/server/db";
import { auditLogs, courseModules, courses, lessons } from "@/server/db/schema";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { and, eq, max } from "drizzle-orm";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { lessonMediaReferenceSchema, mediaProviderSchema, resolveMediaRef, InvalidLessonMediaError } from "@/server/services/lesson-media";
import { findReadyVideoAssetInTx, linkLessonVideoAssetInTx } from "@/server/media/cloudflare-stream";

const mediaReference = lessonMediaReferenceSchema;
const schema = z.object({
  courseId: z.string().uuid(),
  moduleId: z.string().uuid().nullable().optional(),
  position: z.number().int().min(1).max(1000).optional(),
  titleFr: z.string().trim().min(2).max(180),
  titleAr: z.string().trim().min(2).max(180),
  descriptionFr: z.string().max(3000).default(""),
  descriptionAr: z.string().max(3000).default(""),
  durationSeconds: z.number().int().min(0).max(86400).default(0),
  videoUrl: mediaReference.nullable().optional(),
  documentUrl: mediaReference.nullable().optional(),
  preview: z.boolean().default(false),
  mediaProvider: mediaProviderSchema.default("internal"),
  mediaRef: z.string().min(1).max(2048).nullable().optional(),
});

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const session = await getAdminSessionFor("courses.update");
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
  const parsed = schema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "INVALID_INPUT", issues: parsed.error.flatten() }, { status: 400 });
  const course = await db.query.courses.findFirst({ where: eq(courses.id, parsed.data.courseId) });
  if (!course) return NextResponse.json({ error: "COURSE_NOT_FOUND" }, { status: 404 });
  if (parsed.data.moduleId) {
    const [module] = await db.select({ id: courseModules.id }).from(courseModules).where(and(eq(courseModules.id, parsed.data.moduleId), eq(courseModules.courseId, parsed.data.courseId))).limit(1);
    if (!module) return NextResponse.json({ error: "MODULE_NOT_FOUND" }, { status: 404 });
  }
  let mediaRef: string | null;
  try {
    mediaRef = resolveMediaRef(parsed.data.mediaProvider, parsed.data.mediaRef, parsed.data.preview);
  } catch (error) {
    return NextResponse.json({ error: error instanceof InvalidLessonMediaError ? error.message : "INVALID_MEDIA" }, { status: 400 });
  }
  const outcome = await db.transaction(async (tx) => {
    // Serialize position assignment across concurrent lesson creates for the same course.
    const [lockedCourse] = await tx
      .select({ id: courses.id })
      .from(courses)
      .where(eq(courses.id, parsed.data.courseId))
      .for("update");
    if (!lockedCourse) {
      return { status: 404 as const, error: "COURSE_NOT_FOUND" as const };
    }

    const matchedAsset = await findReadyVideoAssetInTx(tx, {
      adminId: session.user.id,
      mediaProvider: parsed.data.mediaProvider,
      videoUrl: parsed.data.videoUrl,
      mediaRef,
    });
    const trustedDuration =
      matchedAsset && matchedAsset.durationSeconds > 0
        ? matchedAsset.durationSeconds
        : parsed.data.durationSeconds;

    let resolvedPosition = parsed.data.position;
    if (resolvedPosition !== undefined) {
      const [duplicate] = await tx
        .select({ id: lessons.id })
        .from(lessons)
        .where(and(eq(lessons.courseId, parsed.data.courseId), eq(lessons.position, resolvedPosition)))
        .limit(1);
      if (duplicate) {
        return { status: 409 as const, error: "POSITION_ALREADY_USED" as const };
      }
    } else {
      const [{ maxPos }] = await tx
        .select({ maxPos: max(lessons.position) })
        .from(lessons)
        .where(eq(lessons.courseId, parsed.data.courseId));
      if ((maxPos ?? 0) >= 1000) {
        return { status: 409 as const, error: "POSITION_LIMIT_REACHED" as const };
      }
      resolvedPosition = (maxPos ?? 0) + 1;
    }

    const [created] = await tx
      .insert(lessons)
      .values({ ...parsed.data, position: resolvedPosition, mediaRef, durationSeconds: trustedDuration })
      .returning();
    await linkLessonVideoAssetInTx(tx, {
      lessonId: created.id,
      courseId: created.courseId,
      matchedAssetId: matchedAsset?.id ?? null,
      unlinkPrevious: false,
    });
    await tx.insert(auditLogs).values({
      actorUserId: session.user.id,
      action: "lesson.create",
      entityType: "lesson",
      entityId: created.id,
      metadata: { courseId: created.courseId },
    });
    return { status: 201 as const, lesson: created };
  });

  if ("error" in outcome) {
    return NextResponse.json({ error: outcome.error }, { status: outcome.status });
  }
  return NextResponse.json({ lesson: outcome.lesson }, { status: 201 });
}
