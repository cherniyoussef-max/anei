import { z } from "zod";
import type { AdminStaffRole } from "@/modules/admin/domain/permissions";

export type ToolRiskLevel = "READ" | "LOW_RISK_WRITE" | "BUSINESS_WRITE" | "SENSITIVE";

export interface ToolContext {
  userId: string;
  locale: "fr" | "ar";
  requestId: string;
  organizationId?: string | null;
  platformRole: "USER" | "ADMIN" | "SUPER_ADMIN";
  adminStaffRoles?: readonly AdminStaffRole[];
  activePersona?: string;
  organizationRole?: "OWNER" | "MANAGER" | "STAFF" | "VIEWER";
}

export type ToolLedgerStatus = "NONE" | "PENDING" | "RECORDED" | "AUDIT_FAILED" | "RECONCILED";

export interface ToolActionSummary {
  actionKey: string;
  targetType: string;
  targetIds: Record<string, string>;
  organizationId: string | null;
  organizationName: string | null;
  targetLabelFr: string;
  targetLabelAr: string;
  hasRedactedNotes: boolean;
}

export interface ToolDefinition<TInput extends z.ZodType, TOutput extends z.ZodType> {
  name: string;
  description: string;
  riskLevel: ToolRiskLevel;
  inputSchema: TInput;
  outputSchema: TOutput;
  requiresConfirmation: boolean;
  authorize: (context: ToolContext, input: z.infer<TInput>) => Promise<{ allowed: boolean; reason?: string }>;
  execute: (context: ToolContext, input: z.infer<TInput>) => Promise<z.infer<TOutput>>;
  summarize?: (context: ToolContext, input: z.infer<TInput>) => Promise<ToolActionSummary>;
  /**
   * Optional context-only capability check used when listing available tools,
   * before any concrete input exists (input schemas with required fields
   * cannot be authorized at list time). When absent, the tool is listed and
   * authorization is enforced at execution time by `authorize`.
   */
  canList?: (context: ToolContext) => Promise<{ allowed: boolean }>;
}

export type AnyToolDefinition = ToolDefinition<z.ZodType, z.ZodType>;

export interface ToolCall {
  name: string;
  arguments: unknown;
}

export interface ToolResult {
  success: boolean;
  data?: unknown;
  error?: string;
  executionId?: string;
  requiresConfirmation?: boolean;
  confirmationSummary?: string;
  committed?: boolean;
  auditRecorded?: boolean;
  warningCode?: string;
  ledgerStatus?: ToolLedgerStatus;
}

export interface ToolExecutionRecord {
  id: string;
  conversationId: string;
  userId: string;
  organizationId?: string | null;
  approvedByUserId?: string | null;
  toolName: string;
  riskLevel: ToolRiskLevel;
  inputHash: string;
  safeInputPreview: Record<string, unknown>;
  actionSummary?: ToolActionSummary | null;
  status: "PROPOSED" | "CONFIRMED" | "EXECUTED" | "REJECTED" | "FAILED" | "EXPIRED";
  ledgerStatus: ToolLedgerStatus;
  auditErrorCode?: string | null;
  requestedAt: Date;
  expiresAt?: Date;
  confirmedAt?: Date;
  rejectedAt?: Date;
  expiredAt?: Date;
  committedAt?: Date;
  executedAt?: Date;
  resultCode?: string;
  errorMessage?: string;
}