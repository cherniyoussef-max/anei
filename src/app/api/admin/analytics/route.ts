import { handleAdminAnalyticsRequest } from "@/server/services/admin-analytics-http";

export async function GET(request: Request) {
  return handleAdminAnalyticsRequest(request, "overview");
}
