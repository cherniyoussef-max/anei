import type { ToolRegistry, AiToolContext, AiTool } from "@/server/ai/contracts";
import type { AnyToolDefinition } from "./types";
import { z } from "zod";
import {
  searchKnowledgeTool,
  getMyCoursesTool,
  listMyAppointmentsTool,
  getCourseDetailsTool,
} from "./definitions/read-tools";
import {
  createAppointmentTool,
  rescheduleAppointmentTool,
  sendWhatsAppTemplateTool,
} from "./definitions/business-tools";
import {
  getMyEnrollmentsTool,
  getStudentProgressTool,
  getCohortInformationTool,
} from "./definitions/read-expansion";
import { createCrmNoteTool, addCrmTagTool } from "./definitions/low-risk-tools";
import { enrollStudentTool } from "./definitions/business-expansion";
import { assignTeacherTool, endTeacherAssignmentTool } from "./definitions/sensitive-tools";
import {
  authorizeAndPropose,
  confirmAndExecute,
  confirmReviewedProposal,
  executeLowRiskWriteTool,
  executeReadTool,
  getActorToolProposal,
  listActorToolProposals,
  reconcileToolExecution,
  rejectExecution,
  type ConfirmExecutionOutcome,
  type SafeProposalView,
} from "./execution";
import { db } from "@/server/db";
import { aiConversation, organization, organizationMembership, personaMembership, user } from "@/server/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import type { AdminStaffRole } from "@/modules/admin/domain/permissions";
import { getAdminStaffRolesForUser } from "@/server/queries/admin-staff-roles";

const ALL_TOOLS: AnyToolDefinition[] = [
  searchKnowledgeTool,
  getMyCoursesTool,
  listMyAppointmentsTool,
  getCourseDetailsTool,
  getMyEnrollmentsTool,
  getStudentProgressTool,
  getCohortInformationTool,
  createCrmNoteTool,
  addCrmTagTool,
  createAppointmentTool,
  rescheduleAppointmentTool,
  sendWhatsAppTemplateTool,
  enrollStudentTool,
  assignTeacherTool,
  endTeacherAssignmentTool,
];

const TOOL_MAP = new Map(ALL_TOOLS.map((t) => [t.name, t]));

export function getToolDefinition(name: string): AnyToolDefinition | undefined {
  return TOOL_MAP.get(name);
}

export function getAllToolDefinitions(): AnyToolDefinition[] {
  return [...ALL_TOOLS];
}

function mapPlatformRole(role: string): "USER" | "ADMIN" | "SUPER_ADMIN" {
  if (role === "ADMIN") return "ADMIN";
  if (role === "SUPER_ADMIN") return "SUPER_ADMIN";
  return "USER";
}

function mapOrganizationRole(role: string | null): "OWNER" | "MANAGER" | "STAFF" | "VIEWER" | undefined {
  if (!role) return undefined;
  if (["OWNER", "MANAGER", "STAFF", "VIEWER"].includes(role)) {
    return role as "OWNER" | "MANAGER" | "STAFF" | "VIEWER";
  }
  return undefined;
}

export async function buildToolContext(aiContext: AiToolContext): Promise<{
  userId: string;
  locale: "fr" | "ar";
  requestId: string;
  organizationId?: string | null;
  platformRole: "USER" | "ADMIN" | "SUPER_ADMIN";
  adminStaffRoles?: readonly AdminStaffRole[];
  activePersona?: string;
  organizationRole?: "OWNER" | "MANAGER" | "STAFF" | "VIEWER";
}> {
  const organizationId: string | null = aiContext.organizationId ?? null;
  const [userRow] = await db
    .select({ role: user.role })
    .from(user)
    .where(eq(user.id, aiContext.userId))
    .limit(1);

  if (!userRow) {
    return {
      userId: aiContext.userId,
      locale: aiContext.locale,
      requestId: aiContext.requestId,
      organizationId,
      platformRole: "USER",
      adminStaffRoles: [],
      activePersona: undefined,
      organizationRole: undefined,
    };
  }

  let organizationRole: "OWNER" | "MANAGER" | "STAFF" | "VIEWER" | undefined;
  if (organizationId) {
    const [membership] = await db
      .select({ role: organizationMembership.role })
      .from(organizationMembership)
      .innerJoin(organization, eq(organizationMembership.organizationId, organization.id))
      .where(
        and(
          eq(organizationMembership.organizationId, organizationId),
          eq(organizationMembership.userId, aiContext.userId),
          eq(organizationMembership.status, "ACTIVE"),
          eq(organization.status, "ACTIVE"),
        )
      )
      .limit(1);
    organizationRole = mapOrganizationRole(membership?.role ?? null);
  }

  const platformRole = mapPlatformRole(userRow.role);
  const [persona, adminStaffRoles] = await Promise.all([
    db
      .select({ persona: personaMembership.persona })
      .from(personaMembership)
      .where(
        and(
          eq(personaMembership.userId, aiContext.userId),
          eq(personaMembership.status, "ACTIVE"),
          eq(personaMembership.isPrimary, true)
        )
      )
      .limit(1)
      .then((rows) => rows[0]),
    platformRole === "ADMIN" ? getAdminStaffRolesForUser(aiContext.userId) : Promise.resolve([] as AdminStaffRole[]),
  ]);
  const activePersona = persona?.persona;

  return {
    userId: aiContext.userId,
    locale: aiContext.locale,
    requestId: aiContext.requestId,
    organizationId,
    platformRole,
    adminStaffRoles,
    activePersona,
    organizationRole,
  };
}

export async function getOrCreateProposalConversation(
  userId: string,
  organizationId: string | null,
  title = "SENSITIVE_APPROVAL",
): Promise<string> {
  const orgCond = organizationId
    ? eq(aiConversation.organizationId, organizationId)
    : isNull(aiConversation.organizationId);

  const [existing] = await db
    .select({ id: aiConversation.id })
    .from(aiConversation)
    .where(
      and(
        eq(aiConversation.userId, userId),
        orgCond,
        eq(aiConversation.title, title),
        eq(aiConversation.status, "ACTIVE"),
      ),
    )
    .limit(1);
  if (existing) return existing.id;

  const [created] = await db
    .insert(aiConversation)
    .values({
      userId,
      organizationId,
      title,
      status: "ACTIVE",
    })
    .returning({ id: aiConversation.id });
  return created.id;
}

export class ControlledToolRegistry implements ToolRegistry {
  async getAllowedTools(context: AiToolContext): Promise<AiTool[]> {
    const toolContext = await buildToolContext(context);
    const allowedTools: AiTool[] = [];

    for (const toolDef of ALL_TOOLS) {
      if (toolDef.riskLevel === "SENSITIVE") continue;

      if (toolDef.canList) {
        const capability = await toolDef.canList(toolContext);
        if (!capability.allowed) continue;
      } else {
        const parsed = toolDef.inputSchema.safeParse({});
        if (parsed.success) {
          const authResult = await toolDef.authorize(toolContext, parsed.data);
          if (!authResult.allowed) continue;
        }
      }

      allowedTools.push({
          name: toolDef.name,
          description: toolDef.description,
          riskLevel: toolDef.riskLevel,
          inputSchema: z.toJSONSchema(toolDef.inputSchema) as Record<string, unknown>,
          execute: async (input: unknown) => {
            if (toolDef.riskLevel === "READ") {
              const result = await executeReadTool(toolDef, toolContext, input);
              if (!result.success) throw new Error(result.error);
              return result.data;
            }
            if (toolDef.riskLevel === "LOW_RISK_WRITE") {
              const result = await executeLowRiskWriteTool(toolDef, toolContext, input);
              if (!result.success) throw new Error(result.error);
              return result.data;
            }
            const proposal = await authorizeAndPropose(toolDef, toolContext, input, "", []);
            if (proposal.requiresConfirmation) {
              throw new Error(`CONFIRMATION_REQUIRED:${proposal.executionId}`);
            }
            return { success: true };
          },
        });
    }

    return allowedTools;
  }

  async proposeTool(
    toolName: string,
    aiContext: AiToolContext,
    input: unknown,
    conversationId?: string,
    defaultConversationTitle = "SENSITIVE_APPROVAL",
  ) {
    const toolDef = getToolDefinition(toolName);
    if (!toolDef) {
      throw new Error(`Unknown tool: ${toolName}`);
    }

    const toolContext = await buildToolContext(aiContext);
    const parsedInput = toolDef.inputSchema.parse(input);
    const authResult = await toolDef.authorize(toolContext, parsedInput);
    if (!authResult.allowed) {
      throw new Error(`Authorization failed: ${authResult.reason}`);
    }

    const resolvedConversationId =
      conversationId ??
      (await getOrCreateProposalConversation(
        aiContext.userId,
        toolContext.organizationId ?? null,
        defaultConversationTitle,
      ));
    const previewKeys = toolDef.inputSchema instanceof z.ZodObject
      ? Object.keys(toolDef.inputSchema.shape)
      : [];
    return authorizeAndPropose(toolDef, toolContext, parsedInput, resolvedConversationId, previewKeys);
  }

  async confirmAndExecuteTool(
    toolName: string,
    aiContext: AiToolContext,
    executionId: string,
    input: unknown
  ): Promise<ConfirmExecutionOutcome> {
    const toolDef = getToolDefinition(toolName);
    if (!toolDef) {
      throw new Error(`Unknown tool: ${toolName}`);
    }

    const toolContext = await buildToolContext(aiContext);
    return confirmAndExecute(toolDef, toolContext, executionId, input);
  }

  async confirmReviewedProposal(
    aiContext: AiToolContext,
    executionId: string,
    expectedInputHash: string,
  ): Promise<ConfirmExecutionOutcome> {
    const toolContext = await buildToolContext(aiContext);
    return confirmReviewedProposal(getToolDefinition, toolContext, executionId, expectedInputHash);
  }

  async reconcileExecution(aiContext: AiToolContext, executionId: string) {
    const toolContext = await buildToolContext(aiContext);
    return reconcileToolExecution(executionId, toolContext);
  }

  async listProposals(
    aiContext: AiToolContext,
    options?: { status?: "PROPOSED" | "EXECUTED" | "REJECTED" | "EXPIRED" | "FAILED" | "CONFIRMED"; limit?: number },
  ): Promise<SafeProposalView[]> {
    return listActorToolProposals({
      userId: aiContext.userId,
      organizationId: aiContext.organizationId ?? null,
      status: options?.status,
      limit: options?.limit,
    });
  }

  async getProposal(aiContext: AiToolContext, executionId: string): Promise<SafeProposalView | null> {
    return getActorToolProposal(executionId, aiContext.userId, aiContext.organizationId ?? null);
  }

  async rejectTool(aiContext: AiToolContext, executionId: string): Promise<void> {
    await rejectExecution(executionId, aiContext.userId, aiContext.organizationId);
  }
}

let toolRegistryInstance: ToolRegistry | null = null;

export function getToolRegistry(): ToolRegistry {
  if (!toolRegistryInstance) {
    toolRegistryInstance = new ControlledToolRegistry();
  }
  return toolRegistryInstance;
}

export function setToolRegistry(registry: ToolRegistry): void {
  toolRegistryInstance = registry;
}
