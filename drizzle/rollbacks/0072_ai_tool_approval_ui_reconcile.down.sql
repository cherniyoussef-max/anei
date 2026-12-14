-- Rollback for Phase 10F UI & post-commit reconciliation columns
DROP INDEX IF EXISTS "ai_tool_execution_user_org_requested_idx";

ALTER TABLE "ai_tool_execution"
  DROP CONSTRAINT IF EXISTS "ai_tool_execution_ledger_status_check";

ALTER TABLE "ai_tool_execution"
  DROP COLUMN IF EXISTS "audit_error_code",
  DROP COLUMN IF EXISTS "ledger_status",
  DROP COLUMN IF EXISTS "committed_at",
  DROP COLUMN IF EXISTS "action_summary",
  DROP COLUMN IF EXISTS "validated_payload";
