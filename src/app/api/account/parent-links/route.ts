import { NextResponse } from "next/server";
import { getFreshSession } from "@/server/auth/session";
import { getStudentFamilyAccessOverview } from "@/server/queries/relationships";

export async function GET() {
  const session = await getFreshSession();
  if (!session) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  if (["ADMIN", "SUPER_ADMIN"].includes(String(session.user.role))) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const overview = await getStudentFamilyAccessOverview(session.user.id);
  return NextResponse.json({ ok: true, ...overview }, { status: 200 });
}
