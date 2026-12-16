import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/server/db";
import {
  aiToolExecution,
  courses,
  organization,
  organizationMembership,
  personaMembership,
  teacherCourseAssignment,
  user,
} from "@/server/db/schema";
import {
  ControlledToolRegistry,
  getToolDefinition,
  getToolRegistry,
} from "@/server/tools/registry";
import {
  AlreadyCommittedToolError,
  authorizeOrganizationProposalAccess,
  hashToolInput,
  sanitizeToolErrorMessage,
} from "@/server/tools/execution";
import { canManageTeacherAssignments } from "@/modules/lms/domain/permissions";
import { hasAdminPermission } from "@/modules/admin/domain/permissions";
import type { OrganizationRole } from "@/modules/relationships/domain/permissions";
import { getAdminStaffRolesForUser } from "@/server/queries/admin-staff-roles";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { env } from "@/server/env";

export interface ToolActionSessionUser {
  id: string;
  locale?: string | null;
  role?: string | null;
}

export type ToolActionSessionResolver = () => Promise<{ user: ToolActionSessionUser } | null>;

const confirmReviewedRequestSchema = z
  .object({
    executionId: z.string().uuid(),
    expectedInputHash: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
    toolName: z.string().trim().min(1).max(120).optional(),
    arguments: z.record(z.string(), z.unknown()).optional(),
    organizationId: z.string().uuid().nullable().optional(),
  })
  .strict();

const adminConfirmBodySchema = z
  .object({
    expectedInputHash: z.string().regex(/^[a-f0-9]{64}$/i),
    organizationId: z.string().uuid().nullable().optional(),
  })
  .strict();

const adminProposeBodySchema = z
  .object({
    toolName: z.enum(["assign_teacher", "end_teacher_assignment"]),
    organizationId: z.string().uuid(),
    arguments: z.record(z.string(), z.unknown()),
  })
  .strict();

const aiProposeBodySchema = z
  .object({
    toolName: z.string().trim().min(1).max(120),
    organizationId: z.string().uuid().nullable().optional(),
    conversationId: z.string().uuid().optional(),
    arguments: z.record(z.string(), z.unknown()),
  })
  .strict();

const rejectRequestSchema = z
  .object({
    executionId: z.string().uuid(),
    organizationId: z.string().uuid().nullable().optional(),
  })
  .strict();

const orgScopedOnlyBodySchema = z
  .object({
    organizationId: z.string().uuid().nullable().optional(),
  })
  .strict();

const statusQuerySchema = z.enum(["PROPOSED", "CONFIRMED", "EXECUTED", "REJECTED", "FAILED", "EXPIRED"]);

function statusForConfirmError(message: string): number {
  if (message.includes("access denied") || message.includes("Authorization failed")) {
    return 403;
  }
  if (message.includes("expired")) {
    return 410;
  }
  if (
    message.includes("cannot be confirmed") ||
    message.includes("hash mismatch") ||
    message.includes("Tool mismatch") ||
    message.includes("already committed")
  ) {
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

function jsonResponse(payload: unknown, status: number, extraHeaders?: Record<string, string>) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", ...(extraHeaders ?? {}) },
  });
}

async function resolveAdminManagedOrganizations(userId: string) {
  const memberships = await db
    .select({
      organizationId: organization.id,
      organizationName: organization.name,
      role: organizationMembership.role,
    })
    .from(organizationMembership)
    .innerJoin(organization, eq(organizationMembership.organizationId, organization.id))
    .where(
      and(
        eq(organizationMembership.userId, userId),
        eq(organizationMembership.status, "ACTIVE"),
        eq(organization.status, "ACTIVE"),
      ),
    )
    .orderBy(organization.name);

  return memberships.filter((m) => canManageTeacherAssignments(m.role as OrganizationRole));
}

async function resolveExecutionOrganizationForOwner(
  executionId: string,
  userId: string,
): Promise<{ ok: true; organizationId: string | null } | { ok: false }> {
  const [row] = await db
    .select({ userId: aiToolExecution.userId, organizationId: aiToolExecution.organizationId })
    .from(aiToolExecution)
    .where(eq(aiToolExecution.id, executionId))
    .limit(1);

  if (!row || row.userId !== userId) {
    return { ok: false };
  }
  return { ok: true, organizationId: row.organizationId ?? null };
}

export async function handleAuthenticatedToolConfirm(
  request: Request,
  userSession: ToolActionSessionUser,
): Promise<Response> {
  const locale = (userSession.locale ?? "fr") as "fr" | "ar";
  const rawBody = await readLimitedJson<unknown>(request, 4096).catch(() => null);
  const parsed = confirmReviewedRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid request" }, 400);
  }

  const { executionId, expectedInputHash, toolName, arguments: args, organizationId } = parsed.data;
  if (!expectedInputHash && !args) {
    return jsonResponse({ error: "Either expectedInputHash or arguments is required" }, 400);
  }

  let resolvedOrganizationId: string | null | undefined = organizationId;
  if (resolvedOrganizationId === undefined) {
    const owned = await resolveExecutionOrganizationForOwner(executionId, userSession.id);
    if (!owned.ok) {
      return jsonResponse({ error: "Execution not found or access denied" }, 403);
    }
    resolvedOrganizationId = owned.organizationId;
  }

  const orgAccess = await authorizeOrganizationProposalAccess(
    userSession.id,
    resolvedOrganizationId ?? null,
  );
  if (!orgAccess.allowed) {
    return jsonResponse({ error: "Authorization failed: access denied", committed: false }, 403);
  }

  try {
    const registry = new ControlledToolRegistry();
    let result;
    if (expectedInputHash) {
      if (args !== undefined) {
        const [row] = await db
          .select({ toolName: aiToolExecution.toolName })
          .from(aiToolExecution)
          .where(eq(aiToolExecution.id, executionId))
          .limit(1);
        const targetToolName = toolName ?? row?.toolName;
        const toolDef = targetToolName ? getToolDefinition(targetToolName) : undefined;
        if (!toolDef) {
          return jsonResponse({ error: "Execution not found or access denied" }, 403);
        }
        const parsedClientArgs = toolDef.inputSchema.safeParse(args);
        if (!parsedClientArgs.success || hashToolInput(parsedClientArgs.data) !== expectedInputHash) {
          return jsonResponse({ error: "Input hash mismatch: confirmed action does not match reviewed hash" }, 409);
        }
      }
      if (toolName) {
        const [row] = await db
          .select({ toolName: aiToolExecution.toolName })
          .from(aiToolExecution)
          .where(eq(aiToolExecution.id, executionId))
          .limit(1);
        if (row && row.toolName !== toolName) {
          return jsonResponse({ error: "Tool mismatch: confirmed tool does not match proposed action" }, 409);
        }
      }
      result = await registry.confirmReviewedProposal(
        {
          userId: userSession.id,
          locale,
          requestId: executionId,
          organizationId: resolvedOrganizationId,
        },
        executionId,
        expectedInputHash,
      );
    } else {
      const targetToolName = toolName;
      if (!targetToolName) {
        return jsonResponse({ error: "toolName is required when expectedInputHash is omitted" }, 400);
      }
      result = await registry.confirmAndExecuteTool(
        targetToolName,
        {
          userId: userSession.id,
          locale,
          requestId: executionId,
          organizationId: resolvedOrganizationId,
        },
        executionId,
        args,
      );
    }

    return jsonResponse(result, result.success ? 200 : 400);
  } catch (error) {
    if (error instanceof AlreadyCommittedToolError) {
      return jsonResponse(
        {
          error: sanitizeToolErrorMessage(error),
          code: "ALREADY_COMMITTED",
          committed: true,
          status: error.status,
          ledgerStatus: error.ledgerStatus,
        },
        409,
      );
    }
    const safeMessage = sanitizeToolErrorMessage(error);
    return jsonResponse({ error: safeMessage, committed: false }, statusForConfirmError(safeMessage));
  }
}

export async function handleAuthenticatedToolReject(
  request: Request,
  userSession: ToolActionSessionUser,
): Promise<Response> {
  const locale = (userSession.locale ?? "fr") as "fr" | "ar";
  const rawBody = await readLimitedJson<unknown>(request, 1024).catch(() => null);
  const parsed = rejectRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid request" }, 400);
  }

  const { executionId, organizationId } = parsed.data;
  let resolvedOrganizationId: string | null | undefined = organizationId;
  if (resolvedOrganizationId === undefined) {
    const owned = await resolveExecutionOrganizationForOwner(executionId, userSession.id);
    if (!owned.ok) {
      return jsonResponse({ error: "Execution not found or access denied" }, 403);
    }
    resolvedOrganizationId = owned.organizationId;
  }

  const orgAccess = await authorizeOrganizationProposalAccess(
    userSession.id,
    resolvedOrganizationId ?? null,
  );
  if (!orgAccess.allowed) {
    return jsonResponse({ error: "Execution not found or access denied" }, 403);
  }

  try {
    const toolRegistry = getToolRegistry();
    await toolRegistry.rejectTool(
      {
        userId: userSession.id,
        locale,
        requestId: executionId,
        organizationId: resolvedOrganizationId,
      },
      executionId,
    );

    return jsonResponse({ success: true }, 200);
  } catch (error) {
    const safeMessage = sanitizeToolErrorMessage(error);
    return jsonResponse({ error: safeMessage }, statusForRejectError(safeMessage));
  }
}

export async function handleAuthenticatedToolPropose(
  request: Request,
  userSession: ToolActionSessionUser,
): Promise<Response> {
  const locale = (userSession.locale ?? "fr") as "fr" | "ar";
  const rawBody = await readLimitedJson<unknown>(request, 4096).catch(() => null);
  const parsed = aiProposeBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid request" }, 400);
  }

  const { toolName, organizationId, conversationId, arguments: args } = parsed.data;
  const resolvedOrgId = organizationId ?? null;
  try {
    const registry = new ControlledToolRegistry();
    const proposal = await registry.proposeTool(
      toolName,
      { userId: userSession.id, locale, requestId: crypto.randomUUID(), organizationId: resolvedOrgId },
      args,
      conversationId,
    );
    return jsonResponse(proposal, 201);
  } catch (error) {
    const safeMessage = sanitizeToolErrorMessage(error);
    const status = safeMessage.includes("Authorization failed") ? 403 : 400;
    return jsonResponse({ error: safeMessage }, status);
  }
}

export async function handleAuthenticatedToolPendingList(
  request: Request,
  userSession: ToolActionSessionUser,
): Promise<Response> {
  const reqUrl = new URL(request.url);
  const orgParam = reqUrl.searchParams.get("organizationId");
  const statusParam = reqUrl.searchParams.get("status");
  if (orgParam && !z.string().uuid().safeParse(orgParam).success) {
    return jsonResponse({ error: "Invalid organizationId" }, 400);
  }
  const parsedStatus = statusParam ? statusQuerySchema.safeParse(statusParam) : null;
  if (parsedStatus && !parsedStatus.success) {
    return jsonResponse({ error: "Invalid status filter" }, 400);
  }

  const orgAccess = await authorizeOrganizationProposalAccess(userSession.id, orgParam ?? null);
  if (!orgAccess.allowed) {
    return jsonResponse({ error: "Proposal not found or access denied" }, 403);
  }

  const registry = new ControlledToolRegistry();
  const proposals = await registry.listProposals(
    {
      userId: userSession.id,
      locale: (userSession.locale ?? "fr") as "fr" | "ar",
      requestId: crypto.randomUUID(),
      organizationId: orgParam ?? null,
    },
    { status: parsedStatus?.data },
  );
  return jsonResponse({ proposals }, 200);
}

// -----------------------------------------------------------------------------
// First-Party Admin Tool Approval Handlers (/api/admin/tool-approvals/*)
// Works cleanly with ENABLE_AI=false while enforcing Admin RBAC, Org role,
// origin checks, rate limiting, and canonical ControlledToolRegistry isolation.
// -----------------------------------------------------------------------------

async function requireAdminManagerSession(
  resolveSession: ToolActionSessionResolver,
): Promise<{ ok: true; user: ToolActionSessionUser } | { ok: false; response: Response }> {
  const session = await resolveSession();
  if (!session?.user) {
    return { ok: false, response: jsonResponse({ error: "Unauthorized" }, 401) };
  }
  const [liveUser] = await db
    .select({ role: user.role })
    .from(user)
    .where(eq(user.id, session.user.id))
    .limit(1);
  if (!liveUser) {
    return { ok: false, response: jsonResponse({ error: "Forbidden" }, 403) };
  }
  const staffRoles =
    liveUser.role === "ADMIN" ? await getAdminStaffRolesForUser(session.user.id) : [];
  if (!hasAdminPermission(liveUser.role, "relationships.manage", staffRoles)) {
    return { ok: false, response: jsonResponse({ error: "Forbidden" }, 403) };
  }
  return {
    ok: true,
    user: { id: session.user.id, locale: session.user.locale ?? "fr", role: liveUser.role },
  };
}

export async function handleAdminListApprovalsGet(
  request: Request,
  resolveSession: ToolActionSessionResolver,
): Promise<Response> {
  const auth = await requireAdminManagerSession(resolveSession);
  if (!auth.ok) return auth.response;

  const rate = await consumeRateLimit(`admin:${auth.user.id}`, 120, 60);
  if (!rate.allowed) {
    return jsonResponse({ error: "RATE_LIMITED" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }

  const managedOrgs = await resolveAdminManagedOrganizations(auth.user.id);
  const reqUrl = new URL(request.url);
  const orgParam = reqUrl.searchParams.get("organizationId");
  const statusParam = reqUrl.searchParams.get("status");
  const includeOptions = reqUrl.searchParams.get("includeOptions") === "1";

  if (orgParam && !z.string().uuid().safeParse(orgParam).success) {
    return jsonResponse({ error: "Invalid organizationId" }, 400);
  }
  const parsedStatus = statusParam ? statusQuerySchema.safeParse(statusParam) : null;
  if (parsedStatus && !parsedStatus.success) {
    return jsonResponse({ error: "Invalid status filter" }, 400);
  }

  let selectedOrgId: string | null = null;
  if (orgParam) {
    const allowed = managedOrgs.some((m) => m.organizationId === orgParam);
    if (!allowed) {
      return jsonResponse({ error: "Forbidden: no MANAGER+ membership in organization" }, 403);
    }
    selectedOrgId = orgParam;
  } else if (managedOrgs.length > 0) {
    selectedOrgId = managedOrgs[0].organizationId;
  }

  const proposals = selectedOrgId
    ? await new ControlledToolRegistry().listProposals(
        {
          userId: auth.user.id,
          locale: (auth.user.locale ?? "fr") as "fr" | "ar",
          requestId: crypto.randomUUID(),
          organizationId: selectedOrgId,
        },
        { status: parsedStatus?.data },
      )
    : [];

  if (!includeOptions) {
    return jsonResponse({ organizationId: selectedOrgId, organizations: managedOrgs, proposals }, 200);
  }

  const [teacherRows, courseRows, assignmentRows] = await Promise.all([
    db
      .select({ id: user.id, name: user.name })
      .from(personaMembership)
      .innerJoin(user, eq(personaMembership.userId, user.id))
      .where(and(eq(personaMembership.persona, "TEACHER"), eq(personaMembership.status, "ACTIVE")))
      .orderBy(user.name)
      .limit(100),
    db
      .select({ id: courses.id, titleFr: courses.titleFr, titleAr: courses.titleAr })
      .from(courses)
      .orderBy(courses.titleFr)
      .limit(100),
    selectedOrgId
      ? db
          .select({
            id: teacherCourseAssignment.id,
            teacherName: user.name,
            courseTitleFr: courses.titleFr,
            courseTitleAr: courses.titleAr,
          })
          .from(teacherCourseAssignment)
          .innerJoin(user, eq(teacherCourseAssignment.teacherUserId, user.id))
          .innerJoin(courses, eq(teacherCourseAssignment.courseId, courses.id))
          .where(
            and(
              eq(teacherCourseAssignment.organizationId, selectedOrgId),
              eq(teacherCourseAssignment.status, "ACTIVE"),
            ),
          )
          .orderBy(desc(teacherCourseAssignment.createdAt))
          .limit(100)
      : Promise.resolve([]),
  ]);

  return jsonResponse(
    {
      organizationId: selectedOrgId,
      organizations: managedOrgs,
      proposals,
      options: {
        teachers: teacherRows,
        courses: courseRows,
        activeAssignments: assignmentRows,
      },
    },
    200,
  );
}

export async function handleAdminProposeApprovalPost(
  request: Request,
  resolveSession: ToolActionSessionResolver,
): Promise<Response> {
  if (!isTrustedMutation(request)) {
    return jsonResponse({ error: "Untrusted origin" }, 403);
  }
  const auth = await requireAdminManagerSession(resolveSession);
  if (!auth.ok) return auth.response;

  const rate = await consumeRateLimit(`admin:${auth.user.id}`, 120, 60);
  if (!rate.allowed) {
    return jsonResponse({ error: "RATE_LIMITED" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }

  const rawBody = await readLimitedJson<unknown>(request, 4096).catch(() => null);
  const parsed = adminProposeBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid proposal payload" }, 400);
  }

  const { toolName, organizationId, arguments: args } = parsed.data;
  try {
    const proposal = await new ControlledToolRegistry().proposeTool(
      toolName,
      {
        userId: auth.user.id,
        locale: (auth.user.locale ?? "fr") as "fr" | "ar",
        requestId: crypto.randomUUID(),
        organizationId,
      },
      args,
      undefined,
      "ADMIN_APPROVAL_COMPOSER",
    );
    return jsonResponse(proposal, 201);
  } catch (error) {
    const safeMessage = sanitizeToolErrorMessage(error);
    const status = safeMessage.includes("Authorization failed") ? 403 : 400;
    return jsonResponse({ error: safeMessage }, status);
  }
}

export async function handleAdminGetApprovalGet(
  request: Request,
  executionId: string,
  resolveSession: ToolActionSessionResolver,
): Promise<Response> {
  const auth = await requireAdminManagerSession(resolveSession);
  if (!auth.ok) return auth.response;

  if (!z.string().uuid().safeParse(executionId).success) {
    return jsonResponse({ error: "Invalid executionId" }, 400);
  }

  const reqUrl = new URL(request.url);
  const orgParam = reqUrl.searchParams.get("organizationId");
  if (orgParam && !z.string().uuid().safeParse(orgParam).success) {
    return jsonResponse({ error: "Invalid organizationId" }, 400);
  }

  let resolvedOrgId: string | null;
  if (orgParam) {
    resolvedOrgId = orgParam;
  } else {
    const owned = await resolveExecutionOrganizationForOwner(executionId, auth.user.id);
    if (!owned.ok) {
      return jsonResponse({ error: "Proposal not found or access denied" }, 403);
    }
    resolvedOrgId = owned.organizationId;
  }

  if (!resolvedOrgId) {
    return jsonResponse({ error: "Proposal not found or access denied" }, 403);
  }
  const orgAccess = await authorizeOrganizationProposalAccess(auth.user.id, resolvedOrgId);
  if (!orgAccess.allowed) {
    return jsonResponse({ error: "Proposal not found or access denied" }, 403);
  }

  const proposal = await new ControlledToolRegistry().getProposal(
    {
      userId: auth.user.id,
      locale: (auth.user.locale ?? "fr") as "fr" | "ar",
      requestId: executionId,
      organizationId: resolvedOrgId,
    },
    executionId,
  );

  if (!proposal) {
    return jsonResponse({ error: "Proposal not found or access denied" }, 403);
  }

  return jsonResponse({ proposal }, 200);
}

export async function handleAdminConfirmApprovalPost(
  request: Request,
  executionId: string,
  resolveSession: ToolActionSessionResolver,
): Promise<Response> {
  if (!isTrustedMutation(request)) {
    return jsonResponse({ error: "Untrusted origin" }, 403);
  }
  const auth = await requireAdminManagerSession(resolveSession);
  if (!auth.ok) return auth.response;

  const rate = await consumeRateLimit(`admin:${auth.user.id}`, 120, 60);
  if (!rate.allowed) {
    return jsonResponse({ error: "RATE_LIMITED" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }

  if (!z.string().uuid().safeParse(executionId).success) {
    return jsonResponse({ error: "Invalid executionId" }, 400);
  }

  const rawBody = await readLimitedJson<unknown>(request, 1024).catch(() => null);
  const parsed = adminConfirmBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid confirmation request" }, 400);
  }

  let resolvedOrganizationId: string | null | undefined = parsed.data.organizationId;
  if (resolvedOrganizationId === undefined) {
    const owned = await resolveExecutionOrganizationForOwner(executionId, auth.user.id);
    if (!owned.ok) {
      return jsonResponse({ error: "Execution not found or access denied" }, 403);
    }
    resolvedOrganizationId = owned.organizationId;
  }

  if (!resolvedOrganizationId) {
    return jsonResponse({ error: "Execution not found or access denied", committed: false }, 403);
  }
  const orgAccess = await authorizeOrganizationProposalAccess(auth.user.id, resolvedOrganizationId);
  if (!orgAccess.allowed) {
    return jsonResponse({ error: "Execution not found or access denied", committed: false }, 403);
  }

  try {
    const result = await new ControlledToolRegistry().confirmReviewedProposal(
      {
        userId: auth.user.id,
        locale: (auth.user.locale ?? "fr") as "fr" | "ar",
        requestId: executionId,
        organizationId: resolvedOrganizationId,
      },
      executionId,
      parsed.data.expectedInputHash,
    );
    return jsonResponse(result, result.success ? 200 : 400);
  } catch (error) {
    if (error instanceof AlreadyCommittedToolError) {
      return jsonResponse(
        {
          error: sanitizeToolErrorMessage(error),
          code: "ALREADY_COMMITTED",
          committed: true,
          status: error.status,
          ledgerStatus: error.ledgerStatus,
        },
        409,
      );
    }
    const safeMessage = sanitizeToolErrorMessage(error);
    return jsonResponse({ error: safeMessage, committed: false }, statusForConfirmError(safeMessage));
  }
}

export async function handleAdminRejectApprovalPost(
  request: Request,
  executionId: string,
  resolveSession: ToolActionSessionResolver,
): Promise<Response> {
  if (!isTrustedMutation(request)) {
    return jsonResponse({ error: "Untrusted origin" }, 403);
  }
  const auth = await requireAdminManagerSession(resolveSession);
  if (!auth.ok) return auth.response;

  const rate = await consumeRateLimit(`admin:${auth.user.id}`, 120, 60);
  if (!rate.allowed) {
    return jsonResponse({ error: "RATE_LIMITED" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }

  if (!z.string().uuid().safeParse(executionId).success) {
    return jsonResponse({ error: "Invalid executionId" }, 400);
  }

  const rawBody = await readLimitedJson<unknown>(request, 1024).catch(() => ({}));
  const parsed = orgScopedOnlyBodySchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid request" }, 400);
  }

  let resolvedOrganizationId: string | null | undefined = parsed.data.organizationId;
  if (resolvedOrganizationId === undefined) {
    const owned = await resolveExecutionOrganizationForOwner(executionId, auth.user.id);
    if (!owned.ok) {
      return jsonResponse({ error: "Execution not found or access denied" }, 403);
    }
    resolvedOrganizationId = owned.organizationId;
  }

  if (!resolvedOrganizationId) {
    return jsonResponse({ error: "Execution not found or access denied" }, 403);
  }
  const orgAccess = await authorizeOrganizationProposalAccess(auth.user.id, resolvedOrganizationId);
  if (!orgAccess.allowed) {
    return jsonResponse({ error: "Execution not found or access denied" }, 403);
  }

  try {
    await new ControlledToolRegistry().rejectTool(
      {
        userId: auth.user.id,
        locale: (auth.user.locale ?? "fr") as "fr" | "ar",
        requestId: executionId,
        organizationId: resolvedOrganizationId,
      },
      executionId,
    );
    return jsonResponse({ success: true }, 200);
  } catch (error) {
    const safeMessage = sanitizeToolErrorMessage(error);
    return jsonResponse({ error: safeMessage }, statusForRejectError(safeMessage));
  }
}

export async function handleAdminReconcileApprovalPost(
  request: Request,
  executionId: string,
  resolveSession: ToolActionSessionResolver,
): Promise<Response> {
  if (!isTrustedMutation(request)) {
    return jsonResponse({ error: "Untrusted origin" }, 403);
  }
  const auth = await requireAdminManagerSession(resolveSession);
  if (!auth.ok) return auth.response;

  const rate = await consumeRateLimit(`admin:${auth.user.id}`, 120, 60);
  if (!rate.allowed) {
    return jsonResponse({ error: "RATE_LIMITED" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }

  if (!z.string().uuid().safeParse(executionId).success) {
    return jsonResponse({ error: "Invalid executionId" }, 400);
  }

  const rawBody = await readLimitedJson<unknown>(request, 1024).catch(() => ({}));
  const parsed = orgScopedOnlyBodySchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid request" }, 400);
  }

  let resolvedOrganizationId: string | null | undefined = parsed.data.organizationId;
  if (resolvedOrganizationId === undefined) {
    const owned = await resolveExecutionOrganizationForOwner(executionId, auth.user.id);
    if (!owned.ok) {
      return jsonResponse({ error: "Execution not found or access denied" }, 403);
    }
    resolvedOrganizationId = owned.organizationId;
  }

  if (!resolvedOrganizationId) {
    return jsonResponse({ error: "Execution not found or access denied" }, 403);
  }
  const orgAccess = await authorizeOrganizationProposalAccess(auth.user.id, resolvedOrganizationId);
  if (!orgAccess.allowed) {
    return jsonResponse({ error: "Execution not found or access denied" }, 403);
  }

  try {
    const result = await new ControlledToolRegistry().reconcileExecution(
      {
        userId: auth.user.id,
        locale: (auth.user.locale ?? "fr") as "fr" | "ar",
        requestId: executionId,
        organizationId: resolvedOrganizationId,
      },
      executionId,
    );
    return jsonResponse(result, 200);
  } catch (error) {
    const safeMessage = sanitizeToolErrorMessage(error);
    const status = safeMessage.includes("access denied") ? 403 : 409;
    return jsonResponse({ error: safeMessage }, status);
  }
}

export async function handleToolConfirmPost(
  request: Request,
  resolveSession: ToolActionSessionResolver,
): Promise<Response> {
  if (!env.ENABLE_AI) {
    return jsonResponse({ error: "AI feature is disabled" }, 403);
  }
  if (!isTrustedMutation(request)) {
    return jsonResponse({ error: "Untrusted origin" }, 403);
  }
  const session = await resolveSession();
  if (!session?.user) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }
  const rate = await consumeRateLimit(`ai-tools-confirm:${session.user.id}`, 20, 60);
  if (!rate.allowed) {
    return jsonResponse({ error: "RATE_LIMITED" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }
  return handleAuthenticatedToolConfirm(request, session.user);
}

export async function handleToolRejectPost(
  request: Request,
  resolveSession: ToolActionSessionResolver,
): Promise<Response> {
  if (!env.ENABLE_AI) {
    return jsonResponse({ error: "AI feature is disabled" }, 403);
  }
  if (!isTrustedMutation(request)) {
    return jsonResponse({ error: "Untrusted origin" }, 403);
  }
  const session = await resolveSession();
  if (!session?.user) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }
  const rate = await consumeRateLimit(`ai-tools-reject:${session.user.id}`, 20, 60);
  if (!rate.allowed) {
    return jsonResponse({ error: "RATE_LIMITED" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }
  return handleAuthenticatedToolReject(request, session.user);
}

export async function handleToolProposePost(
  request: Request,
  resolveSession: ToolActionSessionResolver,
): Promise<Response> {
  if (!env.ENABLE_AI) {
    return jsonResponse({ error: "AI feature is disabled" }, 403);
  }
  if (!isTrustedMutation(request)) {
    return jsonResponse({ error: "Untrusted origin" }, 403);
  }
  const session = await resolveSession();
  if (!session?.user) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }
  const rate = await consumeRateLimit(`ai-tools-propose:${session.user.id}`, 20, 60);
  if (!rate.allowed) {
    return jsonResponse({ error: "RATE_LIMITED" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }
  return handleAuthenticatedToolPropose(request, session.user);
}

export async function handleToolPendingGet(
  request: Request,
  resolveSession: ToolActionSessionResolver,
): Promise<Response> {
  if (!env.ENABLE_AI) {
    return jsonResponse({ error: "AI feature is disabled" }, 403);
  }
  const session = await resolveSession();
  if (!session?.user) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }
  const rate = await consumeRateLimit(`ai-tools-pending:${session.user.id}`, 60, 60);
  if (!rate.allowed) {
    return jsonResponse({ error: "RATE_LIMITED" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }
  return handleAuthenticatedToolPendingList(request, session.user);
}
