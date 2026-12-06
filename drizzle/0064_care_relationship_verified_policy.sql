-- Phase 02: distinguish verified-required care relationships from pre-existing
-- established care relationships, require verified family authorization before any
-- pre-migration PENDING request becomes ACTIVE, preserve assignment-level access
-- classifications across rollback/reapply, and support CANCELLED status.

ALTER TABLE "specialist_student_assignment"
  ADD COLUMN IF NOT EXISTS "requires_verified_parent" boolean NOT NULL DEFAULT false;

-- Pre-migration PENDING requests have not yet become ACTIVE and must satisfy
-- verified family authorization before becoming active.
UPDATE "specialist_student_assignment"
SET "requires_verified_parent" = true
WHERE "status" = 'PENDING';

-- Any new assignment inserted after this migration defaults to requiring verified parent links.
ALTER TABLE "specialist_student_assignment"
  ALTER COLUMN "requires_verified_parent" SET DEFAULT true;

ALTER TABLE "specialist_student_assignment"
  DROP CONSTRAINT IF EXISTS "specialist_student_assignment_status_check",
  ADD CONSTRAINT "specialist_student_assignment_status_check"
    CHECK ("status" IN ('PENDING', 'ACTIVE', 'DECLINED', 'ENDED', 'CANCELLED'));

DO $$
BEGIN
  IF to_regclass('_anei_rollback_0064_care_classification') IS NOT NULL THEN
    -- Restore exact per-assignment classifications and CANCELLED markers for rows present in the snapshot.
    UPDATE "specialist_student_assignment" AS a
    SET
      "requires_verified_parent" = c."requires_verified_parent",
      "status" = CASE
        WHEN c."was_cancelled" AND a."status" = 'ENDED' THEN 'CANCELLED'
        ELSE a."status"
      END
    FROM "_anei_rollback_0064_care_classification" AS c
    WHERE a."id" = c."assignment_id";

    -- Classify every assignment absent from the rollback snapshot as verified-only,
    -- including when the snapshot contains zero rows.
    UPDATE "specialist_student_assignment" AS a
    SET "requires_verified_parent" = true
    WHERE NOT EXISTS (
      SELECT 1
      FROM "_anei_rollback_0064_care_classification" AS c
      WHERE c."assignment_id" = a."id"
    );

    DROP TABLE "_anei_rollback_0064_care_classification";
  END IF;
END $$;
