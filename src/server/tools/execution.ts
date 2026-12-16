import { and, desc, eq, isNull, sql } from "drizzle-orm";
import crypto from "node:crypto";
import { db } from "@/server/db";
import {
  aiToolExecution,
  auditLogs,
  enrollments,
  organization,
  organizationMembership,
  teacherCourseAssignment,
  user,
} from "@/server/db/schema";
import { env } from "@/server/env";
import { hasAdminPermission } from "@/modules/admin/domain/permissions";
import { canManageTeacherAssignments } from "@/modules/lms/domain/permissions";
import type { OrganizationRole } from "@/modules/relationships/domain/permissions";
import { getAdminStaffRolesForUser } from "@/server/queries/admin-staff-roles";
import { logger, sanitizeLogPayload } from "@/server/security/logger";
import type {
  AnyToolDefinition,
  ToolActionSummary,
  ToolContext,
  ToolLedgerStatus,
} from "./types";

export interface ProposalAccessCheckResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Canonical server-side authorization rule for every organization-scoped proposal
 * read or mutation: requires the live authenticated actor holding platform
 * `relationships.manage` permission and an ACTIVE OWNER/MANAGER membership in the
 * exact ACTIVE organization. Explicitly supports non-org (`organizationId === null`)
 * actor-owned proposals while preserving strict user scoping.
 */
export async function authorizeOrganizationProposalAccess(
  userId: string,
  organizationId: string | null,
): Promise<ProposalAccessCheckResult> {
  if (!userId) {
    return { allowed: false, reason: "Missing authenticated actor" };
  }

  const [liveUser] = await db
    .select({ role: user.role })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  if (!liveUser) {
    return { allowed: false, reason: "User not found" };
  }

  if (organizationId === null) {
    return { allowed: true };
  }

  const staffRoles = liveUser.role === "ADMIN" ? await getAdminStaffRolesForUser(userId) : [];
  if (!hasAdminPermission(liveUser.role, "relationships.manage", staffRoles)) {
    return { allowed: false, reason: "Platform admin relationships.manage permission required" };
  }

  const [membership] = await db
    .select({ role: organizationMembership.role })
    .from(organizationMembership)
    .innerJoin(organization, eq(organizationMembership.organizationId, organization.id))
    .where(
      and(
        eq(organizationMembership.organizationId, organizationId),
        eq(organizationMembership.userId, userId),
        eq(organizationMembership.status, "ACTIVE"),
        eq(organization.status, "ACTIVE"),
      ),
    )
    .limit(1);

  if (!membership || !canManageTeacherAssignments(membership.role as OrganizationRole)) {
    return { allowed: false, reason: "Active OWNER or MANAGER membership required for this organization" };
  }

  return { allowed: true };
}

export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;

const SENSITIVE_PREVIEW_KEY =
  /password|secret|token|authorization|cookie|api[-_]?key|refresh|access|otp|bearer|credential|passcode|email|phone|mobile|address|note|body|parameters|reason|content|message/i;

export type PostCommitFailurePoint =
  | "post_commit_before_ledger"
  | "post_commit_audit_write"
  | "post_commit_all_ledger_writes";

type FailureHook = (point: PostCommitFailurePoint, executionId: string) => Promise<void> | void;
let postCommitFailureHookForTests: FailureHook | null = null;

/** Test-only non-production failure injection hook for post-commit ledger recovery tests. */
export function setToolExecutionPostCommitHookForTests(hook: FailureHook | null): void {
  if (env.NODE_ENV === "production") {
    throw new Error("Failure injection hooks cannot be registered in production");
  }
  postCommitFailureHookForTests = hook;
}

async function maybeRunPostCommitHook(point: PostCommitFailurePoint, executionId: string): Promise<void> {
  if (env.NODE_ENV === "production" || !postCommitFailureHookForTests) return;
  await postCommitFailureHookForTests(point, executionId);
}

export class AlreadyCommittedToolError extends Error {
  readonly status: string;
  readonly ledgerStatus: ToolLedgerStatus;
  constructor(message: string, status: string, ledgerStatus: ToolLedgerStatus) {
    super(message);
    this.name = "AlreadyCommittedToolError";
    this.status = status;
    this.ledgerStatus = ledgerStatus;
  }
}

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

async function buildSafeActionSummary(
  tool: AnyToolDefinition,
  context: ToolContext,
  parsedInput: unknown,
): Promise<ToolActionSummary> {
  if (tool.summarize) {
    return tool.summarize(context, parsedInput);
  }

  let orgName: string | null = null;
  if (context.organizationId) {
    const [orgRow] = await db
      .select({ name: organization.name })
      .from(organization)
      .where(eq(organization.id, context.organizationId))
      .limit(1);
    orgName = orgRow?.name ?? null;
  }

  const record = parsedInput && typeof parsedInput === "object" ? (parsedInput as Record<string, unknown>) : {};
  const hasRedactedNotes = Object.keys(record).some((key) => SENSITIVE_PREVIEW_KEY.test(key));
  const targetIds: Record<string, string> = {};
  for (const [k, v] of Object.entries(record)) {
    if (!SENSITIVE_PREVIEW_KEY.test(k) && typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v)) {
      targetIds[k] = v;
    }
  }

  return {
    actionKey: tool.name,
    targetType: tool.riskLevel,
    targetIds,
    organizationId: context.organizationId ?? null,
    organizationName: orgName,
    targetLabelFr: tool.description,
    targetLabelAr: tool.description,
    hasRedactedNotes,
  };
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
  if (input.action === "ai.tool.executed") {
    await maybeRunPostCommitHook("post_commit_audit_write", input.executionId);
  }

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
}): Promise<boolean> {
  const [expiredRow] = await db
    .update(aiToolExecution)
    .set({
      status: "EXPIRED",
      expiredAt: new Date(),
      ledgerStatus: "RECORDED",
      errorMessage: "Confirmation expired",
    })
    .where(and(eq(aiToolExecution.id, execution.id), eq(aiToolExecution.status, "PROPOSED")))
    .returning({ id: aiToolExecution.id });

  if (!expiredRow) return false;

  await recordToolAuditEvent({
    actorUserId: execution.userId,
    executionId: execution.id,
    action: "ai.tool.expired",
    toolName: execution.toolName,
    riskLevel: execution.riskLevel,
    organizationId: execution.organizationId,
    inputHash: execution.inputHash,
    reasonCode: "TTL_EXPIRED",
  }).catch(() => undefined);

  return true;
}

export async function authorizeAndPropose(
  tool: AnyToolDefinition,
  context: ToolContext,
  input: unknown,
  conversationId: string,
  allowedPreviewKeys: string[] = [],
): Promise<{
  executionId: string;
  requiresConfirmation: boolean;
  preview: Record<string, unknown>;
  inputHash: string;
  expiresAt: string;
  actionSummary: ToolActionSummary;
}> {
  const parsedInput = tool.inputSchema.parse(input);
  const authResult = await tool.authorize(context, parsedInput);
  if (!authResult.allowed) {
    throw new Error(`Authorization failed: ${sanitizeToolErrorMessage(authResult.reason ?? "Insufficient permissions")}`);
  }

  const inputHash = hashToolInput(parsedInput);
  const safePreview = createSafePreview(tool, parsedInput, allowedPreviewKeys, inputHash);
  const actionSummary = await buildSafeActionSummary(tool, context, parsedInput);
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
        validatedPayload: parsedInput as Record<string, unknown>,
        actionSummary,
        status: "PROPOSED",
        ledgerStatus: "NONE",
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
      inputHash,
      expiresAt: expiresAt.toISOString(),
      actionSummary,
    };
  }

  return {
    executionId: "",
    requiresConfirmation: false,
    preview: safePreview,
    inputHash,
    expiresAt: new Date().toISOString(),
    actionSummary,
  };
}

export interface ConfirmExecutionOutcome {
  success: boolean;
  data?: unknown;
  error?: string;
  committed?: boolean;
  auditRecorded?: boolean;
  warningCode?: string;
  ledgerStatus?: ToolLedgerStatus;
}

async function claimAndExecuteExecution(params: {
  tool: AnyToolDefinition;
  context: ToolContext;
  executionId: string;
  expectedInputHash: string;
  parsedInput: unknown;
}): Promise<ConfirmExecutionOutcome> {
  const { tool, context, executionId, expectedInputHash, parsedInput } = params;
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
        eq(aiToolExecution.inputHash, expectedInputHash),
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
      validatedPayload: aiToolExecution.validatedPayload,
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
        ledgerStatus: aiToolExecution.ledgerStatus,
        committedAt: aiToolExecution.committedAt,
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

    if (execution.status === "EXECUTED" || execution.committedAt !== null) {
      throw new AlreadyCommittedToolError(
        `Execution cannot be confirmed: current status is ${execution.status} (action already committed)`,
        execution.status,
        (execution.ledgerStatus as ToolLedgerStatus) ?? "RECORDED",
      );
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

    if (execution.inputHash !== expectedInputHash) {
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
        ledgerStatus: "RECORDED",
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

  let committedResult: unknown;
  let actionCommitted = false;
  try {
    committedResult = await tool.execute(context, parsedInput);
    actionCommitted = true;
  } catch (error) {
    const safeMessage = sanitizeToolErrorMessage(error);
    await db
      .update(aiToolExecution)
      .set({
        status: "FAILED",
        ledgerStatus: "RECORDED",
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
    }).catch(() => undefined);

    return { success: false, committed: false, auditRecorded: true, ledgerStatus: "RECORDED", error: safeMessage };
  }

  // Domain action committed cleanly. Ledger/audit failures below MUST never be
  // reported as a pre-commit failure or allow duplicate execution.
  if (actionCommitted) {
    try {
      await maybeRunPostCommitHook("post_commit_before_ledger", claimed.id);
      await maybeRunPostCommitHook("post_commit_all_ledger_writes", claimed.id);

      await db
        .update(aiToolExecution)
        .set({
          status: "EXECUTED",
          committedAt: new Date(),
          executedAt: new Date(),
          resultCode: "SUCCESS",
          ledgerStatus: "PENDING",
        })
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

      await db
        .update(aiToolExecution)
        .set({ ledgerStatus: "RECORDED", auditErrorCode: null })
        .where(eq(aiToolExecution.id, executionId));

      return {
        success: true,
        committed: true,
        auditRecorded: true,
        ledgerStatus: "RECORDED",
        data: committedResult,
      };
    } catch (postCommitError) {
      logger.error("ai.tool.post_commit_ledger_failed", {
        executionId: claimed.id,
        toolName: claimed.toolName,
        organizationId: claimed.organizationId ?? null,
        reasonCode: "POST_COMMIT_AUDIT_FAILED",
        error: sanitizeToolErrorMessage(postCommitError),
      });

      try {
        await maybeRunPostCommitHook("post_commit_all_ledger_writes", claimed.id);
        await db
          .update(aiToolExecution)
          .set({
            status: "EXECUTED",
            committedAt: sql`coalesce(${aiToolExecution.committedAt}, now())`,
            executedAt: sql`coalesce(${aiToolExecution.executedAt}, now())`,
            resultCode: "EXECUTED_AUDIT_PENDING",
            ledgerStatus: "AUDIT_FAILED",
            auditErrorCode: "POST_COMMIT_AUDIT_FAILED",
          })
          .where(eq(aiToolExecution.id, executionId));
      } catch {
        // Fallback DB write failed (e.g. post_commit_all_ledger_writes): row remains CONFIRMED
        // and reconcileToolExecution recovers from committed domain state without re-executing.
      }

      return {
        success: true,
        committed: true,
        auditRecorded: false,
        ledgerStatus: "AUDIT_FAILED",
        warningCode: "COMMITTED_AUDIT_PENDING",
        data: committedResult,
      };
    }
  }

  throw new Error("Unreachable execution state");
}

/**
 * First-party reviewed confirmation: binds directly to executionId + expectedInputHash
 * and loads/verifies the server-stored validatedPayload (never trusts client arguments).
 */
export async function confirmReviewedProposal(
  toolResolver: (name: string) => AnyToolDefinition | undefined,
  context: ToolContext,
  executionId: string,
  expectedInputHash: string,
): Promise<ConfirmExecutionOutcome> {
  if (!expectedInputHash || !/^[a-f0-9]{64}$/i.test(expectedInputHash)) {
    throw new Error("Invalid proposal input hash");
  }

  const [execution] = await db
    .select({
      id: aiToolExecution.id,
      userId: aiToolExecution.userId,
      organizationId: aiToolExecution.organizationId,
      toolName: aiToolExecution.toolName,
      riskLevel: aiToolExecution.riskLevel,
      status: aiToolExecution.status,
      ledgerStatus: aiToolExecution.ledgerStatus,
      committedAt: aiToolExecution.committedAt,
      inputHash: aiToolExecution.inputHash,
      validatedPayload: aiToolExecution.validatedPayload,
      requestedAt: aiToolExecution.requestedAt,
      expiresAt: aiToolExecution.expiresAt,
    })
    .from(aiToolExecution)
    .where(eq(aiToolExecution.id, executionId))
    .limit(1);

  const expectedOrgId = context.organizationId ?? null;
  if (!execution || execution.userId !== context.userId || (execution.organizationId ?? null) !== expectedOrgId) {
    throw new Error("Execution not found or access denied");
  }

  const orgAccess = await authorizeOrganizationProposalAccess(
    context.userId,
    execution.organizationId ?? null,
  );
  if (!orgAccess.allowed) {
    throw new Error(`Authorization failed: access denied (${orgAccess.reason ?? "Insufficient permissions"})`);
  }

  const tool = toolResolver(execution.toolName);
  if (!tool || (!tool.requiresConfirmation && tool.riskLevel !== "BUSINESS_WRITE" && tool.riskLevel !== "SENSITIVE")) {
    throw new Error(`Unknown or non-confirmable tool: ${execution.toolName}`);
  }

  if (execution.status === "EXECUTED" || execution.committedAt !== null) {
    throw new AlreadyCommittedToolError(
      `Execution cannot be confirmed: current status is ${execution.status} (action already committed)`,
      execution.status,
      (execution.ledgerStatus as ToolLedgerStatus) ?? "RECORDED",
    );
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

  if (execution.inputHash !== expectedInputHash) {
    throw new Error("Input hash mismatch: the confirmed action does not match the proposed action");
  }

  if (!execution.validatedPayload || typeof execution.validatedPayload !== "object") {
    throw new Error("Proposal payload missing or corrupted");
  }

  const parsedStored = tool.inputSchema.parse(execution.validatedPayload);
  if (hashToolInput(parsedStored) !== execution.inputHash) {
    throw new Error("Input hash mismatch: stored proposal integrity check failed");
  }

  return claimAndExecuteExecution({
    tool,
    context,
    executionId,
    expectedInputHash: execution.inputHash,
    parsedInput: parsedStored,
  });
}

export async function confirmAndExecute(
  tool: AnyToolDefinition,
  context: ToolContext,
  executionId: string,
  input: unknown,
): Promise<ConfirmExecutionOutcome> {
  if (!tool.requiresConfirmation && tool.riskLevel !== "BUSINESS_WRITE" && tool.riskLevel !== "SENSITIVE") {
    throw new Error(`Tool ${tool.name} does not use approval confirmation workflow`);
  }

  const parsedInput = tool.inputSchema.parse(input);
  const inputHash = hashToolInput(parsedInput);

  // Verify stored validatedPayload integrity if present on the proposal row
  const [existing] = await db
    .select({
      inputHash: aiToolExecution.inputHash,
      validatedPayload: aiToolExecution.validatedPayload,
    })
    .from(aiToolExecution)
    .where(eq(aiToolExecution.id, executionId))
    .limit(1);

  if (existing?.validatedPayload && hashToolInput(existing.validatedPayload) !== existing.inputHash) {
    throw new Error("Input hash mismatch: stored proposal integrity check failed");
  }

  return claimAndExecuteExecution({
    tool,
    context,
    executionId,
    expectedInputHash: inputHash,
    parsedInput,
  });
}

async function isDomainActionCommitted(execution: {
  toolName: string;
  organizationId: string | null;
  validatedPayload: unknown;
  committedAt: Date | null;
  status: string;
}): Promise<boolean> {
  if (execution.committedAt !== null || execution.status === "EXECUTED") {
    return true;
  }
  const payload = execution.validatedPayload as Record<string, unknown> | null;
  if (!payload || typeof payload !== "object") return false;

  if (execution.toolName === "assign_teacher" && typeof payload.teacherUserId === "string" && typeof payload.courseId === "string") {
    const [row] = await db
      .select({ id: teacherCourseAssignment.id, organizationId: teacherCourseAssignment.organizationId })
      .from(teacherCourseAssignment)
      .where(
        and(
          eq(teacherCourseAssignment.teacherUserId, payload.teacherUserId),
          eq(teacherCourseAssignment.courseId, payload.courseId),
          eq(teacherCourseAssignment.status, "ACTIVE"),
        ),
      )
      .limit(1);
    return Boolean(row && (row.organizationId ?? null) === (execution.organizationId ?? null));
  }

  if (execution.toolName === "end_teacher_assignment" && typeof payload.assignmentId === "string") {
    const [row] = await db
      .select({ status: teacherCourseAssignment.status, organizationId: teacherCourseAssignment.organizationId })
      .from(teacherCourseAssignment)
      .where(eq(teacherCourseAssignment.id, payload.assignmentId))
      .limit(1);
    return Boolean(row && (row.organizationId ?? null) === (execution.organizationId ?? null) && row.status === "ENDED");
  }

  if (execution.toolName === "enroll_student" && typeof payload.userId === "string" && typeof payload.courseId === "string") {
    const [row] = await db
      .select({ id: enrollments.id })
      .from(enrollments)
      .where(and(eq(enrollments.userId, payload.userId), eq(enrollments.courseId, payload.courseId)))
      .limit(1);
    return Boolean(row);
  }

  return false;
}

/**
 * Reconciles a post-commit ledger/audit failure or stuck CONFIRMED execution
 * without ever re-executing the underlying business mutation.
 */
export async function reconcileToolExecution(
  executionId: string,
  context: ToolContext,
): Promise<{
  reconciled: boolean;
  committed: boolean;
  status: string;
  ledgerStatus: ToolLedgerStatus;
  auditRecorded: boolean;
}> {
  const [execution] = await db
    .select({
      id: aiToolExecution.id,
      userId: aiToolExecution.userId,
      organizationId: aiToolExecution.organizationId,
      toolName: aiToolExecution.toolName,
      riskLevel: aiToolExecution.riskLevel,
      inputHash: aiToolExecution.inputHash,
      validatedPayload: aiToolExecution.validatedPayload,
      status: aiToolExecution.status,
      ledgerStatus: aiToolExecution.ledgerStatus,
      committedAt: aiToolExecution.committedAt,
    })
    .from(aiToolExecution)
    .where(eq(aiToolExecution.id, executionId))
    .limit(1);

  const expectedOrgId = context.organizationId ?? null;
  if (!execution || execution.userId !== context.userId || (execution.organizationId ?? null) !== expectedOrgId) {
    throw new Error("Execution not found or access denied");
  }

  const orgAccess = await authorizeOrganizationProposalAccess(
    context.userId,
    execution.organizationId ?? null,
  );
  if (!orgAccess.allowed) {
    throw new Error(`Authorization failed: access denied (${orgAccess.reason ?? "Insufficient permissions"})`);
  }

  if (
    execution.status === "EXECUTED" &&
    (execution.ledgerStatus === "RECORDED" || execution.ledgerStatus === "RECONCILED")
  ) {
    return {
      reconciled: false,
      committed: true,
      status: "EXECUTED",
      ledgerStatus: execution.ledgerStatus as ToolLedgerStatus,
      auditRecorded: true,
    };
  }

  if (execution.status !== "EXECUTED" && execution.status !== "CONFIRMED") {
    throw new Error(`Execution cannot be reconciled: current status is ${execution.status}`);
  }

  const domainCommitted = await isDomainActionCommitted(execution);
  if (!domainCommitted && execution.status === "CONFIRMED") {
    await db
      .update(aiToolExecution)
      .set({
        status: "FAILED",
        ledgerStatus: "RECORDED",
        executedAt: new Date(),
        resultCode: "UNCOMMITTED_CONFIRM_ABORTED",
        auditErrorCode: null,
        errorMessage: "Confirmed action did not commit",
      })
      .where(and(eq(aiToolExecution.id, executionId), eq(aiToolExecution.status, "CONFIRMED")));

    await recordToolAuditEvent({
      actorUserId: context.userId,
      executionId: execution.id,
      action: "ai.tool.failed",
      toolName: execution.toolName,
      riskLevel: execution.riskLevel,
      organizationId: execution.organizationId ?? null,
      inputHash: execution.inputHash,
      reasonCode: "RECONCILED_UNCOMMITTED",
    });

    return {
      reconciled: true,
      committed: false,
      status: "FAILED",
      ledgerStatus: "RECORDED",
      auditRecorded: true,
    };
  }

  // Domain action IS committed: repair execution row and backfill audit row idempotently
  await db
    .update(aiToolExecution)
    .set({
      status: "EXECUTED",
      committedAt: sql`coalesce(${aiToolExecution.committedAt}, now())`,
      executedAt: sql`coalesce(${aiToolExecution.executedAt}, now())`,
      resultCode: "RECONCILED",
    })
    .where(eq(aiToolExecution.id, executionId));

  const [existingAudit] = await db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.entityType, "ai_tool_execution"),
        eq(auditLogs.entityId, execution.id),
        eq(auditLogs.action, "ai.tool.executed"),
      ),
    )
    .limit(1);

  if (!existingAudit) {
    await recordToolAuditEvent({
      actorUserId: context.userId,
      executionId: execution.id,
      action: "ai.tool.executed",
      toolName: execution.toolName,
      riskLevel: execution.riskLevel,
      organizationId: execution.organizationId ?? null,
      inputHash: execution.inputHash,
      reasonCode: "RECONCILED_POST_COMMIT",
    });
  }

  await db
    .update(aiToolExecution)
    .set({
      ledgerStatus: "RECONCILED",
      auditErrorCode: null,
    })
    .where(eq(aiToolExecution.id, executionId));

  return {
    reconciled: true,
    committed: true,
    status: "EXECUTED",
    ledgerStatus: "RECONCILED",
    auditRecorded: true,
  };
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

  const orgAccess = await authorizeOrganizationProposalAccess(userId, execution.organizationId ?? null);
  if (!orgAccess.allowed) {
    throw new Error(`Authorization failed: access denied (${orgAccess.reason ?? "Insufficient permissions"})`);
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
      ledgerStatus: "RECORDED",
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

export interface SafeProposalView {
  id: string;
  toolName: string;
  riskLevel: string;
  organizationId: string | null;
  status: string;
  ledgerStatus: ToolLedgerStatus;
  auditErrorCode: string | null;
  inputHash: string;
  actionSummary: ToolActionSummary | null;
  safeInputPreview: Record<string, unknown>;
  requestedAt: string;
  expiresAt: string;
  confirmedAt: string | null;
  rejectedAt: string | null;
  expiredAt: string | null;
  committedAt: string | null;
  executedAt: string | null;
  resultCode: string | null;
  errorMessage: string | null;
}

function projectSafeProposal(row: {
  id: string;
  toolName: string;
  riskLevel: string;
  organizationId: string | null;
  status: string;
  ledgerStatus: string;
  auditErrorCode: string | null;
  inputHash: string;
  actionSummary: unknown;
  safeInputPreview: unknown;
  requestedAt: Date;
  expiresAt: Date | null;
  confirmedAt: Date | null;
  rejectedAt: Date | null;
  expiredAt: Date | null;
  committedAt: Date | null;
  executedAt: Date | null;
  resultCode: string | null;
  errorMessage: string | null;
}): SafeProposalView {
  const effectiveExpires = row.expiresAt ?? new Date(row.requestedAt.getTime() + CONFIRMATION_TTL_MS);
  return {
    id: row.id,
    toolName: row.toolName,
    riskLevel: row.riskLevel,
    organizationId: row.organizationId,
    status: row.status,
    ledgerStatus: (row.ledgerStatus as ToolLedgerStatus) ?? "NONE",
    auditErrorCode: row.auditErrorCode,
    inputHash: row.inputHash,
    actionSummary: (row.actionSummary as ToolActionSummary | null) ?? null,
    safeInputPreview: (row.safeInputPreview as Record<string, unknown>) ?? {},
    requestedAt: row.requestedAt.toISOString(),
    expiresAt: effectiveExpires.toISOString(),
    confirmedAt: row.confirmedAt?.toISOString() ?? null,
    rejectedAt: row.rejectedAt?.toISOString() ?? null,
    expiredAt: row.expiredAt?.toISOString() ?? null,
    committedAt: row.committedAt?.toISOString() ?? null,
    executedAt: row.executedAt?.toISOString() ?? null,
    resultCode: row.resultCode,
    errorMessage: row.errorMessage,
  };
}

/**
 * Lists user- and organization-scoped approval proposals without ever selecting
 * `validatedPayload`. Lazily transitions expired PROPOSED rows to EXPIRED.
 */
export async function listActorToolProposals(params: {
  userId: string;
  organizationId: string | null;
  status?: "PROPOSED" | "EXECUTED" | "REJECTED" | "EXPIRED" | "FAILED" | "CONFIRMED";
  limit?: number;
}): Promise<SafeProposalView[]> {
  const orgAccess = await authorizeOrganizationProposalAccess(params.userId, params.organizationId);
  if (!orgAccess.allowed) {
    throw new Error(`Authorization failed: access denied (${orgAccess.reason ?? "Insufficient permissions"})`);
  }

  const safeLimit = Math.min(Math.max(1, params.limit ?? 50), 100);
  const conditions = [
    eq(aiToolExecution.userId, params.userId),
    orgMatchCondition(params.organizationId),
  ];
  if (params.status && params.status !== "EXPIRED") {
    conditions.push(eq(aiToolExecution.status, params.status));
  }

  const rows = await db
    .select({
      id: aiToolExecution.id,
      userId: aiToolExecution.userId,
      toolName: aiToolExecution.toolName,
      riskLevel: aiToolExecution.riskLevel,
      organizationId: aiToolExecution.organizationId,
      status: aiToolExecution.status,
      ledgerStatus: aiToolExecution.ledgerStatus,
      auditErrorCode: aiToolExecution.auditErrorCode,
      inputHash: aiToolExecution.inputHash,
      actionSummary: aiToolExecution.actionSummary,
      safeInputPreview: aiToolExecution.safeInputPreview,
      requestedAt: aiToolExecution.requestedAt,
      expiresAt: aiToolExecution.expiresAt,
      confirmedAt: aiToolExecution.confirmedAt,
      rejectedAt: aiToolExecution.rejectedAt,
      expiredAt: aiToolExecution.expiredAt,
      committedAt: aiToolExecution.committedAt,
      executedAt: aiToolExecution.executedAt,
      resultCode: aiToolExecution.resultCode,
      errorMessage: aiToolExecution.errorMessage,
    })
    .from(aiToolExecution)
    .where(and(...conditions))
    .orderBy(desc(aiToolExecution.requestedAt))
    .limit(safeLimit);

  const nowMs = Date.now();
  const normalized: SafeProposalView[] = [];
  for (const row of rows) {
    const effectiveExpires = row.expiresAt ?? new Date(row.requestedAt.getTime() + CONFIRMATION_TTL_MS);
    if (row.status === "PROPOSED" && effectiveExpires.getTime() <= nowMs) {
      await transitionProposedToExpired(row);
      const updatedRow = {
        ...row,
        status: "EXPIRED",
        ledgerStatus: "RECORDED",
        expiredAt: new Date(),
        errorMessage: "Confirmation expired",
      };
      if (!params.status || params.status === "EXPIRED") {
        normalized.push(projectSafeProposal(updatedRow));
      }
      continue;
    }

    if (params.status && row.status !== params.status) continue;
    normalized.push(projectSafeProposal(row));
  }

  return normalized;
}

export async function getActorToolProposal(
  executionId: string,
  userId: string,
  organizationId: string | null,
): Promise<SafeProposalView | null> {
  const orgAccess = await authorizeOrganizationProposalAccess(userId, organizationId);
  if (!orgAccess.allowed) {
    return null;
  }

  const [row] = await db
    .select({
      id: aiToolExecution.id,
      userId: aiToolExecution.userId,
      toolName: aiToolExecution.toolName,
      riskLevel: aiToolExecution.riskLevel,
      organizationId: aiToolExecution.organizationId,
      status: aiToolExecution.status,
      ledgerStatus: aiToolExecution.ledgerStatus,
      auditErrorCode: aiToolExecution.auditErrorCode,
      inputHash: aiToolExecution.inputHash,
      actionSummary: aiToolExecution.actionSummary,
      safeInputPreview: aiToolExecution.safeInputPreview,
      requestedAt: aiToolExecution.requestedAt,
      expiresAt: aiToolExecution.expiresAt,
      confirmedAt: aiToolExecution.confirmedAt,
      rejectedAt: aiToolExecution.rejectedAt,
      expiredAt: aiToolExecution.expiredAt,
      committedAt: aiToolExecution.committedAt,
      executedAt: aiToolExecution.executedAt,
      resultCode: aiToolExecution.resultCode,
      errorMessage: aiToolExecution.errorMessage,
    })
    .from(aiToolExecution)
    .where(
      and(
        eq(aiToolExecution.id, executionId),
        eq(aiToolExecution.userId, userId),
        orgMatchCondition(organizationId),
      ),
    )
    .limit(1);

  if (!row) return null;

  const effectiveExpires = row.expiresAt ?? new Date(row.requestedAt.getTime() + CONFIRMATION_TTL_MS);
  if (row.status === "PROPOSED" && effectiveExpires.getTime() <= Date.now()) {
    await transitionProposedToExpired(row);
    return projectSafeProposal({
      ...row,
      status: "EXPIRED",
      ledgerStatus: "RECORDED",
      expiredAt: new Date(),
      errorMessage: "Confirmation expired",
    });
  }

  return projectSafeProposal(row);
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