-- Rollback for Phase 10F ai_tool_execution approval columns
DROP INDEX IF EXISTS "ai_tool_execution_org_status_idx";

ALTER TABLE "ai_tool_execution"
  DROP COLUMN IF EXISTS "expired_at",
  DROP COLUMN IF EXISTS "rejected_at",
  DROP COLUMN IF EXISTS "expires_at",
  DROP COLUMN IF EXISTS "approved_by_user_id",
  DROP COLUMN IF EXISTS "organization_id";
