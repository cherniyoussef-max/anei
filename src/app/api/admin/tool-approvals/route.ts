import { NextResponse } from "next/server";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { isTrustedMutation } from "@/server/security/origin";
import { handleAdminListApprovalsGet, handleAdminProposeApprovalPost } from "@/server/tools/http-handlers";

export async function GET(request: Request): Promise<Response> {
  return handleAdminListApprovalsGet(request, () => getAdminSessionFor("relationships.manage"));
}

export async function POST(request: Request): Promise<Response> {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "Untrusted origin" }, { status: 403 });
  }
  const session = await getAdminSessionFor("relationships.manage");
  if (!session?.user) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }
  return handleAdminProposeApprovalPost(request, async () => session);
}
