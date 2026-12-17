import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";

/**
 * Integration tests share one PostgreSQL database and Redis instance.
 * Files that run DDL triggers, assert global empty queues, or inspect global
 * table aggregates cannot safely run concurrently with other integration files.
 */
const SERIAL_ONLY_FILES = new Set([
  "tests/integration/admin-analytics-integrity.test.ts",
  // Counts every SUPER_ADMIN in the database for the last-super-admin guard.
  "tests/integration/admin-staff-roles.test.ts",
  "tests/integration/ai-core.test.ts",
  "tests/integration/contact-cron.test.ts",
  "tests/integration/family-link-verified-policy.test.ts",
  "tests/integration/migrations-safety.test.ts",
  "tests/integration/outbox-worker.test.ts",
  "tests/integration/phase12-advanced-crm.test.ts",
  "tests/integration/progress-telemetry-integrity.test.ts",
  "tests/integration/r2-cron-cleanup-budget.test.ts",
  "tests/integration/r2-storage-timeouts.test.ts",
  "tests/integration/r2-video-pipeline.test.ts",
]);

function collectTests(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTests(full));
    } else if (entry.isFile() && entry.name.endsWith(".test.ts")) {
      files.push(full.replace(/\\/g, "/"));
    }
  }
  return files.sort();
}

function runBatch(files: string[], serial: boolean): number {
  if (files.length === 0) return 0;
  const args = [
    "--conditions=react-server",
    "--test",
    serial ? "--test-concurrency=1" : "--test-concurrency=4",
    "--test-force-exit",
    ...files,
  ];
  const res = spawnSync("tsx", args, { stdio: "inherit" });
  return res.status ?? 1;
}

const allFiles = collectTests("tests/integration");
const parallelFiles = allFiles.filter((file) => !SERIAL_ONLY_FILES.has(file));
const serialFiles = allFiles.filter((file) => SERIAL_ONLY_FILES.has(file));

// Run both batches even if the first fails, so CI reports every failure in one run.
const serialStatus = runBatch(serialFiles, true);
const parallelStatus = runBatch(parallelFiles, false);
process.exit(serialStatus !== 0 ? serialStatus : parallelStatus);
