import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSessionFor } from "@/server/auth/admin";
import { crmReportWindows } from "@/modules/crm/domain/permissions";
import { authorizeAdminCrmOrgAccess } from "@/server/services/crm-advanced-auth";
import { getCrmPipelineReport } from "@/server/queries/crm-advanced";

const reportQuerySchema = z.object({
  organizationId: z.string().uuid(),
  window: z.enum(crmReportWindows).default("30d"),
});

export async function GET(request: Request) {
  const session = await getAdminSessionFor("crm.read");
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const url = new URL(request.url);
  const parsed = reportQuerySchema.safeParse(Object.fromEntries(url.searchParams));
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

  const report = await getCrmPipelineReport(parsed.data.organizationId, parsed.data.window);
  return NextResponse.json(report);
}
