-- Phase 03: separate appointment ownership (`student_user_id`) from family-link
-- verification (`requires_verified_parent`), preserve established pre-cutover
-- AVS assignments and child-bound pre-cutover appointments for LEGACY_UNREVIEWED
-- guardians, and require verified family authorization for:
--   - all newly created AVS assignments and student appointments
--   - any pre-0065 appointment whose CRM contact had linked_user_id IS NULL at cutover
--   - any appointment whose legacy privilege is invalidated on contact unlink/reassignment
-- Appointment ownership (`student_user_id`) never transfers when a CRM contact is
-- reassigned from child A to child B.

ALTER TABLE "avs_student_assignment"
  ADD COLUMN IF NOT EXISTS "requires_verified_parent" boolean NOT NULL DEFAULT false;

ALTER TABLE "avs_student_assignment"
  ALTER COLUMN "requires_verified_parent" SET DEFAULT true;

ALTER TABLE "appointment"
  ADD COLUMN IF NOT EXISTS "requires_verified_parent" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "student_user_id" text REFERENCES "user"("id") ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS "appointment_student_idx" ON "appointment" ("student_user_id");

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
    -- Preserve original appointment ownership (`student_user_id`) so cross-child
    -- contact reassignment never transfers child A's appointments to child B.
    -- Fail closed legacy parent privilege (`requires_verified_parent = true`)
    -- whenever the contact was unlinked or reassigned during rollback.
    -- Previously unlinked appointments (`c.student_user_id IS NULL`) stay NULL
    -- until an explicit, authorized first association binds them.
    UPDATE "appointment" AS a
    SET
      "student_user_id" = CASE
        WHEN c."student_user_id" IS NOT NULL
          AND EXISTS (SELECT 1 FROM "user" AS u WHERE u."id" = c."student_user_id")
        THEN c."student_user_id"
        ELSE NULL
      END,
      "requires_verified_parent" = CASE
        WHEN c."requires_verified_parent" = false
          AND c."student_user_id" IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM "crm_contact" AS ct
            JOIN "user" AS u ON u."id" = ct."linked_user_id"
            WHERE ct."id" = a."contact_id"
              AND ct."linked_user_id" = c."student_user_id"
          )
        THEN false
        ELSE true
      END
    FROM "_anei_rollback_0065_appt_classification" AS c
    WHERE a."id" = c."appointment_id";

    UPDATE "appointment" AS a
    SET
      "requires_verified_parent" = true,
      "student_user_id" = NULL
    WHERE NOT EXISTS (
      SELECT 1
      FROM "_anei_rollback_0065_appt_classification" AS c
      WHERE c."appointment_id" = a."id"
    );

    DROP TABLE "_anei_rollback_0065_appt_classification";
  ELSE
    -- Initial migration of pre-0065 appointments: grandfather only rows whose
    -- CRM contact already links to a valid student user at cutover.
    UPDATE "appointment" AS a
    SET
      "requires_verified_parent" = (u."id" IS NULL),
      "student_user_id" = u."id"
    FROM "crm_contact" AS ct
    LEFT JOIN "user" AS u ON u."id" = ct."linked_user_id"
    WHERE ct."id" = a."contact_id";
  END IF;
END $$;

ALTER TABLE "appointment"
  ALTER COLUMN "requires_verified_parent" SET DEFAULT true,
  DROP CONSTRAINT IF EXISTS "appointment_legacy_student_check",
  DROP CONSTRAINT IF EXISTS "appointment_student_ownership_check",
  ADD CONSTRAINT "appointment_student_ownership_check"
    CHECK ("requires_verified_parent" OR "student_user_id" IS NOT NULL);
