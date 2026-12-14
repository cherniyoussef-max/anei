-- Phase 10F correction: server-side validated proposal payload, safe human-readable summary, and post-commit ledger/reconciliation tracking
ALTER TABLE "ai_tool_execution"
  ADD COLUMN IF NOT EXISTS "validated_payload" jsonb,
  ADD COLUMN IF NOT EXISTS "action_summary" jsonb,
  ADD COLUMN IF NOT EXISTS "committed_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "ledger_status" text NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "audit_error_code" text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'ai_tool_execution_ledger_status_check'
  ) THEN
    ALTER TABLE "ai_tool_execution"
      ADD CONSTRAINT "ai_tool_execution_ledger_status_check"
      CHECK ("ledger_status" in ('NONE','PENDING','RECORDED','AUDIT_FAILED','RECONCILED'));
  END IF;
END $$;

UPDATE "ai_tool_execution"
SET
  "committed_at" = coalesce("committed_at", "executed_at"),
  "ledger_status" = CASE
    WHEN "status" IN ('EXECUTED', 'REJECTED', 'EXPIRED', 'FAILED') AND "ledger_status" = 'NONE' THEN 'RECORDED'
    ELSE "ledger_status"
  END;

CREATE INDEX IF NOT EXISTS "ai_tool_execution_user_org_requested_idx"
  ON "ai_tool_execution" ("user_id", "organization_id", "requested_at" DESC);
