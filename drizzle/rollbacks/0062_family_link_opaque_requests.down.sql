DROP INDEX IF EXISTS "parent_link_invitation_parent_target_pending_unique";

DELETE FROM "parent_link_invitation"
WHERE "parent_student_link_id" IS NULL
   OR "student_user_id" IS NULL
   OR "intended_approver_user_id" IS NULL;

ALTER TABLE "parent_link_invitation"
  DROP CONSTRAINT IF EXISTS "parent_link_invitation_target_consistency_check",
  DROP CONSTRAINT IF EXISTS "parent_link_invitation_approver_check",
  DROP CONSTRAINT IF EXISTS "parent_link_invitation_self_check",
  DROP COLUMN IF EXISTS "target_email_hash",
  ALTER COLUMN "parent_student_link_id" SET NOT NULL,
  ALTER COLUMN "student_user_id" SET NOT NULL,
  ALTER COLUMN "intended_approver_user_id" SET NOT NULL;

ALTER TABLE "parent_link_invitation"
  ADD CONSTRAINT "parent_link_invitation_self_check" CHECK ("parent_user_id" != "student_user_id"),
  ADD CONSTRAINT "parent_link_invitation_approver_check" CHECK ("parent_user_id" != "intended_approver_user_id");
