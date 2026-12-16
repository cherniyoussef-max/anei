import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runOutboxCycle } from "@/server/queue/worker-engine";
import { runPractitionerRenewalAndRetentionJob } from "@/server/practitioner-applications/service";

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

  const jobSummary = await runPractitionerRenewalAndRetentionJob();
  const outboxSummary = await runOutboxCycle({
    eventType: "PRACTITIONER_APPLICATION_EMAIL",
    batchSize: 20,
  });

  return NextResponse.json(
    {
      ok: true,
      ...jobSummary,
      emailsClaimed: outboxSummary.claimed,
      emailsSucceeded: outboxSummary.succeeded,
      emailsRetried: outboxSummary.retried,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
