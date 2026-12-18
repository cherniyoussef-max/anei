import test from "node:test";
import assert from "node:assert/strict";
import { automationTriggerHandler } from "@/server/queue/handlers/automation-trigger";
import { outboxHandlers } from "@/server/queue/handlers";
import type { OutboxEventRow } from "@/server/db/schema";

test("retired AUTOMATION_TRIGGER handler is registered and parses legacy payload", () => {
  assert.equal(outboxHandlers.AUTOMATION_TRIGGER, automationTriggerHandler);
  assert.equal(automationTriggerHandler.eventType, "AUTOMATION_TRIGGER");
  assert.deepEqual(automationTriggerHandler.parsePayload({ automationExecutionId: "exec-123" }), {
    automationExecutionId: "exec-123",
  });
  assert.equal(automationTriggerHandler.parsePayload({}), null);
  assert.equal(automationTriggerHandler.parsePayload({ automationExecutionId: "exec-123", extra: true }), null);
});

test("retired AUTOMATION_TRIGGER handler returns NON_RETRYABLE with code AUTOMATION_RETIRED", async () => {
  const fakeEvent = {
    id: "00000000-0000-4000-8000-000000000001",
    organizationId: null,
    aggregateType: "automation_execution",
    aggregateId: "exec-123",
    eventType: "AUTOMATION_TRIGGER",
    payloadVersion: 1,
    payload: { automationExecutionId: "exec-123" },
    status: "PROCESSING",
    idempotencyKey: "automation:legacy:exec-123",
    attempts: 1,
    maxAttempts: 8,
    availableAt: new Date(),
    lockedAt: new Date(),
    lockedBy: "unit-test",
    processedAt: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  } satisfies OutboxEventRow;

  const outcome = await automationTriggerHandler.handle(fakeEvent, { automationExecutionId: "exec-123" });
  assert.equal(outcome.outcome, "NON_RETRYABLE");
  if (outcome.outcome === "NON_RETRYABLE") {
    assert.equal(outcome.error.code, "AUTOMATION_RETIRED");
    assert.ok(outcome.error.message.length > 0);
  }
});
