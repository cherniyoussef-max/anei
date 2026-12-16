import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSessionFor } from "@/server/auth/admin";
import { getAdminApplicationDetail } from "@/server/practitioner-applications/service";

const noStore = { "Cache-Control": "private, no-store" } as const;
const idSchema = z.string().uuid();

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getAdminSessionFor("verification.manage");
  if (!session) {
    return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403, headers: noStore });
  }

  const { id: rawId } = await params;
  const parsed = idSchema.safeParse(rawId);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "INVALID_ID" }, { status: 400, headers: noStore });
  }

  const detail = await getAdminApplicationDetail(parsed.data);
  if (!detail) {
    return NextResponse.json({ ok: false, error: "NOT_FOUND" }, { status: 404, headers: noStore });
  }

  return NextResponse.json({ ok: true, ...detail }, { status: 200, headers: noStore });
}
