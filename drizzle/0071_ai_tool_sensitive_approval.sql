-- Phase 10F: Human approval binding, tenant scoping, and lifecycle timestamps on ai_tool_execution
ALTER TABLE "ai_tool_execution"
  ADD COLUMN IF NOT EXISTS "organization_id" text REFERENCES "organization"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "approved_by_user_id" text REFERENCES "user"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "rejected_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "expired_at" timestamp with time zone;

UPDATE "ai_tool_execution"
SET "expires_at" = "requested_at" + interval '10 minutes'
WHERE "expires_at" IS NULL;

CREATE INDEX IF NOT EXISTS "ai_tool_execution_org_status_idx"
  ON "ai_tool_execution" ("organization_id", "status", "requested_at");
