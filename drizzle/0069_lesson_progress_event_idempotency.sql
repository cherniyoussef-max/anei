-- Phase 06 final: Server-side idempotency ledger for retried playback telemetry events
CREATE TABLE IF NOT EXISTS "lesson_progress_events" (
  "id" text PRIMARY KEY,
  "enrollment_id" text NOT NULL REFERENCES "enrollments"("id") ON DELETE CASCADE,
  "lesson_id" text NOT NULL REFERENCES "lessons"("id") ON DELETE CASCADE,
  "event_id" text NOT NULL,
  "event_type" text NOT NULL,
  "position_seconds" integer NOT NULL DEFAULT 0,
  "playback_delta_ms" integer NOT NULL DEFAULT 0,
  "response_snapshot" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "lesson_progress_events_unique"
  ON "lesson_progress_events" ("enrollment_id", "lesson_id", "event_id");

CREATE INDEX IF NOT EXISTS "lesson_progress_events_lookup_idx"
  ON "lesson_progress_events" ("enrollment_id", "lesson_id", "created_at");

-- Ensure any prior incomplete historical rows without active telemetry do not carry unverified watch budget
UPDATE "lesson_progress"
SET "watched_budget_ms" = 0
WHERE "completed" = false
  AND "last_telemetry_at" IS NULL
  AND "watched_budget_ms" > 0;
