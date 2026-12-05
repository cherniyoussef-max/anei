import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runOutboxCycle } from "@/server/queue/worker-engine";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const digest = (value: string) => createHash("sha256").update(value).digest();

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization");
  if (!secret || !authorization || !timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const results = await Promise.all(Array.from({ length: 4 }, () =>
    runOutboxCycle({ eventType: "CONTACT_EMAIL_SEND", batchSize: 1 })
  ));
  return NextResponse.json({
    claimed: results.reduce((sum, result) => sum + result.claimed, 0),
    succeeded: results.reduce((sum, result) => sum + result.succeeded, 0),
  });
}
