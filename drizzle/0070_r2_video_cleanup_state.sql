-- Phase 09: Lifecycle cleanup state for abandoned and stale Cloudflare R2 video uploads
ALTER TABLE "video_assets"
  ADD COLUMN IF NOT EXISTS "storage_cleanup_status" text NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "storage_cleanup_attempts" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "storage_cleanup_last_error" text,
  ADD COLUMN IF NOT EXISTS "storage_cleanup_next_retry_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "storage_cleaned_at" timestamp with time zone;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'video_assets_storage_cleanup_status_check'
  ) THEN
    ALTER TABLE "video_assets"
      ADD CONSTRAINT "video_assets_storage_cleanup_status_check"
      CHECK ("storage_cleanup_status" in ('PENDING','RETRY','CLEANED'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "video_assets_r2_cleanup_idx"
  ON "video_assets" ("provider", "status", "storage_cleanup_status", "storage_cleanup_next_retry_at", "updated_at");
