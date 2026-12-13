import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { aiToolExecution } from "@/server/db/schema";
import { getToolRegistry } from "@/server/tools/registry";
import { sanitizeToolErrorMessage } from "@/server/tools/execution";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { env } from "@/server/env";

export interface ToolActionSessionUser {
  id: string;
  locale?: string | null;
}

export type ToolActionSessionResolver = () => Promise<{ user: ToolActionSessionUser } | null>;

const confirmRequestSchema = z
  .object({
    executionId: z.string().uuid(),
    toolName: z.string().trim().min(1).max(120),
    arguments: z.record(z.string(), z.unknown()),
    organizationId: z.string().uuid().nullable().optional(),
  })
  .strict();

const rejectRequestSchema = z
  .object({
    executionId: z.string().uuid(),
    organizationId: z.string().uuid().nullable().optional(),
  })
  .strict();

function statusForConfirmError(message: string): number {
  if (message.includes("access denied") || message.includes("Authorization failed")) {
    return 403;
  }
  if (message.includes("expired")) {
    return 410;
  }
  if (message.includes("cannot be confirmed") || message.includes("hash mismatch") || message.includes("Tool mismatch")) {
    return 409;
  }
  return 400;
}

function statusForRejectError(message: string): number {
  if (message.includes("access denied")) return 403;
  if (message.includes("expired")) return 410;
  if (message.includes("cannot be rejected")) return 409;
  return 400;
}

export async function handleAuthenticatedToolConfirm(
  request: Request,
  user: ToolActionSessionUser,
): Promise<Response> {
  const locale = (user.locale ?? "fr") as "fr" | "ar";
  const rawBody = await readLimitedJson<unknown>(request, 4096).catch(() => null);
  const parsed = confirmRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: "Invalid request" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { executionId, toolName, arguments: args, organizationId } = parsed.data;

  let resolvedOrganizationId: string | null | undefined = organizationId;
  if (resolvedOrganizationId === undefined) {
    const [row] = await db
      .select({ userId: aiToolExecution.userId, organizationId: aiToolExecution.organizationId })
      .from(aiToolExecution)
      .where(eq(aiToolExecution.id, executionId))
      .limit(1);

    if (!row || row.userId !== user.id) {
      return new Response(JSON.stringify({ error: "Execution not found or access denied" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }
    resolvedOrganizationId = row.organizationId ?? null;
  }

  try {
    const toolRegistry = getToolRegistry();
    const result = await toolRegistry.confirmAndExecuteTool(
      toolName,
      {
        userId: user.id,
        locale,
        requestId: executionId,
        organizationId: resolvedOrganizationId,
      },
      executionId,
      args,
    );

    return new Response(JSON.stringify(result), {
      status: result.success ? 200 : 400,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    const safeMessage = sanitizeToolErrorMessage(error);
    return new Response(JSON.stringify({ error: safeMessage }), {
      status: statusForConfirmError(safeMessage),
      headers: { "Content-Type": "application/json" },
    });
  }
}

export async function handleAuthenticatedToolReject(
  request: Request,
  user: ToolActionSessionUser,
): Promise<Response> {
  const locale = (user.locale ?? "fr") as "fr" | "ar";
  const rawBody = await readLimitedJson<unknown>(request, 1024).catch(() => null);
  const parsed = rejectRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: "Invalid request" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { executionId, organizationId } = parsed.data;
  let resolvedOrganizationId: string | null | undefined = organizationId;
  if (resolvedOrganizationId === undefined) {
    const [row] = await db
      .select({ userId: aiToolExecution.userId, organizationId: aiToolExecution.organizationId })
      .from(aiToolExecution)
      .where(eq(aiToolExecution.id, executionId))
      .limit(1);

    if (!row || row.userId !== user.id) {
      return new Response(JSON.stringify({ error: "Execution not found or access denied" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }
    resolvedOrganizationId = row.organizationId ?? null;
  }

  try {
    const toolRegistry = getToolRegistry();
    await toolRegistry.rejectTool(
      {
        userId: user.id,
        locale,
        requestId: executionId,
        organizationId: resolvedOrganizationId,
      },
      executionId,
    );

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    const safeMessage = sanitizeToolErrorMessage(error);
    return new Response(JSON.stringify({ error: safeMessage }), {
      status: statusForRejectError(safeMessage),
      headers: { "Content-Type": "application/json" },
    });
  }
}

export async function handleToolConfirmPost(
  request: Request,
  resolveSession: ToolActionSessionResolver,
): Promise<Response> {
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
  const session = await resolveSession();
  if (!session?.user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  const rate = await consumeRateLimit(`ai-tools-confirm:${session.user.id}`, 20, 60);
  if (!rate.allowed) {
    return new Response(JSON.stringify({ error: "RATE_LIMITED" }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": String(rate.retryAfterSeconds) },
    });
  }
  return handleAuthenticatedToolConfirm(request, session.user);
}

export async function handleToolRejectPost(
  request: Request,
  resolveSession: ToolActionSessionResolver,
): Promise<Response> {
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
  const session = await resolveSession();
  if (!session?.user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  const rate = await consumeRateLimit(`ai-tools-reject:${session.user.id}`, 20, 60);
  if (!rate.allowed) {
    return new Response(JSON.stringify({ error: "RATE_LIMITED" }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": String(rate.retryAfterSeconds) },
    });
  }
  return handleAuthenticatedToolReject(request, session.user);
}
