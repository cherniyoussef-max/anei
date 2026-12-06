import { NextResponse } from "next/server";
import { z } from "zod";
import { getFreshSession } from "@/server/auth/session";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { hasActivePersona } from "@/server/queries/personas";
import { cancelParentLinkInvitation } from "@/server/services/relationships";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";

const uuidSchema = z.string().uuid();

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

  const rate = await consumeRateLimit(`parent-cancel-invite:${session.user.id}`, 20, 60);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const isParent = await hasActivePersona(session.user.id, "PARENT");
  const isAdmin = ["ADMIN", "SUPER_ADMIN"].includes(String(session.user.role));
  if (!isParent && !isAdmin) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const rawId = (await params).id;
  const idParsed = uuidSchema.safeParse(rawId);
  if (!idParsed.success) {
    return NextResponse.json({ error: "INVALID_INVITATION_ID" }, { status: 400 });
  }

  const result = await cancelParentLinkInvitation({
    actorUserId: session.user.id,
    invitationId: idParsed.data,
    isAdmin,
  });

  if (result.kind === "not_found") {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  if (result.kind === "forbidden") {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  if (result.kind === "not_pending") {
    return NextResponse.json(
      { error: "INVALID_STATUS", currentStatus: result.status },
      { status: 409 },
    );
  }

  return NextResponse.json({ ok: true, id: result.id }, { status: 200 });
}
