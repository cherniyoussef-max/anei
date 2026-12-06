-- Rollback for 0064_care_relationship_verified_policy.sql.
-- Preserve assignment-level Phase 02 access classifications and CANCELLED markers
-- before dropping requires_verified_parent so a subsequent reapply of 0064 restores
-- exact grandfathered vs verified-only classifications without privilege escalation.

CREATE TABLE IF NOT EXISTS "_anei_rollback_0064_care_classification" (
  "assignment_id" text PRIMARY KEY,
  "requires_verified_parent" boolean NOT NULL,
  "was_cancelled" boolean NOT NULL DEFAULT false,
  "saved_at" timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'specialist_student_assignment'
      AND column_name = 'requires_verified_parent'
  ) THEN
    INSERT INTO "_anei_rollback_0064_care_classification" (
      "assignment_id",
      "requires_verified_parent",
      "was_cancelled",
      "saved_at"
    )
    SELECT
      "id",
      "requires_verified_parent",
      ("status" = 'CANCELLED'),
      now()
    FROM "specialist_student_assignment"
    ON CONFLICT ("assignment_id") DO UPDATE
      SET "requires_verified_parent" = EXCLUDED."requires_verified_parent",
          "was_cancelled" = EXCLUDED."was_cancelled",
          "saved_at" = EXCLUDED."saved_at";
  END IF;
END $$;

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
