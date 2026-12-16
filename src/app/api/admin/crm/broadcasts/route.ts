import { NextResponse } from "next/server";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { crmTemplateParameterModes } from "@/modules/crm/domain/permissions";
import { authorizeAdminCrmOrgAccess } from "@/server/services/crm-advanced-auth";
import { createAndQueueCrmBroadcast } from "@/server/services/crm-broadcasts";
import { getCrmBroadcastDetail, listCrmBroadcasts } from "@/server/queries/crm-advanced";

const listQuerySchema = z.object({
  organizationId: z.string().uuid(),
  broadcastId: z.string().uuid().optional(),
});

const segmentFilterSchema = z
  .object({
    stageId: z.string().uuid().optional(),
    tagId: z.string().uuid().optional(),
  })
  .strict();

const createBroadcastSchema = z
  .object({
    organizationId: z.string().uuid(),
    name: z.string().trim().min(2).max(120),
    templateId: z.string().min(1).max(256),
    language: z.string().trim().min(2).max(16),
    parameterMode: z.enum(crmTemplateParameterModes).default("NONE"),
    segmentFilter: segmentFilterSchema.default({}),
    requestId: z.string().trim().min(8).max(128).optional(),
  })
  .strict();

export async function GET(request: Request) {
  const session = await getAdminSessionFor("crm.read");
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const url = new URL(request.url);
  const parsed = listQuerySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return NextResponse.json({ error: "INVALID_INPUT", issues: parsed.error.flatten() }, { status: 400 });

  const auth = await authorizeAdminCrmOrgAccess({
    userId: session.user.id,
    platformRole: String(session.user.role),
    adminStaffRoles: session.adminStaffRoles,
    organizationId: parsed.data.organizationId,
    platformPermission: "crm.read",
    minOrgRole: "STAFF",
  });
  if (!auth.allowed) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  if (parsed.data.broadcastId) {
    const detail = await getCrmBroadcastDetail(parsed.data.organizationId, parsed.data.broadcastId);
    if (!detail) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    return NextResponse.json(detail);
  }

  const list = await listCrmBroadcasts(parsed.data.organizationId);
  return NextResponse.json(list);
}

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const session = await getAdminSessionFor("crm.manage");
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
  }

  const parsed = createBroadcastSchema.safeParse(await readLimitedJson(request).catch(() => null));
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

  const result = await createAndQueueCrmBroadcast(session.user.id, auth.actorRole, organizationId, data);
  if (result.kind === "forbidden") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (result.kind === "no_account") return NextResponse.json({ error: "NO_ACCOUNT" }, { status: 422 });
  if (result.kind === "invalid_template") return NextResponse.json({ error: "INVALID_TEMPLATE" }, { status: 422 });
  if (result.kind === "invalid_parameters") return NextResponse.json({ error: "INVALID_PARAMETERS" }, { status: 422 });
  if (result.kind === "invalid_filter") return NextResponse.json({ error: "INVALID_FILTER", field: result.field }, { status: 422 });
  if (result.kind === "empty_audience") return NextResponse.json({ error: "EMPTY_AUDIENCE" }, { status: 422 });
  if (result.kind === "daily_limit_exceeded") {
    return NextResponse.json(
      {
        error: "DAILY_LIMIT_EXCEEDED",
        limit: result.limit,
        usedToday: result.usedToday,
        requested: result.requested,
        remaining: result.remaining,
        dailyWindowKey: result.dailyWindowKey,
      },
      { status: 429 },
    );
  }

  return NextResponse.json(
    {
      id: result.id,
      created: result.created,
      totalTargeted: result.totalTargeted,
      dailyWindowKey: result.dailyWindowKey,
    },
    { status: result.created ? 201 : 200 },
  );
}
