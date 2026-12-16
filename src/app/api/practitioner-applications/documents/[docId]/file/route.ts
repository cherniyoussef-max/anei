import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db";
import { applicationDocument } from "@/server/db/schema";
import { getFreshSession } from "@/server/auth/session";
import { hasAdminPermission } from "@/modules/admin/domain/permissions";
import { consumeRateLimit } from "@/server/security/rate-limit";
import {
  readApplicationDocumentBytes,
  verifyDocumentSignedToken,
} from "@/server/practitioner-applications/storage";

const PRIVATE_NO_STORE = "private, no-store, no-cache, must-revalidate";
const idSchema = z.string().uuid();

function safeDispositionFilename(filename: string): string {
  const normalized = filename
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return (normalized || "document").slice(0, 120);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ docId: string }> },
) {
  const session = await getFreshSession();
  if (!session) {
    return NextResponse.json(
      { ok: false, error: "UNAUTHORIZED" },
      { status: 401, headers: { "Cache-Control": PRIVATE_NO_STORE } },
    );
  }

  const rate = await consumeRateLimit(`practitioner-doc-read:${session.user.id}`, 120, 60);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED" },
      {
        status: 429,
        headers: {
          "Retry-After": String(rate.retryAfterSeconds),
          "Cache-Control": PRIVATE_NO_STORE,
        },
      },
    );
  }

  const { docId: rawDocId } = await params;
  const parsedId = idSchema.safeParse(rawDocId);
  if (!parsedId.success) {
    return NextResponse.json(
      { ok: false, error: "INVALID_ID" },
      { status: 400, headers: { "Cache-Control": PRIVATE_NO_STORE } },
    );
  }

  const url = new URL(request.url);
  const token = url.searchParams.get("token");

  const [doc] = await db
    .select()
    .from(applicationDocument)
    .where(eq(applicationDocument.id, parsedId.data))
    .limit(1);

  if (!doc) {
    return NextResponse.json(
      { ok: false, error: "NOT_FOUND" },
      { status: 404, headers: { "Cache-Control": PRIVATE_NO_STORE } },
    );
  }

  const isOwner = doc.userId === session.user.id;
  const isVerificationAdmin = hasAdminPermission(
    String(session.user.role),
    "verification.manage",
    session.adminStaffRoles,
  );

  if (token) {
    const verified = verifyDocumentSignedToken(token, doc.id);
    if (!verified.ok) {
      return NextResponse.json(
        { ok: false, error: verified.reason === "EXPIRED" ? "SIGNED_URL_EXPIRED" : "INVALID_SIGNED_URL" },
        { status: 403, headers: { "Cache-Control": PRIVATE_NO_STORE } },
      );
    }
    if (verified.payload.actorId !== session.user.id) {
      return NextResponse.json(
        { ok: false, error: "FORBIDDEN" },
        { status: 403, headers: { "Cache-Control": PRIVATE_NO_STORE } },
      );
    }
    if (!isOwner && !isVerificationAdmin) {
      return NextResponse.json(
        { ok: false, error: "FORBIDDEN" },
        { status: 403, headers: { "Cache-Control": PRIVATE_NO_STORE } },
      );
    }
  } else if (!isOwner) {
    // Non-owners (including admins without an audit-logged signed token) are forbidden
    return NextResponse.json(
      { ok: false, error: "FORBIDDEN" },
      { status: 403, headers: { "Cache-Control": PRIVATE_NO_STORE } },
    );
  }

  if (doc.deletedFromStorageAt) {
    return NextResponse.json(
      { ok: false, error: "DOCUMENT_PURGED" },
      { status: 410, headers: { "Cache-Control": PRIVATE_NO_STORE } },
    );
  }

  const bytes = await readApplicationDocumentBytes(doc.objectKey);
  if (!bytes) {
    return NextResponse.json(
      { ok: false, error: "FILE_NOT_AVAILABLE" },
      { status: 404, headers: { "Cache-Control": PRIVATE_NO_STORE } },
    );
  }

  const disposition = url.searchParams.get("download") === "1" ? "attachment" : "inline";

  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      "Content-Type": doc.mime,
      "Content-Length": String(bytes.length),
      "Content-Disposition": `${disposition}; filename="${safeDispositionFilename(doc.originalName)}"`,
      "Cache-Control": PRIVATE_NO_STORE,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
