-- Phase 2 (Agent 16): Practitioner application, documents, verification pipeline, levels, approvals & renewals.
-- Additive & idempotent.

-- 1. Extend practitioner_promotions to hold the interview video link (reused as the interview record)
ALTER TABLE "practitioner_promotions"
  ADD COLUMN IF NOT EXISTS "interview_video_url" text;

-- 2. Extend outbox_event allowlist for practitioner application & renewal emails
ALTER TABLE "outbox_event" DROP CONSTRAINT IF EXISTS "outbox_event_event_type_check";
ALTER TABLE "outbox_event" ADD CONSTRAINT "outbox_event_event_type_check"
  CHECK ("event_type" IN (
    'WHATSAPP_TEMPLATE_SEND',
    'AUTOMATION_TRIGGER',
    'WHATSAPP_AI_REPLY',
    'BROADCAST_EMAIL_SEND',
    'CONTACT_EMAIL_SEND',
    'CRM_AUTOMATION_EXECUTE',
    'PRACTITIONER_APPLICATION_EMAIL'
  ));

-- 3. Practitioner applications
CREATE TABLE IF NOT EXISTS "practitioner_application" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "target" text NOT NULL,
  "specialist_category" text,
  "path" text NOT NULL,
  "track_id" text,
  "status" text NOT NULL DEFAULT 'DRAFT',
  "documents_status" text NOT NULL DEFAULT 'PENDING',
  "exam_status" text NOT NULL DEFAULT 'NOT_STARTED',
  "interview_status" text NOT NULL DEFAULT 'NOT_SCHEDULED',
  "equivalence_assessment_id" text REFERENCES "learning_assessment"("id") ON DELETE SET NULL,
  "exam_attempt_id" text REFERENCES "learning_attempt"("id") ON DELETE SET NULL,
  "exam_score_percent" integer,
  "exam_checked_at" timestamp with time zone,
  "promotion_id" text REFERENCES "practitioner_promotions"("id") ON DELETE SET NULL,
  "city_fr" text,
  "city_ar" text,
  "governorate_fr" text,
  "governorate_ar" text,
  "specialty_fr" text,
  "specialty_ar" text,
  "motivation" text,
  "equivalence_diploma_title" text,
  "equivalence_institution" text,
  "locale" text NOT NULL DEFAULT 'fr',
  "submitted_at" timestamp with time zone,
  "decided_at" timestamp with time zone,
  "decided_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "decision_reason" text,
  "decided_level" integer,
  "reapply_eligible_at" timestamp with time zone,
  "withdrawn_at" timestamp with time zone,
  "documents_purge_after" timestamp with time zone,
  "documents_purged_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE "practitioner_application" DROP CONSTRAINT IF EXISTS "practitioner_application_target_check";
ALTER TABLE "practitioner_application" ADD CONSTRAINT "practitioner_application_target_check"
  CHECK ("target" IN ('AVS', 'SPECIALIST'));

ALTER TABLE "practitioner_application" DROP CONSTRAINT IF EXISTS "practitioner_application_path_check";
ALTER TABLE "practitioner_application" ADD CONSTRAINT "practitioner_application_path_check"
  CHECK ("path" IN ('TRACK', 'EQUIVALENCE'));

ALTER TABLE "practitioner_application" DROP CONSTRAINT IF EXISTS "practitioner_application_status_check";
ALTER TABLE "practitioner_application" ADD CONSTRAINT "practitioner_application_status_check"
  CHECK ("status" IN (
    'DRAFT',
    'SUBMITTED',
    'DOCUMENTS_REVIEW',
    'EXAM',
    'INTERVIEW',
    'DECISION',
    'APPROVED',
    'REJECTED',
    'WITHDRAWN'
  ));

ALTER TABLE "practitioner_application" DROP CONSTRAINT IF EXISTS "practitioner_application_documents_status_check";
ALTER TABLE "practitioner_application" ADD CONSTRAINT "practitioner_application_documents_status_check"
  CHECK ("documents_status" IN ('PENDING', 'IN_REVIEW', 'ACCEPTED', 'REJECTED'));

ALTER TABLE "practitioner_application" DROP CONSTRAINT IF EXISTS "practitioner_application_exam_status_check";
ALTER TABLE "practitioner_application" ADD CONSTRAINT "practitioner_application_exam_status_check"
  CHECK ("exam_status" IN ('NOT_STARTED', 'ASSIGNED', 'PASSED', 'FAILED'));

ALTER TABLE "practitioner_application" DROP CONSTRAINT IF EXISTS "practitioner_application_interview_status_check";
ALTER TABLE "practitioner_application" ADD CONSTRAINT "practitioner_application_interview_status_check"
  CHECK ("interview_status" IN ('NOT_SCHEDULED', 'SCHEDULED', 'PASSED', 'FAILED'));

ALTER TABLE "practitioner_application" DROP CONSTRAINT IF EXISTS "practitioner_application_locale_check";
ALTER TABLE "practitioner_application" ADD CONSTRAINT "practitioner_application_locale_check"
  CHECK ("locale" IN ('fr', 'ar', 'en'));

ALTER TABLE "practitioner_application" DROP CONSTRAINT IF EXISTS "practitioner_application_decided_level_check";
ALTER TABLE "practitioner_application" ADD CONSTRAINT "practitioner_application_decided_level_check"
  CHECK ("decided_level" IS NULL OR "decided_level" BETWEEN 1 AND 3);

ALTER TABLE "practitioner_application" DROP CONSTRAINT IF EXISTS "practitioner_application_exam_score_check";
ALTER TABLE "practitioner_application" ADD CONSTRAINT "practitioner_application_exam_score_check"
  CHECK ("exam_score_percent" IS NULL OR "exam_score_percent" BETWEEN 0 AND 100);

CREATE UNIQUE INDEX IF NOT EXISTS "practitioner_application_open_user_target_unique"
  ON "practitioner_application" ("user_id", "target")
  WHERE "status" IN ('DRAFT', 'SUBMITTED', 'DOCUMENTS_REVIEW', 'EXAM', 'INTERVIEW', 'DECISION');

CREATE INDEX IF NOT EXISTS "practitioner_application_user_idx"
  ON "practitioner_application" ("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "practitioner_application_status_idx"
  ON "practitioner_application" ("status", "submitted_at");
CREATE INDEX IF NOT EXISTS "practitioner_application_purge_idx"
  ON "practitioner_application" ("documents_purge_after")
  WHERE "documents_purged_at" IS NULL AND "documents_purge_after" IS NOT NULL;

-- 4. Application documents (private storage objects)
CREATE TABLE IF NOT EXISTS "application_document" (
  "id" text PRIMARY KEY NOT NULL,
  "application_id" text NOT NULL REFERENCES "practitioner_application"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "type" text NOT NULL,
  "object_key" text NOT NULL,
  "original_name" text NOT NULL,
  "mime" text NOT NULL,
  "size" integer NOT NULL,
  "sha256" text NOT NULL,
  "status" text NOT NULL DEFAULT 'PENDING',
  "reviewer_id" text REFERENCES "user"("id") ON DELETE SET NULL,
  "reviewed_at" timestamp with time zone,
  "reason" text,
  "issued_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "deleted_from_storage_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE "application_document" DROP CONSTRAINT IF EXISTS "application_document_type_check";
ALTER TABLE "application_document" ADD CONSTRAINT "application_document_type_check"
  CHECK ("type" IN ('ID', 'DIPLOMA', 'LICENCE', 'CRIMINAL_RECORD_B3', 'OTHER'));

ALTER TABLE "application_document" DROP CONSTRAINT IF EXISTS "application_document_mime_check";
ALTER TABLE "application_document" ADD CONSTRAINT "application_document_mime_check"
  CHECK ("mime" IN ('application/pdf', 'image/jpeg', 'image/png'));

ALTER TABLE "application_document" DROP CONSTRAINT IF EXISTS "application_document_size_check";
ALTER TABLE "application_document" ADD CONSTRAINT "application_document_size_check"
  CHECK ("size" > 0 AND "size" <= 10485760);

ALTER TABLE "application_document" DROP CONSTRAINT IF EXISTS "application_document_status_check";
ALTER TABLE "application_document" ADD CONSTRAINT "application_document_status_check"
  CHECK ("status" IN ('PENDING', 'ACCEPTED', 'REJECTED'));

CREATE UNIQUE INDEX IF NOT EXISTS "application_document_object_key_unique"
  ON "application_document" ("object_key");
CREATE INDEX IF NOT EXISTS "application_document_app_idx"
  ON "application_document" ("application_id", "type", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "application_document_b3_expiry_idx"
  ON "application_document" ("expires_at")
  WHERE "type" = 'CRIMINAL_RECORD_B3' AND "deleted_from_storage_at" IS NULL AND "expires_at" IS NOT NULL;

-- 5. Practitioner level history (current level = latest row for user + target)
CREATE TABLE IF NOT EXISTS "practitioner_level" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "target" text NOT NULL,
  "application_id" text REFERENCES "practitioner_application"("id") ON DELETE SET NULL,
  "level" integer NOT NULL,
  "given_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "reason" text NOT NULL,
  "valid_from" timestamp with time zone NOT NULL DEFAULT now(),
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE "practitioner_level" DROP CONSTRAINT IF EXISTS "practitioner_level_target_check";
ALTER TABLE "practitioner_level" ADD CONSTRAINT "practitioner_level_target_check"
  CHECK ("target" IN ('AVS', 'SPECIALIST'));

ALTER TABLE "practitioner_level" DROP CONSTRAINT IF EXISTS "practitioner_level_level_check";
ALTER TABLE "practitioner_level" ADD CONSTRAINT "practitioner_level_level_check"
  CHECK ("level" BETWEEN 1 AND 3);

CREATE INDEX IF NOT EXISTS "practitioner_level_user_target_idx"
  ON "practitioner_level" ("user_id", "target", "valid_from" DESC, "created_at" DESC);

-- 6. Practitioner approvals, annual renewals & suspensions
CREATE TABLE IF NOT EXISTS "practitioner_approval" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "target" text NOT NULL,
  "application_id" text REFERENCES "practitioner_application"("id") ON DELETE SET NULL,
  "practitioner_profile_id" text REFERENCES "avs_profiles"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'ACTIVE',
  "approved_at" timestamp with time zone NOT NULL,
  "approved_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "renewal_due_at" timestamp with time zone NOT NULL,
  "last_renewed_at" timestamp with time zone,
  "b3_expires_at" timestamp with time zone,
  "suspended_at" timestamp with time zone,
  "suspended_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "suspension_reason" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE "practitioner_approval" DROP CONSTRAINT IF EXISTS "practitioner_approval_target_check";
ALTER TABLE "practitioner_approval" ADD CONSTRAINT "practitioner_approval_target_check"
  CHECK ("target" IN ('AVS', 'SPECIALIST'));

ALTER TABLE "practitioner_approval" DROP CONSTRAINT IF EXISTS "practitioner_approval_status_check";
ALTER TABLE "practitioner_approval" ADD CONSTRAINT "practitioner_approval_status_check"
  CHECK ("status" IN ('ACTIVE', 'RENEWAL_DUE', 'SUSPENDED'));

CREATE UNIQUE INDEX IF NOT EXISTS "practitioner_approval_user_target_unique"
  ON "practitioner_approval" ("user_id", "target");
CREATE INDEX IF NOT EXISTS "practitioner_approval_renewal_idx"
  ON "practitioner_approval" ("status", "renewal_due_at");

-- 7. Renewal reminder de-duplication (never twice for the same step in a due_at cycle)
CREATE TABLE IF NOT EXISTS "practitioner_renewal_reminder" (
  "id" text PRIMARY KEY NOT NULL,
  "approval_id" text NOT NULL REFERENCES "practitioner_approval"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "due_at" timestamp with time zone NOT NULL,
  "step" text NOT NULL,
  "sent_at" timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE "practitioner_renewal_reminder" DROP CONSTRAINT IF EXISTS "practitioner_renewal_reminder_step_check";
ALTER TABLE "practitioner_renewal_reminder" ADD CONSTRAINT "practitioner_renewal_reminder_step_check"
  CHECK ("step" IN ('DAYS_30', 'DAYS_7', 'DAYS_0', 'B3_EXPIRED'));

CREATE UNIQUE INDEX IF NOT EXISTS "practitioner_renewal_reminder_cycle_step_unique"
  ON "practitioner_renewal_reminder" ("approval_id", "due_at", "step");
