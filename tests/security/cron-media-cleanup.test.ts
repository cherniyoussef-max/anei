import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GET } from "@/app/api/cron/media-cleanup/route";

test("cron/media-cleanup: .env.example and vercel.json wire cleanup schedule and config", async () => {
  const [envExample, vercelRaw, workerSource, completeSource, cronSource] = await Promise.all([
    readFile(".env.example", "utf8"),
    readFile("vercel.json", "utf8"),
    readFile("scripts/worker.ts", "utf8"),
    readFile("src/app/api/admin/media/video/[assetId]/complete/route.ts", "utf8"),
    readFile("src/app/api/cron/media-cleanup/route.ts", "utf8"),
  ]);

  assert.match(envExample, /^CRON_SECRET=/m);
  assert.match(envExample, /^R2_UPLOAD_EXPIRY_MS=/m);
  assert.match(envExample, /^R2_LATE_COMMIT_GRACE_MS=/m);
  assert.match(envExample, /^R2_CLEANUP_TIME_BUDGET_MS=/m);
  assert.match(envExample, /^R2_CLEANUP_MAX_OPS_PER_RUN=/m);
  assert.match(envExample, /^R2_CLEANUP_LEASE_MS=/m);
  assert.match(envExample, /^R2_CLEANUP_DB_RESERVE_MS=/m);

  const vercel = JSON.parse(vercelRaw) as { crons?: Array<{ path: string; schedule: string }> };
  const cleanupCron = vercel.crons?.find((item) => item.path === "/api/cron/media-cleanup");
  assert.ok(cleanupCron, "vercel.json must register /api/cron/media-cleanup");
  assert.equal(cleanupCron.schedule.trim(), "0 3 * * *");

  assert.match(cronSource, /maxDuration = 60/);
  assert.match(cronSource, /timeBudgetMs/);
  assert.match(cronSource, /dbReserveMs/);
  assert.match(cronSource, /dbTimeoutCount/);
  assert.match(cronSource, /maxStorageOperations/);
  assert.match(workerSource, /cleanupR2AbandonedAndStaleAssets/);
  assert.match(workerSource, /timeBudgetMs/);
  assert.match(workerSource, /env\.STORAGE_PROVIDER === "s3-compatible"/);
  assert.match(completeSource, /UPLOAD_EXPIRED/);
  assert.match(completeSource, /410/);
});

test("cron/media-cleanup: fails closed with 401 when CRON_SECRET is unset or mismatched", async () => {
  const previousSecret = process.env.CRON_SECRET;

  try {
    delete process.env.CRON_SECRET;
    const unsetRes = await GET(
      new Request("https://anei.example/api/cron/media-cleanup", {
        headers: { authorization: "Bearer anything" },
      }),
    );
    assert.equal(unsetRes.status, 401);

    process.env.CRON_SECRET = "super-secret-cron-token-123456";

    const missingAuthRes = await GET(new Request("https://anei.example/api/cron/media-cleanup"));
    assert.equal(missingAuthRes.status, 401);

    const wrongAuthRes = await GET(
      new Request("https://anei.example/api/cron/media-cleanup", {
        headers: { authorization: "Bearer wrong-token" },
      }),
    );
    assert.equal(wrongAuthRes.status, 401);
  } finally {
    if (previousSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = previousSecret;
    }
  }
});
