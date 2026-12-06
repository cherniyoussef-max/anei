-- Phase 02: Enforce verified or explicitly preserved LEGACY_UNREVIEWED verification statuses
-- on ACTIVE parent_student_link rows and prevent new inserts from defaulting to LEGACY_UNREVIEWED.
-- Existing ACTIVE LEGACY_UNREVIEWED rows remain untouched to preserve existing family access.

UPDATE "parent_student_link"
SET "verified_at" = COALESCE("verified_at", "updated_at", "created_at")
WHERE "verification_status" IN ('VERIFIED_NEW_CHILD', 'VERIFIED_BY_STUDENT', 'VERIFIED_BY_ADMIN')
  AND "verified_at" IS NULL;

ALTER TABLE "parent_student_link"
  ALTER COLUMN "verification_status" SET DEFAULT 'PENDING_APPROVAL';

ALTER TABLE "parent_student_link"
  DROP CONSTRAINT IF EXISTS "parent_student_link_active_verification_check",
  ADD CONSTRAINT "parent_student_link_active_verification_check"
    CHECK (
      "status" != 'ACTIVE'
      OR "verification_status" IN (
        'VERIFIED_NEW_CHILD',
        'VERIFIED_BY_STUDENT',
        'VERIFIED_BY_ADMIN',
        'LEGACY_UNREVIEWED'
      )
    );

ALTER TABLE "parent_student_link"
  DROP CONSTRAINT IF EXISTS "parent_student_link_verified_timestamp_check",
  ADD CONSTRAINT "parent_student_link_verified_timestamp_check"
    CHECK (
      "verification_status" NOT IN ('VERIFIED_NEW_CHILD', 'VERIFIED_BY_STUDENT', 'VERIFIED_BY_ADMIN')
      OR "verified_at" IS NOT NULL
    );
