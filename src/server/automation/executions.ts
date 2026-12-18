import "server-only";
import { and, asc, eq, lt } from "drizzle-orm";
import { db } from "@/server/db";
import { automationExecution } from "@/server/db/schema";

export type AutomationReconciliation = {
  automationExecutionId: string;
  previousStatus: "DISPATCHED" | "RUNNING";
  classification: "RETRYABLE" | "NEEDS_OPERATOR_ATTENTION";
  reasonCode: "DISPATCH_CLAIM_TIMEOUT" | "RUNNING_TIMEOUT_UNCERTAIN_OUTCOME";
};

/**
 * Reconciles stale legacy `automation_execution` rows from ANEI's authoritative
 * state (n8n automations were retired in round 7, so no new rows are created).
 *
 * A legacy DISPATCHED execution never reached the retired claim endpoint, so
 * it is marked WORKFLOW_FAILED with DISPATCH_CLAIM_TIMEOUT. A legacy RUNNING
 * timeout has an uncertain external-side-effect outcome and is marked
 * WORKFLOW_FAILED with RUNNING_TIMEOUT_UNCERTAIN_OUTCOME for operator review.
 * Conditional updates make concurrent watchdog processes harmless.
 */
export async function reconcileStaleAutomationExecutions(input: {
  now?: Date;
  dispatchedBefore: Date;
  runningBefore: Date;
  limit?: number;
}): Promise<AutomationReconciliation[]> {
  const now = input.now ?? new Date();
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const reconciled: AutomationReconciliation[] = [];

  const staleDispatched = await db
    .select({ id: automationExecution.id })
    .from(automationExecution)
    .where(and(eq(automationExecution.status, "DISPATCHED"), lt(automationExecution.dispatchedAt, input.dispatchedBefore)))
    .orderBy(asc(automationExecution.dispatchedAt))
    .limit(limit);

  for (const candidate of staleDispatched) {
    const [updated] = await db
      .update(automationExecution)
      .set({
        status: "WORKFLOW_FAILED",
        completedAt: now,
        updatedAt: now,
        resultCode: "DISPATCH_CLAIM_TIMEOUT",
        safeError: "Workflow was dispatched but not claimed within its SLA.",
      })
      .where(and(eq(automationExecution.id, candidate.id), eq(automationExecution.status, "DISPATCHED"), lt(automationExecution.dispatchedAt, input.dispatchedBefore)))
      .returning({ id: automationExecution.id });
    if (updated) {
      reconciled.push({
        automationExecutionId: updated.id,
        previousStatus: "DISPATCHED",
        classification: "RETRYABLE",
        reasonCode: "DISPATCH_CLAIM_TIMEOUT",
      });
    }
  }

  const remaining = limit - reconciled.length;
  if (remaining <= 0) return reconciled;

  const staleRunning = await db
    .select({ id: automationExecution.id })
    .from(automationExecution)
    .where(and(eq(automationExecution.status, "RUNNING"), lt(automationExecution.startedAt, input.runningBefore)))
    .orderBy(asc(automationExecution.startedAt))
    .limit(remaining);

  for (const candidate of staleRunning) {
    const [updated] = await db
      .update(automationExecution)
      .set({
        status: "WORKFLOW_FAILED",
        completedAt: now,
        updatedAt: now,
        resultCode: "RUNNING_TIMEOUT_UNCERTAIN_OUTCOME",
        safeError: "Workflow exceeded its running SLA; external outcome requires operator review.",
      })
      .where(and(eq(automationExecution.id, candidate.id), eq(automationExecution.status, "RUNNING"), lt(automationExecution.startedAt, input.runningBefore)))
      .returning({ id: automationExecution.id });
    if (updated) {
      reconciled.push({
        automationExecutionId: updated.id,
        previousStatus: "RUNNING",
        classification: "NEEDS_OPERATOR_ATTENTION",
        reasonCode: "RUNNING_TIMEOUT_UNCERTAIN_OUTCOME",
      });
    }
  }

  return reconciled;
}
