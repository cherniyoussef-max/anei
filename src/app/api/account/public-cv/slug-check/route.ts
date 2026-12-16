import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/server/auth/api-session";
import { checkPublicCvSlugAvailability } from "@/server/public-cv/service";
import { consumeRateLimit } from "@/server/security/rate-limit";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request.headers);
  if (!session) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const rate = await consumeRateLimit(`public-cv-slug-check:${session.user.id}`, 60, 60);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const url = new URL(request.url);
  const slug = url.searchParams.get("slug") ?? "";
  const result = await checkPublicCvSlugAvailability(session.user.id, slug);
  return NextResponse.json(result);
}
