import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { openApplicationDocumentAsAdmin } from "@/server/practitioner-applications/service";

const noStore = { "Cache-Control": "private, no-store" } as const;
const idSchema = z.string().uuid();
const schema = z.object({
  reason: z.string().trim().min(3).max(500),
}).strict();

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

  const result = await openApplicationDocumentAsAdmin({
    applicationId: appIdParsed.data,
    documentId: docIdParsed.data,
    adminUserId: session.user.id,
    reason: parsed.data.reason,
  });

  if (!result.ok) {
    const status =
      result.error === "OWN_APPLICATION"
        ? 403
        : result.error === "NOT_FOUND"
          ? 404
          : result.error === "DOCUMENT_PURGED"
            ? 410
            : 400;
    return NextResponse.json({ ok: false, error: result.error }, { status, headers: noStore });
  }

  return NextResponse.json(
    { ok: true, signedUrl: result.signedUrl, expiresAt: result.expiresAt },
    { status: 200, headers: noStore },
  );
}
