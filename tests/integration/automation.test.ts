import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Client } from "pg";
import { db } from "@/server/db";
import { eq } from "drizzle-orm";
import { automationExecution, outboxEvent } from "@/server/db/schema";
import {
  createAutomationCredential,
  revokeAutomationCredential,
  verifyServiceToken,
  hashServiceToken,
} from "@/server/services/automation-credentials";
import { runOutboxCycle } from "@/server/queue/worker-engine";
import { reconcileStaleAutomationExecutions } from "@/server/automation/executions";

const url = process.env.TEST_DATABASE_URL ?? (process.env.NODE_ENV !== "production" ? "postgresql://anei:anei@127.0.0.1:5432/anei" : undefined);
if (!url) throw new Error("A test database URL is required");
process.env.TEST_DATABASE_URL = url;

function uuid() {
  return crypto.randomUUID();
}

async function withClient(run: (client: Client) => Promise<void>) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await run(client);
  } finally {
    await client.end();
  }
}

test("automation credentials: create returns raw token once; DB stores only a hash", { skip: !url }, async () => {
  await withClient(async (client) => {
    const created = await createAutomationCredential({
      name: "Test",
      scopes: ["anei:appointments:read"],
    });
    assert.ok(created.token);
    assert.equal(created.id.length > 0, true);

    const row = await client.query("select token_hash, status from automation_service_credential where id = $1", [created.id]);
    assert.equal(row.rowCount, 1);
    assert.equal(row.rows[0].token_hash, hashServiceToken(created.token));
    assert.notEqual(row.rows[0].token_hash, created.token, "raw token must never be stored");

    await client.query("delete from automation_service_credential where id = $1", [created.id]);
  });
});

test("automation credentials: verifyServiceToken accepts only the matching active credential", { skip: !url }, async () => {
  await withClient(async (client) => {
    const created = await createAutomationCredential({ name: "T2", scopes: ["anei:appointments:read"] });
    const verified = await verifyServiceToken(created.token);
    assert.ok(verified);
    assert.equal(verified!.id, created.id);
    assert.deepEqual(verified!.scopes, ["anei:appointments:read"]);

    const wrong = await verifyServiceToken("some-other-token");
    assert.equal(wrong, null);

    await client.query("delete from automation_service_credential where id = $1", [created.id]);
  });
});

test("automation credentials: revoked credential is rejected", { skip: !url }, async () => {
  await withClient(async (client) => {
    const created = await createAutomationCredential({ name: "T3", scopes: ["anei:appointments:read"] });
    assert.equal(await verifyServiceToken(created.token) !== null, true);
    const revoked = await revokeAutomationCredential(created.id);
    assert.equal(revoked, true);
    assert.equal(await verifyServiceToken(created.token), null);

    await client.query("delete from automation_service_credential where id = $1", [created.id]);
  });
});

test("automation credentials: expired credential is rejected", { skip: !url }, async () => {
  const id = uuid();
  const raw = `exp-${uuid()}`;
  await withClient(async (client) => {
    await client.query(
      `insert into automation_service_credential (id, name, token_hash, scopes, status, expires_at, created_at)
       values ($1, 'Expired', $2, '["anei:appointments:read"]'::jsonb, 'ACTIVE', $3, now())`,
      [id, hashServiceToken(raw), new Date(Date.now() - 60_000)],
    );
    assert.equal(await verifyServiceToken(raw), null);
    await client.query("delete from automation_service_credential where id = $1", [id]);
  });
});

test("automation credentials: unknown or retired n8n scope is rejected at creation", { skip: !url }, async () => {
  await assert.rejects(
    createAutomationCredential({ name: "Bad", scopes: ["automation:nonexistent" as never] }),
    /UNKNOWN_AUTOMATION_SCOPE/,
  );
  await assert.rejects(
    createAutomationCredential({ name: "RetiredN8N", scopes: ["automation:appointments:read" as never] }),
    /UNKNOWN_AUTOMATION_SCOPE/,
  );
});

test("retired AUTOMATION_TRIGGER outbox row is processed once, closes as FAILED with AUTOMATION_RETIRED, and is not retried", { skip: !url }, async () => {
  const executionId = uuid();
  const outboxId = uuid();
  const orphanOutboxId = uuid();
  const orphanExecutionId = uuid();
  const scopedKey = `retired-automation-exec-${uuid()}`;
  const orphanKey = `retired-automation-orphan-${uuid()}`;

  await withClient(async (client) => {
    try {
      await client.query(
        `insert into automation_execution (id, workflow_name, status, idempotency_key, requested_at, updated_at)
         values ($1, 'automation.appointment_reminder', 'PENDING', $2, now(), now())`,
        [executionId, scopedKey],
      );
      await client.query(
        `insert into outbox_event (id, organization_id, aggregate_type, aggregate_id, event_type, payload, status, idempotency_key, attempts, max_attempts, available_at, created_at, updated_at)
         values ($1, null, 'automation_execution', $2, 'AUTOMATION_TRIGGER', $3::jsonb, 'PENDING', $4, 0, 8, now() - interval '1 minute', now(), now())`,
        [outboxId, executionId, JSON.stringify({ automationExecutionId: executionId }), scopedKey],
      );

      const first = await runOutboxCycle({ workerId: `test-worker-${uuid()}`, idempotencyKey: scopedKey });
      assert.equal(first.claimed, 1);
      assert.equal(first.terminal, 1);
      assert.equal(first.retried, 0);
      assert.equal(first.succeeded, 0);

      const [row] = await db.select().from(outboxEvent).where(eq(outboxEvent.id, outboxId));
      assert.equal(row.status, "FAILED");
      assert.equal(row.attempts, 1);
      assert.equal(row.lastErrorCode, "AUTOMATION_RETIRED");
      assert.ok(row.processedAt);
      assert.equal(row.lockedAt, null);

      const [exec] = await db.select().from(automationExecution).where(eq(automationExecution.id, executionId));
      assert.equal(exec.status, "FAILED_TO_DISPATCH");
      assert.equal(exec.resultCode, "AUTOMATION_RETIRED");

      // Subsequent worker cycle must never claim or retry the closed row.
      const second = await runOutboxCycle({ workerId: `test-worker-${uuid()}`, idempotencyKey: scopedKey });
      assert.equal(second.claimed, 0);

      // Orphan AUTOMATION_TRIGGER row (without an automation_execution row) also closes cleanly.
      await client.query(
        `insert into outbox_event (id, organization_id, aggregate_type, aggregate_id, event_type, payload, status, idempotency_key, attempts, max_attempts, available_at, created_at, updated_at)
         values ($1, null, 'automation_execution', $2, 'AUTOMATION_TRIGGER', $3::jsonb, 'PENDING', $4, 0, 8, now() - interval '1 minute', now(), now())`,
        [orphanOutboxId, orphanExecutionId, JSON.stringify({ automationExecutionId: orphanExecutionId }), orphanKey],
      );
      const orphanCycle = await runOutboxCycle({ workerId: `test-worker-${uuid()}`, idempotencyKey: orphanKey });
      assert.equal(orphanCycle.claimed, 1);
      assert.equal(orphanCycle.terminal, 1);
      const [orphanRow] = await db.select().from(outboxEvent).where(eq(outboxEvent.id, orphanOutboxId));
      assert.equal(orphanRow.status, "FAILED");
      assert.equal(orphanRow.lastErrorCode, "AUTOMATION_RETIRED");
    } finally {
      await client.query("delete from outbox_event where id = any($1)", [[outboxId, orphanOutboxId]]);
      await client.query("delete from automation_execution where id = $1", [executionId]);
    }
  });
});

test("automation watchdog classifies stale DISPATCHED as retryable without blind retry", { skip: !url }, async () => {
  const executionId = uuid();
  const staleAt = new Date("2026-01-01T00:00:00.000Z");
  await withClient(async (client) => {
    try {
      await client.query(
        `insert into automation_execution (id, workflow_name, status, idempotency_key, requested_at, updated_at, dispatched_at)
         values ($1, 'automation.appointment_reminder', 'DISPATCHED', $2, $3, $3, $3)`,
        [executionId, `watchdog-dispatched-${uuid()}`, staleAt],
      );

      const result = await reconcileStaleAutomationExecutions({
        now: new Date("2026-01-01T01:00:00.000Z"),
        dispatchedBefore: new Date("2026-01-01T00:10:00.000Z"),
        runningBefore: new Date("2026-01-01T00:10:00.000Z"),
      });
      assert.deepEqual(result.find((item) => item.automationExecutionId === executionId), {
        automationExecutionId: executionId,
        previousStatus: "DISPATCHED",
        classification: "RETRYABLE",
        reasonCode: "DISPATCH_CLAIM_TIMEOUT",
      });
      const [row] = await db.select().from(automationExecution).where(eq(automationExecution.id, executionId));
      assert.equal(row.status, "WORKFLOW_FAILED");
      assert.equal(row.resultCode, "DISPATCH_CLAIM_TIMEOUT");
      assert.equal(row.attemptCount, 0, "watchdog must not retry or duplicate a potentially delivered workflow");
    } finally {
      await client.query("delete from automation_execution where id = $1", [executionId]);
    }
  });
});

test("automation watchdog sends stale RUNNING uncertain outcomes to operator review", { skip: !url }, async () => {
  const executionId = uuid();
  const staleAt = new Date("2026-01-01T00:00:00.000Z");
  await withClient(async (client) => {
    try {
      await client.query(
        `insert into automation_execution (id, workflow_name, status, idempotency_key, requested_at, updated_at, dispatched_at, started_at)
         values ($1, 'automation.teacher_notification', 'RUNNING', $2, $3, $3, $3, $3)`,
        [executionId, `watchdog-running-${uuid()}`, staleAt],
      );

      const result = await reconcileStaleAutomationExecutions({
        now: new Date("2026-01-01T01:00:00.000Z"),
        dispatchedBefore: new Date("2026-01-01T00:10:00.000Z"),
        runningBefore: new Date("2026-01-01T00:10:00.000Z"),
      });
      assert.deepEqual(result.find((item) => item.automationExecutionId === executionId), {
        automationExecutionId: executionId,
        previousStatus: "RUNNING",
        classification: "NEEDS_OPERATOR_ATTENTION",
        reasonCode: "RUNNING_TIMEOUT_UNCERTAIN_OUTCOME",
      });
      const [row] = await db.select().from(automationExecution).where(eq(automationExecution.id, executionId));
      assert.equal(row.status, "WORKFLOW_FAILED");
      assert.equal(row.resultCode, "RUNNING_TIMEOUT_UNCERTAIN_OUTCOME");
    } finally {
      await client.query("delete from automation_execution where id = $1", [executionId]);
    }
  });
});
