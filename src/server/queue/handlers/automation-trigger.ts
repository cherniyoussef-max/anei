import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { automationExecution, type OutboxEventRow } from "@/server/db/schema";
import type { HandlerOutcome, OutboxHandler, SanitizedError } from "@/server/queue/handler-types";
import { parseOutboxPayload, type AutomationTriggerPayload } from "@/server/queue/event-types";

const AUTOMATION_RETIRED_ERROR: SanitizedError = {
  code: "AUTOMATION_RETIRED",
  message: "n8n automation triggers were retired in round 7.",
};

/**
 * Retired handler for legacy AUTOMATION_TRIGGER outbox events.
 * Returns NON_RETRYABLE / AUTOMATION_RETIRED so any pre-existing queued events
 * close cleanly as FAILED without looping or crashing the worker.
 */
export const automationTriggerHandler: OutboxHandler<AutomationTriggerPayload> = {
  eventType: "AUTOMATION_TRIGGER",

  parsePayload(raw) {
    return parseOutboxPayload("AUTOMATION_TRIGGER", raw);
  },

  async handle(_event: OutboxEventRow, _payload: AutomationTriggerPayload): Promise<HandlerOutcome> {
    return { outcome: "NON_RETRYABLE", error: AUTOMATION_RETIRED_ERROR };
  },

  async onTerminalFailure(_event: OutboxEventRow, payload: AutomationTriggerPayload, error: SanitizedError): Promise<void> {
    await db
      .update(automationExecution)
      .set({ status: "FAILED_TO_DISPATCH", resultCode: error.code, safeError: error.message })
      .where(and(eq(automationExecution.id, payload.automationExecutionId), eq(automationExecution.status, "PENDING")));
  },
};
