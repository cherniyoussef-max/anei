import { and, eq, isNull, sql } from "drizzle-orm";
import crypto from "node:crypto";
import { db } from "@/server/db";
import { aiToolExecution, auditLogs } from "@/server/db/schema";
import { logger, sanitizeLogPayload } from "@/server/security/logger";
import type { AnyToolDefinition, ToolContext } from "./types";

export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;

const SENSITIVE_PREVIEW_KEY =
  /password|secret|token|authorization|cookie|api[-_]?key|refresh|access|otp|bearer|credential|passcode|email|phone|mobile|address|note|body|parameters|reason|content|message/i;

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      if (record[key] !== undefined) {
        sorted[key] = canonicalizeValue(record[key]);
      }
    }
    return sorted;
  }
  return value;
}

export function canonicalizeJson(input: unknown): string {
  return JSON.stringify(canonicalizeValue(input));
}

export function hashToolInput(input: unknown): string {
  const normalized = canonicalizeJson(input);
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

export function sanitizeToolErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "Unknown error");
  const sanitized = sanitizeLogPayload(raw);
  const text = typeof sanitized === "string" ? sanitized : "Execution error";
  const redactedEmails = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]");
  return redactedEmails.slice(0, 300);
}

export function createSafePreview(
  tool: Pick<AnyToolDefinition, "riskLevel">,
  input: unknown,
  allowedKeys: string[],
  inputHash: string,
): Record<string, unknown> {
  if (!input || typeof input !== "object") {
    return { redacted: true, inputHashPrefix: inputHash.slice(0, 12) };
  }

  const record = input as Record<string, unknown>;
  const keys = Object.keys(record).sort();

  if (tool.riskLevel === "SENSITIVE") {
    return {
      redacted: true,
      riskLevel: "SENSITIVE",
      fieldCount: keys.length,
      keys,
      inputHashPrefix: inputHash.slice(0, 12),
    };
  }

  const preview: Record<string, unknown> = {};
  for (const key of allowedKeys) {
    if (!(key in record)) continue;
    if (SENSITIVE_PREVIEW_KEY.test(key)) {
      preview[key] = "[REDACTED]";
      continue;
    }
    const sanitizedValue = sanitizeLogPayload(record[key]);
    if (typeof sanitizedValue === "string" && sanitizedValue.length > 200) {
      preview[key] = sanitizedValue.slice(0, 200) + "...";
    } else {
      preview[key] = sanitizedValue;
    }
  }
  return preview;
}

function orgMatchCondition(organizationId?: string | null) {
  return organizationId
    ? eq(aiToolExecution.organizationId, organizationId)
    : isNull(aiToolExecution.organizationId);
}

async function recordToolAuditEvent(input: {
  actorUserId: string;
  executionId: string;
  action:
    | "ai.tool.proposed"
    | "ai.tool.approved"
    | "ai.tool.rejected"
    | "ai.tool.expired"
    | "ai.tool.failed"
    | "ai.tool.executed";
  toolName: string;
  riskLevel: string;
  organizationId: string | null;
  inputHash: string;
  reasonCode?: string;
}): Promise<void> {
  const metadata = {
    toolName: input.toolName,
    riskLevel: input.riskLevel,
    organizationId: input.organizationId,
    inputHash: input.inputHash,
    ...(input.reasonCode ? { reasonCode: input.reasonCode } : {}),
  };

  await db.insert(auditLogs).values({
    actorUserId: input.actorUserId,
    action: input.action,
    entityType: "ai_tool_execution",
    entityId: input.executionId,
    metadata,
  });

  const level = input.action === "ai.tool.failed" ? "warn" : "info";
  logger[level](input.action, {
    executionId: input.executionId,
    actorUserId: input.actorUserId,
    ...metadata,
  });
}

async function transitionProposedToExpired(execution: {
  id: string;
  userId: string;
  organizationId: string | null;
  toolName: string;
  riskLevel: string;
  inputHash: string;
}): Promise<void> {
  const [expiredRow] = await db
    .update(aiToolExecution)
    .set({
      status: "EXPIRED",
      expiredAt: new Date(),
      errorMessage: "Confirmation expired",
    })
    .where(and(eq(aiToolExecution.id, execution.id), eq(aiToolExecution.status, "PROPOSED")))
    .returning({ id: aiToolExecution.id });

  if (expiredRow) {
    await recordToolAuditEvent({
      actorUserId: execution.userId,
      executionId: execution.id,
      action: "ai.tool.expired",
      toolName: execution.toolName,
      riskLevel: execution.riskLevel,
      organizationId: execution.organizationId,
      inputHash: execution.inputHash,
      reasonCode: "TTL_EXPIRED",
    });
  }
}

export async function authorizeAndPropose(
  tool: AnyToolDefinition,
  context: ToolContext,
  input: unknown,
  conversationId: string,
  allowedPreviewKeys: string[] = [],
): Promise<{ executionId: string; requiresConfirmation: boolean; preview: Record<string, unknown> }> {
  const parsedInput = tool.inputSchema.parse(input);
  const authResult = await tool.authorize(context, parsedInput);
  if (!authResult.allowed) {
    throw new Error(`Authorization failed: ${sanitizeToolErrorMessage(authResult.reason ?? "Insufficient permissions")}`);
  }

  const inputHash = hashToolInput(parsedInput);
  const safePreview = createSafePreview(tool, parsedInput, allowedPreviewKeys, inputHash);
  const requiresConfirmation =
    tool.requiresConfirmation || tool.riskLevel === "BUSINESS_WRITE" || tool.riskLevel === "SENSITIVE";

  if (requiresConfirmation) {
    const requestedAt = new Date();
    const expiresAt = new Date(requestedAt.getTime() + CONFIRMATION_TTL_MS);
    const organizationId = context.organizationId ?? null;

    const [execution] = await db
      .insert(aiToolExecution)
      .values({
        id: crypto.randomUUID(),
        conversationId,
        userId: context.userId,
        organizationId,
        toolName: tool.name,
        riskLevel: tool.riskLevel,
        inputHash,
        safeInputPreview: safePreview,
        status: "PROPOSED",
        requestedAt,
        expiresAt,
      })
      .returning({ id: aiToolExecution.id });

    await recordToolAuditEvent({
      actorUserId: context.userId,
      executionId: execution.id,
      action: "ai.tool.proposed",
      toolName: tool.name,
      riskLevel: tool.riskLevel,
      organizationId,
      inputHash,
    });

    return {
      executionId: execution.id,
      requiresConfirmation: true,
      preview: safePreview,
    };
  }

  return {
    executionId: "",
    requiresConfirmation: false,
    preview: safePreview,
  };
}

export async function confirmAndExecute(
  tool: AnyToolDefinition,
  context: ToolContext,
  executionId: string,
  input: unknown,
): Promise<{ success: boolean; data?: unknown; error?: string }> {
  if (!tool.requiresConfirmation && tool.riskLevel !== "BUSINESS_WRITE" && tool.riskLevel !== "SENSITIVE") {
    throw new Error(`Tool ${tool.name} does not use approval confirmation workflow`);
  }

  const parsedInput = tool.inputSchema.parse(input);
  const inputHash = hashToolInput(parsedInput);
  const expectedOrgId = context.organizationId ?? null;

  const [claimed] = await db
    .update(aiToolExecution)
    .set({
      status: "CONFIRMED",
      confirmedAt: new Date(),
      approvedByUserId: context.userId,
    })
    .where(
      and(
        eq(aiToolExecution.id, executionId),
        eq(aiToolExecution.userId, context.userId),
        orgMatchCondition(expectedOrgId),
        eq(aiToolExecution.toolName, tool.name),
        eq(aiToolExecution.status, "PROPOSED"),
        eq(aiToolExecution.inputHash, inputHash),
        sql`coalesce(${aiToolExecution.expiresAt}, ${aiToolExecution.requestedAt} + interval '10 minutes') > now()`,
      ),
    )
    .returning({
      id: aiToolExecution.id,
      toolName: aiToolExecution.toolName,
      riskLevel: aiToolExecution.riskLevel,
      organizationId: aiToolExecution.organizationId,
      conversationId: aiToolExecution.conversationId,
      inputHash: aiToolExecution.inputHash,
    });

  if (!claimed) {
    const [execution] = await db
      .select({
        id: aiToolExecution.id,
        userId: aiToolExecution.userId,
        organizationId: aiToolExecution.organizationId,
        toolName: aiToolExecution.toolName,
        riskLevel: aiToolExecution.riskLevel,
        status: aiToolExecution.status,
        inputHash: aiToolExecution.inputHash,
        requestedAt: aiToolExecution.requestedAt,
        expiresAt: aiToolExecution.expiresAt,
      })
      .from(aiToolExecution)
      .where(eq(aiToolExecution.id, executionId))
      .limit(1);

    if (!execution || execution.userId !== context.userId || (execution.organizationId ?? null) !== expectedOrgId) {
      throw new Error("Execution not found or access denied");
    }

    if (execution.toolName !== tool.name) {
      throw new Error("Tool mismatch: confirmed tool does not match proposed action");
    }

    if (execution.status !== "PROPOSED") {
      throw new Error(`Execution cannot be confirmed: current status is ${execution.status}`);
    }

    const effectiveExpiresAt =
      execution.expiresAt ?? new Date(execution.requestedAt.getTime() + CONFIRMATION_TTL_MS);
    if (effectiveExpiresAt.getTime() <= Date.now()) {
      await transitionProposedToExpired(execution);
      throw new Error("Confirmation expired");
    }

    if (execution.inputHash !== inputHash) {
      throw new Error("Input hash mismatch: the confirmed action does not match the proposed action");
    }

    throw new Error("Execution could not be claimed for confirmation");
  }

  await recordToolAuditEvent({
    actorUserId: context.userId,
    executionId: claimed.id,
    action: "ai.tool.approved",
    toolName: claimed.toolName,
    riskLevel: claimed.riskLevel,
    organizationId: claimed.organizationId ?? null,
    inputHash: claimed.inputHash,
  });

  const authResult = await tool.authorize(context, parsedInput);
  if (!authResult.allowed) {
    const safeReason = sanitizeToolErrorMessage(authResult.reason ?? "Insufficient permissions");
    await db
      .update(aiToolExecution)
      .set({
        status: "FAILED",
        resultCode: "REAUTHORIZATION_DENIED",
        errorMessage: `Authorization failed: ${safeReason}`,
        executedAt: new Date(),
      })
      .where(and(eq(aiToolExecution.id, executionId), eq(aiToolExecution.status, "CONFIRMED")));

    await recordToolAuditEvent({
      actorUserId: context.userId,
      executionId: claimed.id,
      action: "ai.tool.failed",
      toolName: claimed.toolName,
      riskLevel: claimed.riskLevel,
      organizationId: claimed.organizationId ?? null,
      inputHash: claimed.inputHash,
      reasonCode: "REAUTHORIZATION_DENIED",
    });

    throw new Error(`Authorization failed: ${safeReason}`);
  }

  try {
    const result = await tool.execute(context, parsedInput);

    await db
      .update(aiToolExecution)
      .set({ status: "EXECUTED", executedAt: new Date(), resultCode: "SUCCESS" })
      .where(and(eq(aiToolExecution.id, executionId), eq(aiToolExecution.status, "CONFIRMED")));

    await recordToolAuditEvent({
      actorUserId: context.userId,
      executionId: claimed.id,
      action: "ai.tool.executed",
      toolName: claimed.toolName,
      riskLevel: claimed.riskLevel,
      organizationId: claimed.organizationId ?? null,
      inputHash: claimed.inputHash,
    });

    return { success: true, data: result };
  } catch (error) {
    const safeMessage = sanitizeToolErrorMessage(error);
    await db
      .update(aiToolExecution)
      .set({
        status: "FAILED",
        executedAt: new Date(),
        resultCode: "EXECUTION_ERROR",
        errorMessage: safeMessage,
      })
      .where(and(eq(aiToolExecution.id, executionId), eq(aiToolExecution.status, "CONFIRMED")));

    await recordToolAuditEvent({
      actorUserId: context.userId,
      executionId: claimed.id,
      action: "ai.tool.failed",
      toolName: claimed.toolName,
      riskLevel: claimed.riskLevel,
      organizationId: claimed.organizationId ?? null,
      inputHash: claimed.inputHash,
      reasonCode: "EXECUTION_ERROR",
    });

    return { success: false, error: safeMessage };
  }
}

export async function rejectExecution(
  executionId: string,
  userId: string,
  organizationId?: string | null,
): Promise<void> {
  const [execution] = await db
    .select({
      id: aiToolExecution.id,
      userId: aiToolExecution.userId,
      organizationId: aiToolExecution.organizationId,
      toolName: aiToolExecution.toolName,
      riskLevel: aiToolExecution.riskLevel,
      inputHash: aiToolExecution.inputHash,
      status: aiToolExecution.status,
      requestedAt: aiToolExecution.requestedAt,
      expiresAt: aiToolExecution.expiresAt,
    })
    .from(aiToolExecution)
    .where(eq(aiToolExecution.id, executionId))
    .limit(1);

  if (!execution || execution.userId !== userId) {
    throw new Error("Execution not found or access denied");
  }

  if (organizationId !== undefined && (execution.organizationId ?? null) !== (organizationId ?? null)) {
    throw new Error("Execution not found or access denied");
  }

  if (execution.status !== "PROPOSED") {
    throw new Error(`Execution cannot be rejected: current status is ${execution.status}`);
  }

  const effectiveExpiresAt =
    execution.expiresAt ?? new Date(execution.requestedAt.getTime() + CONFIRMATION_TTL_MS);
  if (effectiveExpiresAt.getTime() <= Date.now()) {
    await transitionProposedToExpired(execution);
    throw new Error("Confirmation expired");
  }

  const [rejected] = await db
    .update(aiToolExecution)
    .set({
      status: "REJECTED",
      rejectedAt: new Date(),
    })
    .where(
      and(
        eq(aiToolExecution.id, executionId),
        eq(aiToolExecution.userId, userId),
        eq(aiToolExecution.status, "PROPOSED"),
      ),
    )
    .returning({ id: aiToolExecution.id });

  if (!rejected) {
    throw new Error("Execution cannot be rejected: state changed concurrently");
  }

  await recordToolAuditEvent({
    actorUserId: userId,
    executionId: execution.id,
    action: "ai.tool.rejected",
    toolName: execution.toolName,
    riskLevel: execution.riskLevel,
    organizationId: execution.organizationId ?? null,
    inputHash: execution.inputHash,
    reasonCode: "HUMAN_REJECTED",
  });
}

async function runAuthorizedDirectTool(
  tool: AnyToolDefinition,
  context: ToolContext,
  input: unknown,
): Promise<{ success: boolean; data?: unknown; error?: string }> {
  const parsedInput = tool.inputSchema.parse(input);
  const authResult = await tool.authorize(context, parsedInput);
  if (!authResult.allowed) {
    throw new Error(`Authorization failed: ${sanitizeToolErrorMessage(authResult.reason ?? "Insufficient permissions")}`);
  }

  try {
    const result = await tool.execute(context, parsedInput);
    return { success: true, data: result };
  } catch (error) {
    return { success: false, error: sanitizeToolErrorMessage(error) };
  }
}

export async function executeReadTool(
  tool: AnyToolDefinition,
  context: ToolContext,
  input: unknown,
): Promise<{ success: boolean; data?: unknown; error?: string }> {
  if (tool.riskLevel !== "READ") {
    throw new Error(`Direct execution denied: tool ${tool.name} has risk level ${tool.riskLevel}`);
  }
  return runAuthorizedDirectTool(tool, context, input);
}

/**
 * Executes an auto-authorized LOW_RISK_WRITE tool after a fresh
 * authorization pass (same boundary as executeReadTool). Author/actor always
 * comes from the server-provided context — never from model-supplied input.
 */
export async function executeLowRiskWriteTool(
  tool: AnyToolDefinition,
  context: ToolContext,
  input: unknown,
): Promise<{ success: boolean; data?: unknown; error?: string }> {
  if (tool.riskLevel !== "LOW_RISK_WRITE") {
    throw new Error(`Tool ${tool.name} is not a LOW_RISK_WRITE tool`);
  }
  return runAuthorizedDirectTool(tool, context, input);
}