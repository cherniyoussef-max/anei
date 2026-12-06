import { NextResponse } from "next/server";
import { z } from "zod";
import { getFreshSession } from "@/server/auth/session";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { respondToParentLinkInvitation } from "@/server/services/relationships";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { readLimitedJson } from "@/server/security/request-body";

const uuidSchema = z.string().uuid();

const respondSchema = z
  .object({
    decision: z.enum(["APPROVE", "DECLINE"]),
    token: z.string().trim().min(10).max(256).optional(),
  })
  .strict();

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

  if (["ADMIN", "SUPER_ADMIN"].includes(String(session.user.role))) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const rate = await consumeRateLimit(`account-parent-link-respond:${session.user.id}`, 20, 60);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const rawId = (await params).id;
  const idParsed = uuidSchema.safeParse(rawId);
  if (!idParsed.success) {
    return NextResponse.json({ error: "INVALID_INVITATION_ID" }, { status: 400 });
  }

  const parsed = respondSchema.safeParse(
    await readLimitedJson(request).catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const result = await respondToParentLinkInvitation({
    actorUserId: session.user.id,
    invitationId: idParsed.data,
    decision: parsed.data.decision,
    rawToken: parsed.data.token,
  });

  if (result.kind === "not_found") {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  if (result.kind === "forbidden" || result.kind === "invalid_token") {
    return NextResponse.json(
      { error: result.kind === "invalid_token" ? "INVALID_TOKEN" : "FORBIDDEN" },
      { status: 403 },
    );
  }
  if (result.kind === "expired") {
    return NextResponse.json({ error: "INVITATION_EXPIRED" }, { status: 410 });
  }
  if (result.kind === "revoked") {
    return NextResponse.json({ error: "LINK_REVOKED" }, { status: 409 });
  }
  if (result.kind === "already_resolved") {
    return NextResponse.json(
      { error: "INVITATION_ALREADY_RESOLVED", status: result.status },
      { status: 409 },
    );
  }
  if (result.kind === "invalid_persona") {
    return NextResponse.json({ error: "INVALID_PERSONA" }, { status: 409 });
  }

  return NextResponse.json(
    { ok: true, decision: result.decision, linkId: result.linkId },
    { status: 200 },
  );
}
