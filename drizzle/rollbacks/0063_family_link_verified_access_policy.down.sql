ALTER TABLE "parent_student_link"
  DROP CONSTRAINT IF EXISTS "parent_student_link_verified_timestamp_check",
  DROP CONSTRAINT IF EXISTS "parent_student_link_active_verification_check",
  ALTER COLUMN "verification_status" SET DEFAULT 'LEGACY_UNREVIEWED';
