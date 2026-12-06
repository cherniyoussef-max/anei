-- Rollback for 0064_care_relationship_verified_policy.sql.
-- Preserve audit/request history by mapping CANCELLED requests to ENDED
-- before restoring the pre-0064 status check constraint, then drop requires_verified_parent.

UPDATE "specialist_student_assignment"
SET
  "status" = 'ENDED',
  "end_date" = COALESCE("end_date", "updated_at", now()),
  "end_reason" = COALESCE("end_reason", 'ROLLBACK_FROM_CANCELLED')
WHERE "status" = 'CANCELLED';

ALTER TABLE "specialist_student_assignment"
  DROP CONSTRAINT IF EXISTS "specialist_student_assignment_status_check",
  ADD CONSTRAINT "specialist_student_assignment_status_check"
    CHECK ("status" IN ('PENDING', 'ACTIVE', 'DECLINED', 'ENDED')),
  DROP COLUMN IF EXISTS "requires_verified_parent";
