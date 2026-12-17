import "dotenv/config";
import { runOutboxCycle, OUTBOX_BATCH_SIZE } from "../src/server/queue/worker-engine";
import { pool } from "../src/server/db";
import { env } from "../src/server/env";
import { N8NAutomationClient, setN8NClient } from "../src/server/automation/contracts";
import { reconcileStaleAutomationExecutions } from "../src/server/automation/executions";
import { cleanupR2AbandonedAndStaleAssets } from "../src/server/media/cloudflare-stream";
import { expireBookingHolds } from "../src/server/practitioners/booking-holds";
import { reconcileBookingRefunds } from "../src/server/practitioners/booking-cancellation";

/**
 * Phase 9 outbox worker — a separate process from the Next.js web server.
 * Polls the outbox with SELECT ... FOR UPDATE SKIP LOCKED (see
 * src/server/queue/worker-engine.ts), so multiple worker processes may run
 * concurrently without double-claiming. Graceful shutdown on SIGTERM/SIGINT:
 * the current batch finishes (its external calls are in-flight and owned by
 * this process), then the DB pool is drained. No provider calls, message
 * payloads, or error details are ever logged — only sanitized counts.
 *
 * Run: npm run worker:outbox
 */

const POLL_INTERVAL_MS = 2000;
const BOOKING_HOLD_SWEEP_INTERVAL_MS = 30_000;

function parseBoundedInt(name: string, fallback: number, min: number, max: number): number {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(Math.max(Math.trunc(raw), min), max);
}

async function main() {
  const batchSize = parseBoundedInt("OUTBOX_BATCH_SIZE", OUTBOX_BATCH_SIZE, 1, 50);
  const pollInterval = parseBoundedInt("OUTBOX_POLL_INTERVAL_MS", POLL_INTERVAL_MS, 100, 60_000);

  // Wire the n8n automation client when configured. AUTOMATION_TRIGGER outbox
  // events are classified NON_RETRYABLE/NOT_CONFIGURED when no client exists,
  // so an operator that enables automation must set both N8N_WEBHOOK_BASE_URL
  // and ANEI_N8N_DISPATCH_TOKEN (see docs/premium/N8N_SETUP.md). ANEI_N8N_DISPATCH_TOKEN
  // is the ANEI -> n8n dispatch secret, distinct from the n8n -> ANEI service
  // credential provisioned through the automation service-credential API.
  if (env.N8N_WEBHOOK_BASE_URL && env.ANEI_N8N_DISPATCH_TOKEN) {
    setN8NClient(new N8NAutomationClient(env.N8N_WEBHOOK_BASE_URL, env.ANEI_N8N_DISPATCH_TOKEN, env.N8N_TIMEOUT_MS));
  }

  let shuttingDown = false;
  let inFlight = false;
  let nextWatchdogAt = 0;
  let nextR2CleanupAt = 0;
  let nextBookingHoldSweepAt = 0;

  const onSignal = () => {
    shuttingDown = true;
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);

  console.log(`[outbox-worker] started (batch=${batchSize}, poll=${pollInterval}ms, env=${env.NODE_ENV})`);

  while (!shuttingDown) {
    if (inFlight) {
      await new Promise((resolve) => setTimeout(resolve, pollInterval));
      continue;
    }
    inFlight = true;
    try {
      const cycleStartedAt = Date.now();
      const result = await runOutboxCycle({ batchSize });
      if (result.claimed > 0) {
        console.log(`[outbox-worker] cycle claimed=${result.claimed} succeeded=${result.succeeded} retried=${result.retried} terminal=${result.terminal}`);
      }
      if (cycleStartedAt >= nextWatchdogAt) {
        const reconciled = await reconcileStaleAutomationExecutions({
          now: new Date(cycleStartedAt),
          dispatchedBefore: new Date(cycleStartedAt - env.AUTOMATION_DISPATCH_SLA_MS),
          runningBefore: new Date(cycleStartedAt - env.AUTOMATION_RUNNING_SLA_MS),
          limit: env.AUTOMATION_WATCHDOG_BATCH_SIZE,
        });
        const retryable = reconciled.filter((item) => item.classification === "RETRYABLE").length;
        const operator = reconciled.length - retryable;
        if (reconciled.length > 0) {
          console.warn(`[automation-watchdog] reconciled=${reconciled.length} retryable=${retryable} operator=${operator}`);
        }
        nextWatchdogAt = cycleStartedAt + env.AUTOMATION_WATCHDOG_INTERVAL_MS;
      }
      if (cycleStartedAt >= nextBookingHoldSweepAt) {
        try {
          const holds = await expireBookingHolds({ now: new Date(cycleStartedAt) });
          if (holds.expiredBookingsCount > 0 || holds.cancelledOrdersCount > 0) {
            console.log(
              `[booking-hold-watchdog] expiredBookings=${holds.expiredBookingsCount} cancelledOrders=${holds.cancelledOrdersCount}`,
            );
          }
          const refundSweep = await reconcileBookingRefunds({ now: new Date(cycleStartedAt) });
          if (refundSweep.checkedCount > 0) {
            console.log(
              `[booking-refund-watchdog] checked=${refundSweep.checkedCount} succeeded=${refundSweep.succeededCount} pending=${refundSweep.pendingCount} failed=${refundSweep.failedCount}`,
            );
          }
        } catch (err) {
          const code = err instanceof Error ? err.name : "BOOKING_HOLD_SWEEP_FAILED";
          console.warn(`[booking-hold-watchdog] error=${code}`);
        }
        nextBookingHoldSweepAt = cycleStartedAt + BOOKING_HOLD_SWEEP_INTERVAL_MS;
      }
      if (env.STORAGE_PROVIDER === "s3-compatible" && cycleStartedAt >= nextR2CleanupAt) {
        try {
          const cleanup = await cleanupR2AbandonedAndStaleAssets({
            now: new Date(cycleStartedAt),
            timeBudgetMs: env.R2_CLEANUP_TIME_BUDGET_MS,
            dbReserveMs: env.R2_CLEANUP_DB_RESERVE_MS,
            maxStorageOperations: env.R2_CLEANUP_MAX_OPS_PER_RUN,
            batchSize: env.R2_CLEANUP_BATCH_SIZE,
            leaseMs: Math.max(env.R2_CLEANUP_LEASE_MS, env.R2_CLEANUP_TIME_BUDGET_MS * 2),
          });
          if (cleanup.claimedCount > 0 || cleanup.failedCount > 0 || cleanup.budgetExhausted) {
            console.log(
              `[r2-cleanup-watchdog] claimed=${cleanup.claimedCount} expired=${cleanup.expiredCount} deleted=${cleanup.deletedObjectCount} cleaned=${cleanup.cleanedCount} retry=${cleanup.retryScheduledCount} failed=${cleanup.failedCount} dbTimeouts=${cleanup.dbTimeoutCount} ops=${cleanup.storageOperationsCount} budgetExhausted=${cleanup.budgetExhausted}`,
            );
          }
        } catch (err) {
          const code = err instanceof Error ? err.name : "R2_CLEANUP_FAILED";
          console.warn(`[r2-cleanup-watchdog] error=${code}`);
        }
        nextR2CleanupAt = cycleStartedAt + env.R2_CLEANUP_WATCHDOG_INTERVAL_MS;
      }
    } catch (error) {
      // The cycle is built to swallow per-event failures; anything reaching
      // here is infrastructure-level (DB unavailable, etc.). Log only the
      // error class, never payloads or connection strings.
      const name = error instanceof Error ? error.name : "UNKNOWN";
      console.error(`[outbox-worker] cycle failed: ${name}`);
    } finally {
      inFlight = false;
    }
    await new Promise((resolve) => setTimeout(resolve, pollInterval));
  }

  while (inFlight) await new Promise((resolve) => setTimeout(resolve, 100));
  await pool.end();
  console.log("[outbox-worker] stopped cleanly");
}

main().catch(async (error) => {
  const name = error instanceof Error ? error.name : "UNKNOWN";
  console.error(`[outbox-worker] fatal: ${name}`);
  await pool.end().catch(() => undefined);
  process.exitCode = 1;
});
