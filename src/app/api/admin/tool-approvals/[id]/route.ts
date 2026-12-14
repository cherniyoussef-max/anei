import { getAdminSessionFor } from "@/server/auth/admin";
import { handleAdminGetApprovalGet } from "@/server/tools/http-handlers";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return handleAdminGetApprovalGet(request, id, () => getAdminSessionFor("relationships.manage"));
}
