DROP INDEX IF EXISTS "parent_student_link_verification_idx";
DROP TABLE IF EXISTS "parent_link_invitation";

ALTER TABLE "parent_student_link"
  DROP CONSTRAINT IF EXISTS "parent_student_link_verification_status_check",
  DROP CONSTRAINT IF EXISTS "parent_student_link_origin_check",
  DROP COLUMN IF EXISTS "revoked_by_user_id",
  DROP COLUMN IF EXISTS "revoked_at",
  DROP COLUMN IF EXISTS "verified_by_user_id",
  DROP COLUMN IF EXISTS "verified_at",
  DROP COLUMN IF EXISTS "verification_status",
  DROP COLUMN IF EXISTS "link_origin";
