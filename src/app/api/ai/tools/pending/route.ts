import { getFreshSession } from "@/server/auth/session";
import { env } from "@/server/env";
import { handleAuthenticatedToolPendingList } from "@/server/tools/http-handlers";

export async function GET(request: Request): Promise<Response> {
  if (!env.ENABLE_AI) {
    return new Response(JSON.stringify({ error: "AI feature is disabled" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }
  const session = await getFreshSession();
  if (!session?.user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  return handleAuthenticatedToolPendingList(request, session.user);
}
