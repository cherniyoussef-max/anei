import { z } from "zod";
import { getAdminSessionFor, adminMutationRateLimit } from "@/server/auth/admin";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import {
  ingestDocument,
  KnowledgeValidationError,
  StaleDocumentRebuildError,
} from "@/server/ai/ingestion";
import { env } from "@/server/env";

const ingestRequestSchema = z
  .object({
    sourceType: z.string().trim().min(1).max(80),
    sourceId: z.string().trim().max(200).optional(),
    title: z.string().trim().min(1).max(300),
    visibility: z.enum(["PUBLIC", "TEACHER", "PLATFORM", "ORGANIZATION", "PRIVATE"]),
    language: z.enum(["fr", "ar"]).optional(),
    content: z.string().trim().min(1).max(500_000),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export async function POST(request: Request): Promise<Response> {
  if (!env.ENABLE_AI) {
    return new Response(JSON.stringify({ error: "AI feature is disabled" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!isTrustedMutation(request)) {
    return new Response(JSON.stringify({ error: "Untrusted origin" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  const adminSession = await getAdminSessionFor("ai.knowledge.manage");
  if (!adminSession) {
    return new Response(JSON.stringify({ error: "Admin authentication required" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const rate = await adminMutationRateLimit(adminSession.user.id);
  if (!rate.allowed) {
    return new Response(JSON.stringify({ error: "Too many requests" }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": String(rate.retryAfterSeconds) },
    });
  }

  const rawBody = await readLimitedJson(request, 600_000).catch(() => null);
  const parsed = ingestRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: "Invalid request payload" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const result = await ingestDocument({
      organizationId: null,
      sourceType: parsed.data.sourceType,
      sourceId: parsed.data.sourceId,
      title: parsed.data.title,
      visibility: parsed.data.visibility,
      language: parsed.data.language,
      content: parsed.data.content,
      metadata: parsed.data.metadata,
    });

    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    if (error instanceof KnowledgeValidationError) {
      return new Response(JSON.stringify({ error: error.message, code: error.code }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (error instanceof StaleDocumentRebuildError) {
      return new Response(JSON.stringify({ error: error.message, code: error.code }), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      });
    }
    const message = error instanceof Error ? error.message : "Ingestion failed";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}