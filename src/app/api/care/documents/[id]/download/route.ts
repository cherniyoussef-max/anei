import { NextResponse } from "next/server";
import { getFreshSession } from "@/server/auth/session";
import { env } from "@/server/env";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { authorizeCareDocumentDownload } from "@/server/services/care-notes-documents";

const PRIVATE_NO_STORE = "private, no-store, no-cache, must-revalidate";

function safeDispositionFilename(filename: string): string {
  const normalized = filename
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return (normalized || "document.pdf").slice(0, 120);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getFreshSession();
  if (!session) {
    return NextResponse.json(
      { error: "UNAUTHORIZED" },
      { status: 401, headers: { "Cache-Control": PRIVATE_NO_STORE } },
    );
  }

  const rate = await consumeRateLimit(`care-doc-download:${session.user.id}`, 60, 60);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      {
        status: 429,
        headers: {
          "Retry-After": String(rate.retryAfterSeconds),
          "Cache-Control": PRIVATE_NO_STORE,
        },
      },
    );
  }

  const { id: documentId } = await params;
  const result = await authorizeCareDocumentDownload(session.user.id, documentId);

  if (result.kind === "not_found") {
    return NextResponse.json(
      { error: "NOT_FOUND" },
      { status: 404, headers: { "Cache-Control": PRIVATE_NO_STORE } },
    );
  }

  if (result.kind === "forbidden") {
    return NextResponse.json(
      { error: "FORBIDDEN" },
      { status: 403, headers: { "Cache-Control": PRIVATE_NO_STORE } },
    );
  }

  const requestUrl = new URL(request.url);
  if (requestUrl.searchParams.get("raw") === "1") {
    let bytes: Uint8Array | null = null;
    if (env.STORAGE_PROVIDER === "s3-compatible") {
      const { getPrivateObjectBytes } = await import("@/server/storage");
      const fetched = await getPrivateObjectBytes(result.document.objectKey);
      bytes = fetched?.bytes ?? null;
    } else {
      const { getFullFileData } = await import("@/server/storage/app-storage");
      const stored = await getFullFileData(result.document.objectKey);
      bytes = stored ? new Uint8Array(stored) : null;
    }

    if (!bytes) {
      return NextResponse.json(
        { error: "FILE_NOT_AVAILABLE" },
        { status: 404, headers: { "Cache-Control": PRIVATE_NO_STORE } },
      );
    }

    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": result.document.mimeType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${safeDispositionFilename(result.document.fileName)}"`,
        "Cache-Control": PRIVATE_NO_STORE,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  return NextResponse.json(
    {
      ok: true,
      downloadUrl: `/api/care/documents/${result.document.id}/download?raw=1`,
      fileName: result.document.fileName,
    },
    { status: 200, headers: { "Cache-Control": PRIVATE_NO_STORE } },
  );
}
