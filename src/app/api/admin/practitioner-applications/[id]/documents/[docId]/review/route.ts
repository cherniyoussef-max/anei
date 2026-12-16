import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { reviewApplicationDocument } from "@/server/practitioner-applications/service";

const noStore = { "Cache-Control": "private, no-store" } as const;
const idSchema = z.string().uuid();
const schema = z
  .object({
    decision: z.enum(["ACCEPTED", "REJECTED"]),
    reason: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; docId: string }> },
) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ ok: false, error: "UNTRUSTED_ORIGIN" }, { status: 403, headers: noStore });
  }

  const session = await getAdminSessionFor("verification.manage");
  if (!session) {
    return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403, headers: noStore });
  }
  if (await isImpersonationActive(await headers())) {
    return NextResponse.json(
      { ok: false, error: "MUTATION_BLOCKED_IN_IMPERSONATION" },
      { status: 403, headers: noStore },
    );
  }

  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED" },
      { status: 429, headers: { ...noStore, "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const { id: rawId, docId: rawDocId } = await params;
  const appIdParsed = idSchema.safeParse(rawId);
  const docIdParsed = idSchema.safeParse(rawDocId);
  if (!appIdParsed.success || !docIdParsed.success) {
    return NextResponse.json({ ok: false, error: "INVALID_ID" }, { status: 400, headers: noStore });
  }

  const rawBody = await readLimitedJson(request).catch(() => null);
  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400, headers: noStore },
    );
  }

  const result = await reviewApplicationDocument({
    applicationId: appIdParsed.data,
    documentId: docIdParsed.data,
    adminUserId: session.user.id,
    decision: parsed.data.decision,
    reason: parsed.data.reason,
  });

  if (!result.ok) {
    const status =
      result.error === "OWN_APPLICATION"
        ? 403
        : result.error === "NOT_FOUND" || result.error === "DOCUMENT_NOT_FOUND"
          ? 404
          : result.error === "REJECTION_REASON_REQUIRED"
            ? 400
            : 409;
    return NextResponse.json({ ok: false, error: result.error }, { status, headers: noStore });
  }

  return NextResponse.json(result, { status: 200, headers: noStore });
}
