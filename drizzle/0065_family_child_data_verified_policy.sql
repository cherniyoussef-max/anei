-- Phase 03: preserve established pre-cutover AVS assignments and student
-- appointments for LEGACY_UNREVIEWED guardians only for the exact student
-- already linked to that appointment's CRM contact at 0065 cutover, while
-- requiring verified family authorization for:
--   - all newly created AVS assignments and student appointments
--   - any pre-0065 appointment whose CRM contact had linked_user_id IS NULL at cutover
--   - any appointment whose CRM contact is linked or reassigned later
-- Preserves per-row classifications cleanly across rollback/reapply.

ALTER TABLE "avs_student_assignment"
  ADD COLUMN IF NOT EXISTS "requires_verified_parent" boolean NOT NULL DEFAULT false;

ALTER TABLE "avs_student_assignment"
  ALTER COLUMN "requires_verified_parent" SET DEFAULT true;

ALTER TABLE "appointment"
  ADD COLUMN IF NOT EXISTS "requires_verified_parent" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "legacy_student_user_id" text REFERENCES "user"("id") ON DELETE RESTRICT;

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
    -- Restore saved classification only while the appointment's CRM contact still
    -- resolves to the same grandfathered child; unlinked or reassigned contacts fail closed.
    UPDATE "appointment" AS a
    SET
      "requires_verified_parent" = CASE
        WHEN c."requires_verified_parent" = false
          AND c."legacy_student_user_id" IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM "crm_contact" AS ct
            JOIN "user" AS u ON u."id" = ct."linked_user_id"
            WHERE ct."id" = a."contact_id"
              AND ct."linked_user_id" = c."legacy_student_user_id"
          )
        THEN false
        ELSE true
      END,
      "legacy_student_user_id" = CASE
        WHEN c."requires_verified_parent" = false
          AND c."legacy_student_user_id" IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM "crm_contact" AS ct
            JOIN "user" AS u ON u."id" = ct."linked_user_id"
            WHERE ct."id" = a."contact_id"
              AND ct."linked_user_id" = c."legacy_student_user_id"
          )
        THEN c."legacy_student_user_id"
        ELSE NULL
      END
    FROM "_anei_rollback_0065_appt_classification" AS c
    WHERE a."id" = c."appointment_id";

    UPDATE "appointment" AS a
    SET
      "requires_verified_parent" = true,
      "legacy_student_user_id" = NULL
    WHERE NOT EXISTS (
      SELECT 1
      FROM "_anei_rollback_0065_appt_classification" AS c
      WHERE c."appointment_id" = a."id"
    );

    DROP TABLE "_anei_rollback_0065_appt_classification";
  ELSE
    -- Initial migration of pre-0065 appointments: grandfather only rows whose
    -- CRM contact already points to a specific student at cutover.
    UPDATE "appointment" AS a
    SET
      "requires_verified_parent" = (ct."linked_user_id" IS NULL),
      "legacy_student_user_id" = ct."linked_user_id"
    FROM "crm_contact" AS ct
    WHERE ct."id" = a."contact_id";
  END IF;
END $$;

ALTER TABLE "appointment"
  ALTER COLUMN "requires_verified_parent" SET DEFAULT true,
  DROP CONSTRAINT IF EXISTS "appointment_legacy_student_check",
  ADD CONSTRAINT "appointment_legacy_student_check"
    CHECK ("requires_verified_parent" OR "legacy_student_user_id" IS NOT NULL);
