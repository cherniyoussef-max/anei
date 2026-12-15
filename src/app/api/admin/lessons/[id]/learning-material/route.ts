import { and, count, eq, max } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { hasExactIdSet } from "@/components/admin/AdminCourseStudioUtils";
import { parseLessonTranscript } from "@/lib/lesson-transcript";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { db } from "@/server/db";
import { auditLogs, lessons, lessonFlashcards, lessonQuizQuestions, lessonTranscripts } from "@/server/db/schema";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";

const text = (limit: number) => z.string().trim().min(1).max(limit);
const schema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("transcript"), language: z.enum(["fr", "ar"]), source: z.string().max(72000).nullable() }).strict(),
  z.object({
    kind: z.literal("question"), questionId: z.string().min(1).max(64).optional(),
    promptFr: text(600), promptAr: text(600), explanationFr: text(1200), explanationAr: text(1200),
    options: z.array(z.object({ textFr: text(300), textAr: text(300) }).strict()).min(2).max(6),
    timestampSeconds: z.number().int().min(0).max(86400).nullable().optional(),
    correctIndex: z.number().int().min(0).max(5),
  }).strict(),
  z.object({ kind: z.literal("withdraw-question"), questionId: z.string().min(1).max(64) }).strict(),
  z.object({ kind: z.literal("reorder-questions"), questionIds: z.array(z.string().min(1).max(64)).min(1).max(100) }).strict(),
  z.object({
    kind: z.literal("flashcard"), cardId: z.string().min(1).max(64).optional(),
    conceptFr: text(240), conceptAr: text(240), definitionFr: text(1200), definitionAr: text(1200),
    contextScenarioFr: z.string().trim().max(1200).nullable(),
    contextScenarioAr: z.string().trim().max(1200).nullable(),
  }).strict(),
  z.object({ kind: z.literal("withdraw-flashcard"), cardId: z.string().min(1).max(64) }).strict(),
  z.object({ kind: z.literal("reorder-flashcards"), cardIds: z.array(z.string().min(1).max(64)).min(1).max(100) }).strict(),
]);

type MutationOutcome =
  | { status: 200 }
  | { status: 400; error: "SET_MISMATCH" }
  | { status: 404; error: "NOT_FOUND" }
  | { status: 409; error: "CONFLICT" };

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const session = await getAdminSessionFor("courses.update");
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
  const id = z.string().uuid().safeParse((await params).id);
  const parsed = schema.safeParse(await readLimitedJson(request, 280000).catch(() => null));
  if (!id.success || !parsed.success) {
    return NextResponse.json(
      { error: "INVALID_INPUT", ...(parsed.success ? {} : { issues: parsed.error.flatten() }) },
      { status: 400 },
    );
  }

  const lessonId = id.data;
  const input = parsed.data;
  let cues: ReturnType<typeof parseLessonTranscript> | null = null;
  if (input.kind === "transcript" && input.source !== null) {
    try { cues = parseLessonTranscript(input.source); }
    catch { return NextResponse.json({ error: "INVALID_TRANSCRIPT" }, { status: 400 }); }
  }
  if (input.kind === "question" && input.correctIndex >= input.options.length) {
    return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400 });
  }
  if (input.kind === "reorder-flashcards" && new Set(input.cardIds).size !== input.cardIds.length) {
    return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400 });
  }
  if (input.kind === "reorder-questions" && new Set(input.questionIds).size !== input.questionIds.length) {
    return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400 });
  }

  const outcome = await db.transaction(async (tx): Promise<MutationOutcome> => {
    const [lesson] = await tx.select({ id: lessons.id }).from(lessons).where(eq(lessons.id, lessonId)).for("update");
    if (!lesson) return { status: 404, error: "NOT_FOUND" };
    if (input.kind === "transcript") {
      if (cues) {
        await tx.insert(lessonTranscripts).values({ lessonId, language: input.language, cues }).onConflictDoUpdate({
          target: [lessonTranscripts.lessonId, lessonTranscripts.language], set: { cues },
        });
      } else {
        await tx.delete(lessonTranscripts).where(and(eq(lessonTranscripts.lessonId, lessonId), eq(lessonTranscripts.language, input.language)));
      }
    } else if (input.kind === "reorder-flashcards") {
      const existingCards = await tx
        .select({ id: lessonFlashcards.id })
        .from(lessonFlashcards)
        .where(and(eq(lessonFlashcards.lessonId, lessonId), eq(lessonFlashcards.isDraft, false)));
      if (!hasExactIdSet(existingCards.map((c) => c.id), input.cardIds)) {
        return { status: 400, error: "SET_MISMATCH" };
      }
      for (let i = 0; i < input.cardIds.length; i += 1) {
        await tx
          .update(lessonFlashcards)
          .set({ position: i + 1 })
          .where(and(eq(lessonFlashcards.id, input.cardIds[i]), eq(lessonFlashcards.lessonId, lessonId)));
      }
    } else if (input.kind === "reorder-questions") {
      const existingQuestions = await tx
        .select({ id: lessonQuizQuestions.id })
        .from(lessonQuizQuestions)
        .where(and(eq(lessonQuizQuestions.lessonId, lessonId), eq(lessonQuizQuestions.isDraft, false)));
      if (!hasExactIdSet(existingQuestions.map((q) => q.id), input.questionIds)) {
        return { status: 400, error: "SET_MISMATCH" };
      }
      for (let i = 0; i < input.questionIds.length; i += 1) {
        await tx
          .update(lessonQuizQuestions)
          .set({ position: i + 1 })
          .where(and(eq(lessonQuizQuestions.id, input.questionIds[i]), eq(lessonQuizQuestions.lessonId, lessonId)));
      }
    } else if (input.kind === "flashcard" || input.kind === "withdraw-flashcard") {
      const card = and(eq(lessonFlashcards.lessonId, lessonId), eq(lessonFlashcards.id, input.cardId ?? ""));
      if (input.kind === "withdraw-flashcard") {
        const rows = await tx.update(lessonFlashcards).set({ isDraft: true }).where(card).returning({ id: lessonFlashcards.id });
        if (!rows.length) return { status: 404, error: "NOT_FOUND" };
      } else {
        const fields = {
          conceptFr: input.conceptFr, conceptAr: input.conceptAr,
          definitionFr: input.definitionFr, definitionAr: input.definitionAr,
          contextScenarioFr: input.contextScenarioFr, contextScenarioAr: input.contextScenarioAr, isDraft: false,
        };
        if (input.cardId) {
          const rows = await tx.update(lessonFlashcards).set(fields).where(card).returning({ id: lessonFlashcards.id });
          if (!rows.length) return { status: 404, error: "NOT_FOUND" };
        } else {
          const [{ position }] = await tx.select({ position: max(lessonFlashcards.position) })
            .from(lessonFlashcards).where(eq(lessonFlashcards.lessonId, lessonId));
          const [{ active }] = await tx.select({ active: count() }).from(lessonFlashcards)
            .where(and(eq(lessonFlashcards.lessonId, lessonId), eq(lessonFlashcards.isDraft, false)));
          if (active >= 30) return { status: 409, error: "CONFLICT" };
          await tx.insert(lessonFlashcards).values({ lessonId, ...fields, position: (position ?? 0) + 1 });
        }
      }
    } else if (input.kind === "withdraw-question") {
      const rows = await tx.update(lessonQuizQuestions).set({ isDraft: true })
        .where(and(eq(lessonQuizQuestions.id, input.questionId), eq(lessonQuizQuestions.lessonId, lessonId)))
        .returning({ id: lessonQuizQuestions.id });
      if (!rows.length) return { status: 404, error: "NOT_FOUND" };
    } else {
      const [previous] = input.questionId ? await tx.select().from(lessonQuizQuestions)
        .where(and(eq(lessonQuizQuestions.id, input.questionId), eq(lessonQuizQuestions.lessonId, lessonId))) : [];
      if (input.questionId && !previous) return { status: 404, error: "NOT_FOUND" };
      if (previous && previous.type !== "SINGLE_CHOICE") return { status: 409, error: "CONFLICT" };
      const options = input.options.map((option, index) => ({ ...option, id: previous?.options[index]?.id ?? crypto.randomUUID() }));
      const fields = {
        promptFr: input.promptFr, promptAr: input.promptAr, explanationFr: input.explanationFr,
        explanationAr: input.explanationAr, type: "SINGLE_CHOICE", options,
        correctOptionIds: [options[input.correctIndex].id], timestampSeconds: input.timestampSeconds ?? null, isDraft: false,
      };
      if (previous) {
        await tx.update(lessonQuizQuestions).set(fields).where(eq(lessonQuizQuestions.id, previous.id));
      } else {
        const [{ position }] = await tx.select({ position: max(lessonQuizQuestions.position) })
          .from(lessonQuizQuestions).where(eq(lessonQuizQuestions.lessonId, lessonId));
        if ((position ?? 0) >= 100) return { status: 409, error: "CONFLICT" };
        await tx.insert(lessonQuizQuestions).values({ ...fields, lessonId, position: (position ?? 0) + 1 });
      }
    }
    await tx.insert(auditLogs).values({
      actorUserId: session.user.id, action: `lesson.material.${input.kind}`,
      entityType: "lesson", entityId: lessonId,
    });
    return { status: 200 };
  });

  if (outcome.status === 200) {
    return NextResponse.json({ ok: true }, { status: 200 });
  }
  return NextResponse.json({ error: outcome.error }, { status: outcome.status });
}
