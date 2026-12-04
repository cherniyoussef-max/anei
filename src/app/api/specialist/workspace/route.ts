import { NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { hasActivePersona } from "@/server/queries/personas";
import { getSpecialistWorkspaceData } from "@/server/services/inclusive-ecosystem";

export async function GET(_request: Request) {
  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
  }
  if (!(await hasActivePersona(session.user.id, "SPECIALIST"))) {
    return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403 });
  }

  try {
    const data = await getSpecialistWorkspaceData(session.user.id);
    return NextResponse.json({ ok: true, data });
  } catch (error) {
    console.error("[SpecialistWorkspace GET error]:", error);
    return NextResponse.json({ ok: false, error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
