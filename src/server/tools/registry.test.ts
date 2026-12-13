import type { ToolRegistry, AiToolContext, AiTool } from "@/server/ai/contracts";
import type { ToolDefinition, ToolContext } from "./types";
import { hashToolInput } from "./execution";
import { z } from "zod";
import crypto from "node:crypto";

const _TestInputSchema = z.object({});
const _TestOutputSchema = z.object({});

interface TestProposal {
  userId: string;
  organizationId: string | null;
  toolName: string;
  inputHash: string;
  status: "PROPOSED" | "CONFIRMED" | "EXECUTED" | "REJECTED" | "FAILED";
}

export class TestToolRegistry implements ToolRegistry {
  private tools: Map<string, (input: unknown, context: AiToolContext) => Promise<unknown>> = new Map();
  private toolDefs: Map<string, ToolDefinition<typeof _TestInputSchema, typeof _TestOutputSchema>> = new Map();
  private proposals: Map<string, TestProposal> = new Map();

  registerTool(
    def: ToolDefinition<typeof _TestInputSchema, typeof _TestOutputSchema>,
    impl: (context: ToolContext, input: unknown) => Promise<unknown>,
  ): void {
    this.toolDefs.set(def.name, def);
    this.tools.set(def.name, async (input: unknown, context: AiToolContext) => {
      const toolContext: ToolContext = {
        userId: context.userId,
        locale: context.locale,
        requestId: context.requestId,
        organizationId: context.organizationId ?? null,
        platformRole: "USER",
      };
      return impl(toolContext, input);
    });
  }

  async getAllowedTools(_context: AiToolContext): Promise<AiTool[]> {
    const allowed: AiTool[] = [];
    for (const [name, execute] of this.tools) {
      const def = this.toolDefs.get(name);
      if (!def) continue;
      if (def.riskLevel === "SENSITIVE") continue;
      allowed.push({
        name,
        description: def.description,
        riskLevel: def.riskLevel,
        execute,
      });
    }
    return allowed;
  }

  async proposeTool(
    toolName: string,
    aiContext: AiToolContext,
    input: unknown,
    _conversationId: string,
  ): Promise<{ executionId: string; requiresConfirmation: boolean; preview: Record<string, unknown> }> {
    const def = this.toolDefs.get(toolName);
    if (!def) throw new Error(`Unknown tool: ${toolName}`);

    const parsed = def.inputSchema.parse(input);
    const inputHash = hashToolInput(parsed);
    const requiresConfirmation =
      def.requiresConfirmation || def.riskLevel === "BUSINESS_WRITE" || def.riskLevel === "SENSITIVE";
    const executionId = requiresConfirmation ? `test-exec-${crypto.randomUUID()}` : "";

    if (requiresConfirmation) {
      this.proposals.set(executionId, {
        userId: aiContext.userId,
        organizationId: aiContext.organizationId ?? null,
        toolName,
        inputHash,
        status: "PROPOSED",
      });
    }

    return {
      executionId,
      requiresConfirmation,
      preview: def.riskLevel === "SENSITIVE" ? { redacted: true, inputHashPrefix: inputHash.slice(0, 12) } : (parsed as Record<string, unknown>),
    };
  }

  async confirmAndExecuteTool(
    toolName: string,
    aiContext: AiToolContext,
    executionId: string,
    input: unknown,
  ): Promise<{ success: boolean; data?: unknown; error?: string }> {
    const def = this.toolDefs.get(toolName);
    const execute = this.tools.get(toolName);
    if (!def || !execute) throw new Error(`Tool not implemented: ${toolName}`);

    const proposal = this.proposals.get(executionId);
    if (!proposal || proposal.userId !== aiContext.userId || proposal.organizationId !== (aiContext.organizationId ?? null)) {
      throw new Error("Execution not found or access denied");
    }
    if (proposal.toolName !== toolName) {
      throw new Error("Tool mismatch: confirmed tool does not match proposed action");
    }
    if (proposal.status !== "PROPOSED") {
      throw new Error(`Execution cannot be confirmed: current status is ${proposal.status}`);
    }

    const parsed = def.inputSchema.parse(input);
    if (proposal.inputHash !== hashToolInput(parsed)) {
      throw new Error("Input hash mismatch: the confirmed action does not match the proposed action");
    }

    proposal.status = "CONFIRMED";
    try {
      const result = await execute(parsed, aiContext);
      proposal.status = "EXECUTED";
      return { success: true, data: result };
    } catch (error) {
      proposal.status = "FAILED";
      return { success: false, error: error instanceof Error ? error.message : "Unknown error" };
    }
  }

  async rejectTool(aiContext: AiToolContext, executionId: string): Promise<void> {
    const proposal = this.proposals.get(executionId);
    if (!proposal || proposal.userId !== aiContext.userId) {
      throw new Error("Execution not found or access denied");
    }
    if (proposal.status !== "PROPOSED") {
      throw new Error(`Execution cannot be rejected: current status is ${proposal.status}`);
    }
    proposal.status = "REJECTED";
  }
}
