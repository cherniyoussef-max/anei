-- 0080: Phase 2 — Tracks, track items, track enrollments, track exam & attempts,
-- practical hours logs with supervisor confirmation tokens, and TRACK_MILESTONE points reason.
-- Strictly additive & idempotent.

CREATE TABLE IF NOT EXISTS "track" (
  "id" text PRIMARY KEY,
  "slug" text NOT NULL,
  "field" text NOT NULL,
  "specialist_category" text,
  "title_fr" text NOT NULL,
  "title_ar" text NOT NULL,
  "summary_fr" text NOT NULL DEFAULT '',
  "summary_ar" text NOT NULL DEFAULT '',
  "optional_courses_required_count" integer NOT NULL DEFAULT 0,
  "practical_hours_required" integer NOT NULL DEFAULT 0,
  "status" text NOT NULL DEFAULT 'DRAFT',
  "created_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "track_field_check" CHECK ("field" IN ('AVS', 'SPECIALIST')),
  CONSTRAINT "track_specialist_category_check" CHECK (
    ("field" = 'AVS' AND "specialist_category" IS NULL)
    OR ("field" = 'SPECIALIST')
  ),
  CONSTRAINT "track_optional_count_check" CHECK ("optional_courses_required_count" >= 0 AND "optional_courses_required_count" <= 50),
  CONSTRAINT "track_practical_hours_check" CHECK ("practical_hours_required" >= 0 AND "practical_hours_required" <= 2000),
  CONSTRAINT "track_status_check" CHECK ("status" IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
  CONSTRAINT "track_slug_length_check" CHECK (char_length(btrim("slug")) BETWEEN 2 AND 120),
  CONSTRAINT "track_title_fr_length_check" CHECK (char_length(btrim("title_fr")) BETWEEN 2 AND 200),
  CONSTRAINT "track_title_ar_length_check" CHECK (char_length(btrim("title_ar")) BETWEEN 2 AND 200)
);

CREATE UNIQUE INDEX IF NOT EXISTS "track_slug_unique" ON "track" ("slug");
CREATE INDEX IF NOT EXISTS "track_status_field_idx" ON "track" ("status", "field", "updated_at");

CREATE TABLE IF NOT EXISTS "track_item" (
  "id" text PRIMARY KEY,
  "track_id" text NOT NULL REFERENCES "track"("id") ON DELETE CASCADE,
  "course_id" text NOT NULL REFERENCES "courses"("id") ON DELETE RESTRICT,
  "kind" text NOT NULL,
  "position" integer NOT NULL,
  "min_score" integer NOT NULL DEFAULT 70,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "track_item_kind_check" CHECK ("kind" IN ('REQUIRED', 'OPTIONAL')),
  CONSTRAINT "track_item_position_check" CHECK ("position" >= 1 AND "position" <= 200),
  CONSTRAINT "track_item_min_score_check" CHECK ("min_score" BETWEEN 0 AND 100)
);

CREATE UNIQUE INDEX IF NOT EXISTS "track_item_track_course_unique" ON "track_item" ("track_id", "course_id");
CREATE INDEX IF NOT EXISTS "track_item_track_position_idx" ON "track_item" ("track_id", "position");
CREATE INDEX IF NOT EXISTS "track_item_course_idx" ON "track_item" ("course_id");

CREATE TABLE IF NOT EXISTS "track_enrollment" (
  "id" text PRIMARY KEY,
  "track_id" text NOT NULL REFERENCES "track"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "status" text NOT NULL DEFAULT 'ACTIVE',
  "started_at" timestamptz NOT NULL DEFAULT now(),
  "completed_at" timestamptz,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "track_enrollment_status_check" CHECK ("status" IN ('ACTIVE', 'COMPLETED', 'LEFT')),
  CONSTRAINT "track_enrollment_completed_at_check" CHECK (
    ("status" = 'COMPLETED' AND "completed_at" IS NOT NULL)
    OR ("status" <> 'COMPLETED')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "track_enrollment_track_user_unique" ON "track_enrollment" ("track_id", "user_id");
CREATE INDEX IF NOT EXISTS "track_enrollment_user_status_idx" ON "track_enrollment" ("user_id", "status");
CREATE INDEX IF NOT EXISTS "track_enrollment_track_status_idx" ON "track_enrollment" ("track_id", "status");

CREATE TABLE IF NOT EXISTS "track_exam" (
  "id" text PRIMARY KEY,
  "track_id" text NOT NULL REFERENCES "track"("id") ON DELETE CASCADE,
  "assessment_id" text NOT NULL REFERENCES "learning_assessment"("id") ON DELETE RESTRICT,
  "min_score" integer NOT NULL DEFAULT 75,
  "max_attempts" integer NOT NULL DEFAULT 3,
  "cooldown_hours" integer NOT NULL DEFAULT 24,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "track_exam_min_score_check" CHECK ("min_score" BETWEEN 0 AND 100),
  CONSTRAINT "track_exam_max_attempts_check" CHECK ("max_attempts" BETWEEN 1 AND 20),
  CONSTRAINT "track_exam_cooldown_hours_check" CHECK ("cooldown_hours" BETWEEN 0 AND 720)
);

CREATE UNIQUE INDEX IF NOT EXISTS "track_exam_track_unique" ON "track_exam" ("track_id");
CREATE INDEX IF NOT EXISTS "track_exam_assessment_idx" ON "track_exam" ("assessment_id");

CREATE TABLE IF NOT EXISTS "track_exam_attempt" (
  "id" text PRIMARY KEY,
  "track_exam_id" text NOT NULL REFERENCES "track_exam"("id") ON DELETE CASCADE,
  "enrollment_id" text NOT NULL REFERENCES "track_enrollment"("id") ON DELETE CASCADE,
  "attempt_number" integer NOT NULL,
  "status" text NOT NULL DEFAULT 'IN_PROGRESS',
  "score" integer,
  "raw_points" integer,
  "max_points" integer,
  "passed" boolean,
  "started_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz NOT NULL,
  "finished_at" timestamptz,
  "answers" jsonb,
  "cheating_detected" boolean NOT NULL DEFAULT false,
  CONSTRAINT "track_exam_attempt_number_check" CHECK ("attempt_number" BETWEEN 1 AND 20),
  CONSTRAINT "track_exam_attempt_status_check" CHECK ("status" IN ('IN_PROGRESS', 'GRADED', 'EXPIRED')),
  CONSTRAINT "track_exam_attempt_score_check" CHECK ("score" IS NULL OR "score" BETWEEN 0 AND 100),
  CONSTRAINT "track_exam_attempt_raw_points_check" CHECK ("raw_points" IS NULL OR "raw_points" >= 0),
  CONSTRAINT "track_exam_attempt_max_points_check" CHECK ("max_points" IS NULL OR "max_points" > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "track_exam_attempt_enrollment_number_unique"
  ON "track_exam_attempt" ("enrollment_id", "attempt_number");
CREATE UNIQUE INDEX IF NOT EXISTS "track_exam_attempt_one_active_unique"
  ON "track_exam_attempt" ("enrollment_id")
  WHERE "status" = 'IN_PROGRESS';
CREATE INDEX IF NOT EXISTS "track_exam_attempt_enrollment_finished_idx"
  ON "track_exam_attempt" ("enrollment_id", "finished_at");

CREATE TABLE IF NOT EXISTS "practical_hours_log" (
  "id" text PRIMARY KEY,
  "enrollment_id" text NOT NULL REFERENCES "track_enrollment"("id") ON DELETE CASCADE,
  "work_date" date NOT NULL,
  "hours" numeric(4, 2) NOT NULL,
  "place" text NOT NULL,
  "supervisor_name" text NOT NULL,
  "supervisor_email" text,
  "establishment_id" text REFERENCES "organization"("id") ON DELETE SET NULL,
  "description" text NOT NULL DEFAULT '',
  "status" text NOT NULL DEFAULT 'SUBMITTED',
  "confirmed_via" text,
  "confirmed_by" text,
  "confirmed_at" timestamptz,
  "rejection_reason" text,
  "confirmation_token_hash" text,
  "token_expires_at" timestamptz,
  "token_used_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "practical_hours_log_hours_check" CHECK ("hours" > 0 AND "hours" <= 12),
  CONSTRAINT "practical_hours_log_status_check" CHECK ("status" IN ('SUBMITTED', 'CONFIRMED', 'REJECTED')),
  CONSTRAINT "practical_hours_log_confirmed_via_check" CHECK (
    "confirmed_via" IS NULL OR "confirmed_via" IN ('ESTABLISHMENT_MANAGER', 'FREE_EMAIL')
  ),
  CONSTRAINT "practical_hours_log_place_check" CHECK (char_length(btrim("place")) BETWEEN 2 AND 200),
  CONSTRAINT "practical_hours_log_supervisor_name_check" CHECK (char_length(btrim("supervisor_name")) BETWEEN 2 AND 160),
  CONSTRAINT "practical_hours_log_supervisor_contact_check" CHECK ("supervisor_email" IS NOT NULL OR "establishment_id" IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS "practical_hours_log_token_hash_unique"
  ON "practical_hours_log" ("confirmation_token_hash")
  WHERE "confirmation_token_hash" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "practical_hours_log_enrollment_status_idx"
  ON "practical_hours_log" ("enrollment_id", "status");
CREATE INDEX IF NOT EXISTS "practical_hours_log_enrollment_date_idx"
  ON "practical_hours_log" ("enrollment_id", "work_date");

-- Allow TRACK_MILESTONE in points_ledger (idempotent constraint extension).
ALTER TABLE "points_ledger" DROP CONSTRAINT IF EXISTS "points_ledger_reason_check";
ALTER TABLE "points_ledger"
  ADD CONSTRAINT "points_ledger_reason_check"
  CHECK ("reason" IN ('LESSON_COMPLETE','COURSE_COMPLETE','QUIZ_PASSED','REFERRAL_BONUS','REWARD_REDEMPTION','ADMIN_ADJUSTMENT','TRACK_MILESTONE'));
