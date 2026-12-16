import { NextResponse } from "next/server";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { crmTemplateParameterModes } from "@/modules/crm/domain/permissions";
import { authorizeAdminCrmOrgAccess } from "@/server/services/crm-advanced-auth";
import { previewCrmBroadcast } from "@/server/services/crm-broadcasts";

const segmentFilterSchema = z
  .object({
    stageId: z.string().uuid().optional(),
    tagId: z.string().uuid().optional(),
  })
  .strict();

const previewSchema = z
  .object({
    organizationId: z.string().uuid(),
    templateId: z.string().min(1).max(256),
    language: z.string().trim().min(2).max(16),
    parameterMode: z.enum(crmTemplateParameterModes).default("NONE"),
    segmentFilter: segmentFilterSchema.default({}),
  })
  .strict();

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const session = await getAdminSessionFor("crm.read");
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
  }

  const parsed = previewSchema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "INVALID_INPUT", issues: parsed.error.flatten() }, { status: 400 });

  const { organizationId, ...data } = parsed.data;
  const auth = await authorizeAdminCrmOrgAccess({
    userId: session.user.id,
    platformRole: String(session.user.role),
    adminStaffRoles: session.adminStaffRoles,
    organizationId,
    platformPermission: "crm.read",
    minOrgRole: "STAFF",
  });
  if (!auth.allowed) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const result = await previewCrmBroadcast(auth.actorRole, organizationId, data);
  if (result.kind === "forbidden") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (result.kind === "no_account") return NextResponse.json({ error: "NO_ACCOUNT" }, { status: 422 });
  if (result.kind === "invalid_template") return NextResponse.json({ error: "INVALID_TEMPLATE" }, { status: 422 });
  if (result.kind === "invalid_parameters") return NextResponse.json({ error: "INVALID_PARAMETERS" }, { status: 422 });
  if (result.kind === "invalid_filter") return NextResponse.json({ error: "INVALID_FILTER", field: result.field }, { status: 422 });

  return NextResponse.json(result);
}
