import { NextResponse } from "next/server";
import { getAdminSessionFor } from "@/server/auth/admin";
import { getAdminVerificationBoardData } from "@/server/practitioner-applications/service";
import type {
  ApplicationPath,
  PractitionerTarget,
} from "@/server/practitioner-applications/constants";

const noStore = { "Cache-Control": "private, no-store" } as const;

export async function GET(request: Request) {
  const session = await getAdminSessionFor("verification.manage");
  if (!session) {
    return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403, headers: noStore });
  }

  const url = new URL(request.url);
  const rawTarget = url.searchParams.get("target");
  const rawPath = url.searchParams.get("path");
  const rawMinDays = url.searchParams.get("minWaitingDays");
  const q = url.searchParams.get("q");

  const target: PractitionerTarget | "ALL" =
    rawTarget === "AVS" || rawTarget === "SPECIALIST" ? rawTarget : "ALL";
  const path: ApplicationPath | "ALL" =
    rawPath === "TRACK" || rawPath === "EQUIVALENCE" ? rawPath : "ALL";
  const parsedMinDays = rawMinDays ? Number(rawMinDays) : null;
  const minWaitingDays =
    parsedMinDays !== null && Number.isFinite(parsedMinDays) && parsedMinDays > 0
      ? Math.trunc(parsedMinDays)
      : null;

  const data = await getAdminVerificationBoardData({
    target,
    path,
    minWaitingDays,
    q,
  });

  return NextResponse.json({ ok: true, ...data }, { status: 200, headers: noStore });
}
