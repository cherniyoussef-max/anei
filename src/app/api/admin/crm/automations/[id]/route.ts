import { NextResponse } from "next/server";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { crmAutomationRuleStatuses, crmTemplateParameterModes } from "@/modules/crm/domain/permissions";
import { authorizeAdminCrmOrgAccess } from "@/server/services/crm-advanced-auth";
import { updateCrmAutomationRule } from "@/server/services/crm-automations";
import { getCrmAutomationRuleDetail } from "@/server/queries/crm-advanced";

const idSchema = z.string().uuid();
const orgQuerySchema = z.object({ organizationId: z.string().uuid() });

const updateRuleSchema = z
  .object({
    organizationId: z.string().uuid(),
    name: z.string().trim().min(2).max(120).optional(),
    status: z.enum(crmAutomationRuleStatuses).optional(),
    conditionStageId: z.string().uuid().nullable().optional(),
    conditionTagId: z.string().uuid().nullable().optional(),
    templateId: z.string().min(1).max(256).nullable().optional(),
    templateLanguage: z.string().trim().min(2).max(16).nullable().optional(),
    parameterMode: z.enum(crmTemplateParameterModes).optional(),
    targetTagId: z.string().uuid().nullable().optional(),
  })
  .strict();

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSessionFor("crm.read");
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const id = idSchema.safeParse((await params).id);
  if (!id.success) return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });

  const url = new URL(request.url);
  const parsed = orgQuerySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400 });

  const auth = await authorizeAdminCrmOrgAccess({
    userId: session.user.id,
    platformRole: String(session.user.role),
    adminStaffRoles: session.adminStaffRoles,
    organizationId: parsed.data.organizationId,
    platformPermission: "crm.read",
    minOrgRole: "STAFF",
  });
  if (!auth.allowed) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const detail = await getCrmAutomationRuleDetail(parsed.data.organizationId, id.data);
  if (!detail) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  return NextResponse.json(detail);
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const session = await getAdminSessionFor("crm.manage");
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
  }

  const id = idSchema.safeParse((await params).id);
  if (!id.success) return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });

  const parsed = updateRuleSchema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "INVALID_INPUT", issues: parsed.error.flatten() }, { status: 400 });

  const { organizationId, ...data } = parsed.data;
  const auth = await authorizeAdminCrmOrgAccess({
    userId: session.user.id,
    platformRole: String(session.user.role),
    adminStaffRoles: session.adminStaffRoles,
    organizationId,
    platformPermission: "crm.manage",
    minOrgRole: "STAFF",
  });
  if (!auth.allowed) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const result = await updateCrmAutomationRule(session.user.id, auth.actorRole, organizationId, id.data, data);
  if (result.kind === "forbidden") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (result.kind === "not_found") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (result.kind === "invalid_condition") return NextResponse.json({ error: "INVALID_CONDITION" }, { status: 422 });
  if (result.kind === "invalid_template") return NextResponse.json({ error: "INVALID_TEMPLATE" }, { status: 422 });
  if (result.kind === "invalid_parameters") return NextResponse.json({ error: "INVALID_PARAMETERS" }, { status: 422 });
  if (result.kind === "invalid_target") return NextResponse.json({ error: "INVALID_TARGET" }, { status: 422 });
  if (result.kind !== "ok") return NextResponse.json({ error: "UPDATE_FAILED" }, { status: 409 });

  return NextResponse.json({ ok: true, id: result.id });
}
