import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { getLLMProvider } from "@/server/ai/llm-provider";
import { checkAndConsumeAiQuota, recordAiUsageLog } from "@/server/ai/meter";
import { db } from "@/server/db";
import { auditLogs, lessons, lessonTranscripts } from "@/server/db/schema";
import { env } from "@/server/env";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import {
  draftMaterialsFromTranscriptCues,
  type DraftFlashcardProposal,
  type DraftQuestionProposal,
} from "@/components/admin/AdminCourseStudioUtils";

const requestSchema = z
  .object({
    target: z.enum(["flashcards", "quiz", "both"]).default("both"),
  })
  .strict();

const llmFlashcardSchema = z.object({
  conceptFr: z.string().trim().min(1).max(240),
  conceptAr: z.string().trim().min(1).max(240),
  definitionFr: z.string().trim().min(1).max(1200),
  definitionAr: z.string().trim().min(1).max(1200),
  contextScenarioFr: z.string().trim().max(1200).nullable().optional(),
  contextScenarioAr: z.string().trim().max(1200).nullable().optional(),
});

const llmQuestionSchema = z.object({
  promptFr: z.string().trim().min(1).max(600),
  promptAr: z.string().trim().min(1).max(600),
  explanationFr: z.string().trim().min(1).max(1200),
  explanationAr: z.string().trim().min(1).max(1200),
  options: z.array(z.object({ textFr: z.string().trim().min(1).max(300), textAr: z.string().trim().min(1).max(300) })).min(2).max(4),
  correctIndex: z.number().int().min(0).max(3),
  timestampSeconds: z.number().int().min(0).max(86400).nullable().optional(),
});

const llmOutputSchema = z.object({
  flashcards: z.array(llmFlashcardSchema).max(5).optional(),
  questions: z.array(llmQuestionSchema).max(5).optional(),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!env.ENABLE_AI) {
    return NextResponse.json({ error: "AI_DISABLED" }, { status: 403 });
  }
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

  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  }

  const rawBody = await readLimitedJson(request, 8192).catch(() => ({}));
  const parsed = requestSchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_INPUT", issues: parsed.error.flatten() }, { status: 400 });
  }

  const lessonId = id.data;
  const [lesson] = await db
    .select({ id: lessons.id, titleFr: lessons.titleFr, titleAr: lessons.titleAr })
    .from(lessons)
    .where(eq(lessons.id, lessonId))
    .limit(1);
  if (!lesson) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const transcripts = await db
    .select({ language: lessonTranscripts.language, cues: lessonTranscripts.cues })
    .from(lessonTranscripts)
    .where(eq(lessonTranscripts.lessonId, lessonId));

  const cuesFr = transcripts.find((t) => t.language === "fr")?.cues ?? [];
  const cuesAr = transcripts.find((t) => t.language === "ar")?.cues ?? [];
  if (!cuesFr.length && !cuesAr.length) {
    return NextResponse.json({ error: "TRANSCRIPT_REQUIRED" }, { status: 409 });
  }

  const quota = await checkAndConsumeAiQuota({
    audience: "TEACHER",
    userId: session.user.id,
    estimatedTokens: 1200,
  });
  if (!quota.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(quota.retryAfterSeconds ?? 60) } },
    );
  }

  const deterministic = draftMaterialsFromTranscriptCues(cuesFr, cuesAr);
  let flashcards: DraftFlashcardProposal[] = deterministic.flashcards;
  let questions: DraftQuestionProposal[] = deterministic.questions;

  const provider = getLLMProvider();
  const startMs = Date.now();
  let success = true;
  let inputTokens = 50;
  let outputTokens = 120;

  if (provider.name !== "test" && env.NODE_ENV !== "test") {
    try {
      const snippetFr = cuesFr.slice(0, 30).map((c) => `[${Math.floor(c.start)}s] ${c.text}`).join("\n");
      const snippetAr = cuesAr.slice(0, 30).map((c) => `[${Math.floor(c.start)}s] ${c.text}`).join("\n");
      const output = await provider.chat({
        userId: session.user.id,
        locale: "fr",
        messages: [
          {
            role: "system",
            content:
              "You draft bilingual French/Arabic educational flashcards and single-choice quiz questions strictly from the provided lesson transcript. Return ONLY valid JSON matching { flashcards: [...], questions: [...] }.",
          },
          {
            role: "user",
            content: `Lesson: ${lesson.titleFr} / ${lesson.titleAr}\nTarget: ${parsed.data.target}\nFR transcript:\n${snippetFr}\nAR transcript:\n${snippetAr}`,
          },
        ],
      });
      inputTokens = output.usage?.inputTokens ?? 200;
      outputTokens = output.usage?.outputTokens ?? 300;
      const jsonMatch = output.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsedLlm = llmOutputSchema.safeParse(JSON.parse(jsonMatch[0]));
        if (parsedLlm.success) {
          if (parsedLlm.data.flashcards?.length) {
            flashcards = parsedLlm.data.flashcards.map((card) => ({
              ...card,
              contextScenarioFr: card.contextScenarioFr ?? null,
              contextScenarioAr: card.contextScenarioAr ?? null,
            }));
          }
          if (parsedLlm.data.questions?.length) {
            questions = parsedLlm.data.questions.map((q) => ({
              ...q,
              correctIndex: Math.min(q.correctIndex, q.options.length - 1),
              timestampSeconds: q.timestampSeconds ?? null,
            }));
          }
        }
      }
    } catch {
      success = false;
      // Fall back safely to deterministic transcript draft
    }
  }

  await recordAiUsageLog({
    userId: session.user.id,
    provider: provider.name,
    inputTokens,
    outputTokens,
    durationMs: Date.now() - startMs,
    success,
  });

  await db.insert(auditLogs).values({
    actorUserId: session.user.id,
    action: "lesson.material.ai_draft",
    entityType: "lesson",
    entityId: lessonId,
    metadata: { provider: provider.name, target: parsed.data.target },
  });

  return NextResponse.json({
    draft: true,
    provider: provider.name,
    flashcards: parsed.data.target === "quiz" ? [] : flashcards,
    questions: parsed.data.target === "flashcards" ? [] : questions,
  });
}
