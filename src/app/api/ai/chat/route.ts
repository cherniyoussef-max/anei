import crypto from "node:crypto";
import { getFreshSession } from "@/server/auth/session";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { getConversationRepository } from "@/server/ai/conversation-repository";
import { processAiChatTurn } from "@/server/ai/chat-turn";
import { env } from "@/server/env";
import { readLimitedJson } from "@/server/security/request";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";

const MAX_MESSAGE_LENGTH = 2000;

interface ChatRequest {
  conversationId?: string;
  organizationId?: string;
  message: string;
  locale?: "fr" | "ar";
}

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

  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;

  const session = await getFreshSession();
  if (!session?.user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const rate = await consumeRateLimit(`ai-chat:${session.user.id}`, 20, 60);
  if (!rate.allowed) {
    return new Response(JSON.stringify({ error: "RATE_LIMITED" }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": String(rate.retryAfterSeconds) },
    });
  }

  const body = await readLimitedJson<ChatRequest>(request, 4096);
  if (!body?.message || typeof body.message !== "string") {
    return new Response(JSON.stringify({ error: "Invalid message" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const userMessage = body.message.trim();
  if (userMessage.length > MAX_MESSAGE_LENGTH) {
    return new Response(JSON.stringify({ error: "Message too long" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const locale = (body.locale ?? session.user.locale ?? "fr") as "fr" | "ar";
  const requestId = crypto.randomUUID();
  const organizationId =
    typeof body.organizationId === "string" && /^[0-9a-f-]{36}$/i.test(body.organizationId)
      ? body.organizationId
      : null;
  const repo = getConversationRepository();
  const conversationId =
    body.conversationId ??
    (await repo.createConversation(
      session.user.id,
      organizationId,
      locale === "fr" ? "Nouvelle conversation" : "محادثة جديدة",
    ));

  try {
    const response = await processAiChatTurn({
      userId: session.user.id,
      conversationId,
      userMessage,
      locale,
      requestId,
      organizationId,
    });

    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("ai.chat.failed", {
      requestId,
      userId: session.user.id,
      reasonCode: error instanceof Error && error.name === "AbortError" ? "PROVIDER_TIMEOUT" : "AI_OPERATION_FAILED",
    });
    return new Response(JSON.stringify({ error: "AI_UNAVAILABLE", requestId }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}
