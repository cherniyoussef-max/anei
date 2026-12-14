import "server-only";
import type { OutboxEventRow } from "@/server/db/schema";
import type { HandlerOutcome, OutboxHandler, SanitizedError } from "@/server/queue/handler-types";
import { parseOutboxPayload, type CrmAutomationExecutePayload } from "@/server/queue/event-types";
import { executeCrmAutomationRun, markAutomationRunTerminalFailure } from "@/server/services/crm-automations";

export const crmAutomationExecuteHandler: OutboxHandler<CrmAutomationExecutePayload> = {
  eventType: "CRM_AUTOMATION_EXECUTE",

  parsePayload(raw) {
    return parseOutboxPayload("CRM_AUTOMATION_EXECUTE", raw);
  },

  async handle(event: OutboxEventRow, payload: CrmAutomationExecutePayload): Promise<HandlerOutcome> {
    if (!event.organizationId) {
      return {
        outcome: "NON_RETRYABLE",
        error: { code: "MISSING_ORG", message: "CRM automation outbox event requires organizationId" },
      };
    }
    return executeCrmAutomationRun(event.organizationId, payload.automationRunId);
  },

  async onTerminalFailure(event: OutboxEventRow, payload: CrmAutomationExecutePayload, error: SanitizedError): Promise<void> {
    if (!event.organizationId) return;
    await markAutomationRunTerminalFailure(event.organizationId, payload.automationRunId, error.code, error.message);
  },
};
