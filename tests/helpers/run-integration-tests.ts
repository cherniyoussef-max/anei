import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";

/**
 * Integration tests share one PostgreSQL database and Redis instance.
 * Files that run DDL triggers, assert global empty queues, or inspect global
 * table aggregates cannot safely run concurrently with other integration files.
 */
const SERIAL_ONLY_FILES = new Set([
  // Inspects global table aggregates (user, user_onboarding_analytics, avs_profiles, courses, enrollments).
  "tests/integration/admin-analytics-integrity.test.ts",
  // Calls admin-team.removeAdminStaffMember which checks global SUPER_ADMIN count, and runs 0079 backfill SQL across all ADMIN users.
  "tests/integration/admin-staff-roles.test.ts",
  // Asserts zero pending CONTACT_EMAIL_SEND rows in DB and drains the global contact-email outbox queue.
  "tests/integration/contact-cron.test.ts",
  // Runs DDL ALTER TABLE DROP/ADD CONSTRAINT and rollback 0033 on public.webinar_registrations.
  "tests/integration/migrations-safety.test.ts",
  // Seeds & deletes 50,000 crm_contact rows; concurrent writes/snapshots on unindexed FK children (crm_threads, crm_automation_run) degrade cleanup from ~15s to >5m.
  "tests/integration/phase12-advanced-crm.test.ts",
  // Creates and drops a PostgreSQL BEFORE INSERT OR UPDATE trigger on public.lesson_progress.
  "tests/integration/progress-telemetry-integrity.test.ts",
  // Creates/drops a trigger on public.video_assets and runs global /api/cron/media-cleanup sweeps.
  "tests/integration/r2-cron-cleanup-budget.test.ts",
  // Uses tight 200-250ms wall-clock S3 timeout deadlines and <1500ms latency bounds that flake under parallel CPU contention.
  "tests/integration/r2-storage-timeouts.test.ts",
  // Creates and drops a PostgreSQL BEFORE INSERT OR UPDATE trigger on public.video_assets.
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
