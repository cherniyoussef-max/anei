import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { expireBookingHolds } from "@/server/practitioners/booking-holds";
import { reconcileBookingRefunds } from "@/server/practitioners/booking-cancellation";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  const authorization = request.headers.get("authorization") ?? "";
  if (!secret || !timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`))) {
    return NextResponse.json(
      { ok: false, error: "UNAUTHORIZED" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const summary = await expireBookingHolds();
  const refundReconcile = await reconcileBookingRefunds();

  return NextResponse.json(
    {
      ok: true,
      ...summary,
      refundReconcile,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
