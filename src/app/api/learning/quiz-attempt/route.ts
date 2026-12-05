import { NextResponse } from "next/server";
import { z } from "zod";
import crypto from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/server/db";
import {
  enrollments,
  lessons,
  lessonQuizQuestions,
  learnerQuizAttempts,
  lessonFlashcards,
  learnerFlashcardReviews,
} from "@/server/db/schema";
import { getSession } from "@/server/auth/session";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { readLimitedJson } from "@/server/security/request-body";

const quizAttemptSchema = z.object({
  lessonId: z.string().min(1).max(64),
  responses: z.record(z.string().min(1).max(64), z.array(z.string().min(1).max(64)).min(1).max(20))
    .refine(value => Object.keys(value).length <= 100),

});

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const rate = await consumeRateLimit(`quiz-attempt:${session.user.id}`, 30, 60);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      }
    );
  }

  const body = await readLimitedJson(request).catch(() => null);
  const parsed = quizAttemptSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_INPUT", details: parsed.error.issues }, { status: 400 });
  }

  const { lessonId, responses } = parsed.data;

  const [enrollment] = await db.select({ id: enrollments.id }).from(enrollments)
    .innerJoin(lessons, eq(lessons.courseId, enrollments.courseId))
    .where(and(eq(lessons.id, lessonId), eq(enrollments.userId, session.user.id),
      inArray(enrollments.status, ["active", "completed"]))).limit(1);
  if (!enrollment) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  // Only published practice questions participate in scoring.
  const questions = await db
    .select({
      id: lessonQuizQuestions.id,
      options: lessonQuizQuestions.options,
      type: lessonQuizQuestions.type,
      correctOptionIds: lessonQuizQuestions.correctOptionIds,
      explanationFr: lessonQuizQuestions.explanationFr,
      explanationAr: lessonQuizQuestions.explanationAr,
      position: lessonQuizQuestions.position,
    })
    .from(lessonQuizQuestions)
    .where(and(eq(lessonQuizQuestions.lessonId, lessonId), eq(lessonQuizQuestions.isDraft, false)))
    .orderBy(asc(lessonQuizQuestions.position));

  if (!questions.length) {
    return NextResponse.json({ error: "NO_QUESTIONS_FOUND" }, { status: 404 });
  }

  if (Object.keys(responses).length !== questions.length || questions.some(question => {
    const selected = responses[question.id];
    return !selected || new Set(selected).size !== selected.length
      || (question.type !== "MULTIPLE_CHOICE" && selected.length !== 1)
      || selected.some(id => !question.options.some(option => option.id === id));
  })) return NextResponse.json({ error: "INVALID_ANSWERS" }, { status: 400 });

  let correctCount = 0;
  const missedQuestionIds: string[] = [];
  const questionResults: Record<
    string,
    { isCorrect: boolean; correctOptionIds: string[]; explanationFr: string; explanationAr: string }
  > = {};

  const structuredAnswers: Array<{ questionId: string; selectedOptionIds: string[]; correct: boolean }> = [];

  for (const q of questions) {
    const userSelected = responses[q.id] ?? [];
    const correctIds = q.correctOptionIds ?? [];

    const isMatch =
      userSelected.length === correctIds.length &&
      userSelected.every((id) => correctIds.includes(id));

    if (isMatch) {
      correctCount += 1;
    } else {
      missedQuestionIds.push(q.id);
    }

    structuredAnswers.push({
      questionId: q.id,
      selectedOptionIds: userSelected,
      correct: isMatch,
    });

    questionResults[q.id] = {
      isCorrect: isMatch,
      correctOptionIds: correctIds,
      explanationFr: q.explanationFr,
      explanationAr: q.explanationAr,
    };
  }

  const totalQuestions = questions.length;
  const scorePercentage = Math.round((correctCount / totalQuestions) * 100);
  const passed = scorePercentage >= 80;

  // Insert quiz attempt record
  const attemptId = crypto.randomUUID();
  const addedToReviewQueueCount = await db.transaction(async (tx) => {
    await tx.insert(learnerQuizAttempts).values({
    id: attemptId,
    userId: session.user.id,
    lessonId,
    scorePercentage,
    passed,
    answers: structuredAnswers,
    completedAt: new Date(),
  });

    if (!missedQuestionIds.length) return 0;
    const flashcards = await tx.select({ id: lessonFlashcards.id }).from(lessonFlashcards)
      .where(and(eq(lessonFlashcards.lessonId, lessonId), eq(lessonFlashcards.isDraft, false)));
    if (!flashcards.length) return 0;
    const tomorrow = new Date();
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const scheduled = await tx.insert(learnerFlashcardReviews).values(
      flashcards.map(card => ({ userId: session.user.id, cardId: card.id, nextReviewDate: tomorrow })),
    ).onConflictDoNothing({ target: [learnerFlashcardReviews.userId, learnerFlashcardReviews.cardId] })
      .returning({ id: learnerFlashcardReviews.id });
    return scheduled.length;
  });

  return NextResponse.json({
    attemptId,
    scorePercentage,
    passed,
    correctCount,
    totalQuestions,
    questionResults,
    addedToReviewQueueCount,
  });
}
