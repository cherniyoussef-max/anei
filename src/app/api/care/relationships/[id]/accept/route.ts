import { NextResponse } from "next/server";
import { z } from "zod";
import { getFreshSession } from "@/server/auth/session";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { hasActivePersona } from "@/server/queries/personas";
import { acceptCareRelationship } from "@/server/services/care-relationships";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  const session = await getFreshSession();
  if (!session) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  if (await isImpersonationActive(request.headers)) {
    return NextResponse.json({ error: "IMPERSONATION_READ_ONLY" }, { status: 403 });
  }

  const rate = await consumeRateLimit(`care-accept:${session.user.id}`, 20, 60);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const isSpecialist = await hasActivePersona(session.user.id, "SPECIALIST");
  if (!isSpecialist) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const rawId = (await params).id;
  const idParsed = z.string().min(1).safeParse(rawId);
  if (!idParsed.success) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  }

  const result = await acceptCareRelationship(session.user.id, idParsed.data);

  if (result.kind === "not_found") {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  if (result.kind === "forbidden") {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  if (result.kind === "authorization_invalidated") {
    return NextResponse.json(
      { error: "REQUEST_AUTHORIZATION_REVOKED", currentStatus: "CANCELLED" },
      { status: 409 },
    );
  }
  if (result.kind === "invalid_status") {
    return NextResponse.json(
      { error: "INVALID_STATUS", currentStatus: result.currentStatus },
      { status: 409 },
    );
  }

  return NextResponse.json(
    { ok: true, id: result.id, conversationId: result.conversationId },
    { status: 200 },
  );
}
