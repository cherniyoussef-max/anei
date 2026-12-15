import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSessionFor, adminMutationRateLimit } from "@/server/auth/admin";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { db } from "@/server/db";
import { auditLogs, lessons, videoCheckpoint } from "@/server/db/schema";
import { deleteCheckpoint } from "@/server/services/video-checkpoints";

const idSchema = z.string().uuid();
const optionSchema = z.object({
  id: z.string().min(1).max(40),
  textFr: z.string().min(1).max(280),
  textAr: z.string().min(1).max(280),
});
const patchSchema = z
  .object({
    triggerSeconds: z.number().int().min(0).max(86400).optional(),
    kind: z.enum(["REFLECTION", "QUIZ"]).optional(),
    promptFr: z.string().trim().min(3).max(500).optional(),
    promptAr: z.string().trim().min(3).max(500).optional(),
    options: z.array(optionSchema).min(2).max(6).optional(),
    correctOptionId: z.string().min(1).max(40).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "At least one field is required");

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string; checkpointId: string }> },
) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const session = await getAdminSessionFor("courses.update");
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });

  const { id: rawLessonId, checkpointId: rawCheckpointId } = await params;
  const lessonId = idSchema.safeParse(rawLessonId);
  const checkpointId = idSchema.safeParse(rawCheckpointId);
  if (!lessonId.success || !checkpointId.success) {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }

  const parsed = patchSchema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_INPUT", issues: parsed.error.flatten() }, { status: 400 });
  }

  const [existing] = await db
    .select()
    .from(videoCheckpoint)
    .where(and(eq(videoCheckpoint.id, checkpointId.data), eq(videoCheckpoint.lessonId, lessonId.data)))
    .limit(1);
  if (!existing) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  if (parsed.data.triggerSeconds !== undefined) {
    const [lesson] = await db
      .select({ durationSeconds: lessons.durationSeconds })
      .from(lessons)
      .where(eq(lessons.id, lessonId.data))
      .limit(1);
    if (lesson && lesson.durationSeconds > 0 && parsed.data.triggerSeconds > lesson.durationSeconds) {
      return NextResponse.json({ error: "TRIGGER_AFTER_END" }, { status: 400 });
    }
  }

  const nextKind = parsed.data.kind ?? existing.kind;
  const nextOptions = nextKind === "QUIZ" ? (parsed.data.options ?? existing.options ?? []) : null;
  const nextCorrect = nextKind === "QUIZ" ? (parsed.data.correctOptionId ?? existing.correctOptionId) : null;
  if (nextKind === "QUIZ") {
    if (!nextOptions || nextOptions.length < 2 || !nextCorrect || !nextOptions.some((o) => o.id === nextCorrect)) {
      return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400 });
    }
  }

  const [updated] = await db
    .update(videoCheckpoint)
    .set({
      ...parsed.data,
      kind: nextKind,
      options: nextOptions,
      correctOptionId: nextCorrect,
      updatedAt: new Date(),
    })
    .where(and(eq(videoCheckpoint.id, checkpointId.data), eq(videoCheckpoint.lessonId, lessonId.data)))
    .returning();

  await db.insert(auditLogs).values({
    actorUserId: session.user.id,
    action: "admin.lesson.checkpoint.update",
    entityType: "video_checkpoint",
    entityId: checkpointId.data,
    metadata: { lessonId: lessonId.data },
  });

  return NextResponse.json({ checkpoint: updated });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string; checkpointId: string }> }) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const session = await getAdminSessionFor("courses.update");
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
  const checkpointId = idSchema.safeParse((await params).checkpointId);
  if (!checkpointId.success) return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  const deleted = await deleteCheckpoint(checkpointId.data);
  if (!deleted) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  await db.insert(auditLogs).values({ actorUserId: session.user.id, action: "admin.lesson.checkpoint.delete", entityType: "video_checkpoint", entityId: checkpointId.data });
  return NextResponse.json({ ok: true });
}
