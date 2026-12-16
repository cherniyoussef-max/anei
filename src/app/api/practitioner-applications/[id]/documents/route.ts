import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { getFreshSession } from "@/server/auth/session";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";
import {
  APPLICATION_DOCUMENT_MAX_BYTES,
  DOCUMENT_TYPES,
} from "@/server/practitioner-applications/constants";
import { uploadApplicationDocument } from "@/server/practitioner-applications/service";

const noStore = { "Cache-Control": "private, no-store" } as const;
const idSchema = z.string().uuid();
const docTypeSchema = z.enum(DOCUMENT_TYPES);

function parseOptionalDate(raw: FormDataEntryValue | null): Date | null | "INVALID" {
  if (!raw || typeof raw !== "string" || !raw.trim()) return null;
  const d = new Date(raw.trim());
  if (!Number.isFinite(d.getTime())) return "INVALID";
  return d;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ ok: false, error: "UNTRUSTED_ORIGIN" }, { status: 403, headers: noStore });
  }
  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;

  const session = await getFreshSession();
  if (!session) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401, headers: noStore });
  }
  if (await isImpersonationActive(await headers())) {
    return NextResponse.json(
      { ok: false, error: "MUTATION_BLOCKED_IN_IMPERSONATION" },
      { status: 403, headers: noStore },
    );
  }

  const rate = await consumeRateLimit(`practitioner-doc-upload:${session.user.id}`, 30, 3600);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED" },
      { status: 429, headers: { ...noStore, "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const { id: rawId } = await params;
  const idParsed = idSchema.safeParse(rawId);
  if (!idParsed.success) {
    return NextResponse.json({ ok: false, error: "INVALID_ID" }, { status: 400, headers: noStore });
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > APPLICATION_DOCUMENT_MAX_BYTES + 256 * 1024) {
      return NextResponse.json({ ok: false, error: "FILE_TOO_LARGE" }, { status: 413, headers: noStore });
    }
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "INVALID_FORM_DATA" }, { status: 400, headers: noStore });
  }

  const file = formData.get("file");
  if (!file || typeof file === "string" || !(file instanceof Blob)) {
    return NextResponse.json({ ok: false, error: "MISSING_FILE" }, { status: 400, headers: noStore });
  }

  if (file.size <= 0 || file.size > APPLICATION_DOCUMENT_MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "INVALID_FILE_SIZE" }, { status: 400, headers: noStore });
  }

  const typeParsed = docTypeSchema.safeParse(String(formData.get("type") ?? ""));
  if (!typeParsed.success) {
    return NextResponse.json({ ok: false, error: "INVALID_DOCUMENT_TYPE" }, { status: 400, headers: noStore });
  }

  const issuedAt = parseOptionalDate(formData.get("issuedAt"));
  const expiresAt = parseOptionalDate(formData.get("expiresAt"));
  if (issuedAt === "INVALID" || expiresAt === "INVALID") {
    return NextResponse.json({ ok: false, error: "INVALID_DATE" }, { status: 400, headers: noStore });
  }

  const replaceDocRaw = formData.get("replaceDocumentId");
  const replaceDocumentId =
    typeof replaceDocRaw === "string" && idSchema.safeParse(replaceDocRaw).success ? replaceDocRaw : null;

  const originalName = "name" in file && typeof (file as File).name === "string" ? (file as File).name : "document";
  const bytes = new Uint8Array(await file.arrayBuffer());

  const result = await uploadApplicationDocument({
    userId: session.user.id,
    applicationId: idParsed.data,
    type: typeParsed.data,
    originalName,
    bytes,
    issuedAt,
    expiresAt,
    replaceDocumentId,
  });

  if (!result.ok) {
    const status =
      result.error === "NOT_FOUND"
        ? 404
        : result.error === "FORBIDDEN" || result.error === "PREVIEW_READ_ONLY"
          ? 403
          : result.error === "UNSUPPORTED_MEDIA_TYPE"
            ? 415
            : 400;
    return NextResponse.json({ ok: false, error: result.error }, { status, headers: noStore });
  }

  return NextResponse.json({ ok: true, document: result.document }, { status: 201, headers: noStore });
}
