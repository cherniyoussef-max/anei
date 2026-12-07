-- Phase 06 correction: Separate resume position from frequency-invariant cumulative server watch budget
ALTER TABLE "lesson_progress"
  ADD COLUMN IF NOT EXISTS "resume_seconds" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "watched_budget_ms" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "playback_active" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "last_telemetry_at" timestamp with time zone;

-- Preserve historical resume positions and millisecond budget for existing rows
UPDATE "lesson_progress"
SET
  "resume_seconds" = GREATEST("resume_seconds", "watched_seconds"),
  "watched_budget_ms" = GREATEST("watched_budget_ms", "watched_seconds" * 1000)
WHERE "watched_seconds" > 0
  AND ("resume_seconds" = 0 OR "watched_budget_ms" = 0);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'lesson_progress_resume_nonnegative'
  ) THEN
    ALTER TABLE "lesson_progress"
      ADD CONSTRAINT "lesson_progress_resume_nonnegative" CHECK ("resume_seconds" >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'lesson_progress_budget_nonnegative'
  ) THEN
    ALTER TABLE "lesson_progress"
      ADD CONSTRAINT "lesson_progress_budget_nonnegative" CHECK ("watched_budget_ms" >= 0);
  END IF;
END $$;
