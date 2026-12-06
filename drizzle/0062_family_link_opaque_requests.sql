ALTER TABLE "parent_link_invitation"
  ALTER COLUMN "parent_student_link_id" DROP NOT NULL,
  ALTER COLUMN "student_user_id" DROP NOT NULL,
  ALTER COLUMN "intended_approver_user_id" DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS "target_email_hash" text;

ALTER TABLE "parent_link_invitation"
  DROP CONSTRAINT IF EXISTS "parent_link_invitation_self_check",
  ADD CONSTRAINT "parent_link_invitation_self_check"
    CHECK ("student_user_id" IS NULL OR "parent_user_id" != "student_user_id");

ALTER TABLE "parent_link_invitation"
  DROP CONSTRAINT IF EXISTS "parent_link_invitation_approver_check",
  ADD CONSTRAINT "parent_link_invitation_approver_check"
    CHECK ("intended_approver_user_id" IS NULL OR "parent_user_id" != "intended_approver_user_id");

ALTER TABLE "parent_link_invitation"
  DROP CONSTRAINT IF EXISTS "parent_link_invitation_target_consistency_check",
  ADD CONSTRAINT "parent_link_invitation_target_consistency_check"
    CHECK (
      ("parent_student_link_id" IS NULL AND "student_user_id" IS NULL AND "intended_approver_user_id" IS NULL)
      OR
      ("parent_student_link_id" IS NOT NULL AND "student_user_id" IS NOT NULL AND "intended_approver_user_id" IS NOT NULL)
    );

CREATE UNIQUE INDEX IF NOT EXISTS "parent_link_invitation_parent_target_pending_unique"
  ON "parent_link_invitation" ("parent_user_id", "target_email_hash")
  WHERE "status" = 'PENDING' AND "target_email_hash" IS NOT NULL;
