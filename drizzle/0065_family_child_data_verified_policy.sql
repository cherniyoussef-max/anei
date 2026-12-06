-- Phase 03: preserve established pre-cutover AVS assignments and student
-- appointments for LEGACY_UNREVIEWED guardians while requiring verified family
-- authorization for all newly created AVS assignments and student appointments,
-- preserving per-row classifications across rollback/reapply.

ALTER TABLE "avs_student_assignment"
  ADD COLUMN IF NOT EXISTS "requires_verified_parent" boolean NOT NULL DEFAULT false;

ALTER TABLE "avs_student_assignment"
  ALTER COLUMN "requires_verified_parent" SET DEFAULT true;

ALTER TABLE "appointment"
  ADD COLUMN IF NOT EXISTS "requires_verified_parent" boolean NOT NULL DEFAULT false;

ALTER TABLE "appointment"
  ALTER COLUMN "requires_verified_parent" SET DEFAULT true;

DO $$
BEGIN
  IF to_regclass('_anei_rollback_0065_avs_classification') IS NOT NULL THEN
    UPDATE "avs_student_assignment" AS a
    SET "requires_verified_parent" = c."requires_verified_parent"
    FROM "_anei_rollback_0065_avs_classification" AS c
    WHERE a."id" = c."assignment_id";

    UPDATE "avs_student_assignment" AS a
    SET "requires_verified_parent" = true
    WHERE NOT EXISTS (
      SELECT 1
      FROM "_anei_rollback_0065_avs_classification" AS c
      WHERE c."assignment_id" = a."id"
    );

    DROP TABLE "_anei_rollback_0065_avs_classification";
  END IF;

  IF to_regclass('_anei_rollback_0065_appt_classification') IS NOT NULL THEN
    UPDATE "appointment" AS a
    SET "requires_verified_parent" = c."requires_verified_parent"
    FROM "_anei_rollback_0065_appt_classification" AS c
    WHERE a."id" = c."appointment_id";

    UPDATE "appointment" AS a
    SET "requires_verified_parent" = true
    WHERE NOT EXISTS (
      SELECT 1
      FROM "_anei_rollback_0065_appt_classification" AS c
      WHERE c."appointment_id" = a."id"
    );

    DROP TABLE "_anei_rollback_0065_appt_classification";
  END IF;
END $$;
