import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { env } from "@/server/env";
import { cleanupR2AbandonedAndStaleAssets } from "@/server/media/cloudflare-stream";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function digest(value: string) {
  return createHash("sha256").update(value, "utf8").digest();
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization") ?? "";
  if (!secret || !timingSafeEqual(digest(authHeader), digest(`Bearer ${secret}`))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  if (env.STORAGE_PROVIDER !== "s3-compatible") {
    return NextResponse.json(
      { ok: true, skipped: true, reason: "STORAGE_PROVIDER_NOT_S3" },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  }

  const summary = await cleanupR2AbandonedAndStaleAssets();
  return NextResponse.json(
    {
      ok: true,
      claimedCount: summary.claimedCount,
      expiredCount: summary.expiredCount,
      readyProcessedCount: summary.readyProcessedCount,
      errorProcessedCount: summary.errorProcessedCount,
      deletedObjectCount: summary.deletedObjectCount,
      cleanedCount: summary.cleanedCount,
      retryScheduledCount: summary.retryScheduledCount,
      failedCount: summary.failedCount,
      truncatedCount: summary.truncatedAssetIds.length,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
