import { NextResponse } from "next/server";
import { getFreshSession } from "@/server/auth/session";
import { hasActivePersona } from "@/server/queries/personas";
import { getSharedDocumentsForChild } from "@/server/queries/care-notes-documents";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getFreshSession();
  if (!session) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  if (!(await hasActivePersona(session.user.id, "PARENT"))) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const { id: childId } = await params;
  const docs = await getSharedDocumentsForChild(childId, session.user.id);

  if (!docs) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  return NextResponse.json({ ok: true, documents: docs });
}
