-- Rollback for 0065_family_child_data_verified_policy.sql.
-- Snapshots AVS assignment requires_verified_parent and CRM appointment
-- (requires_verified_parent, legacy_student_user_id) classifications before
-- dropping the columns so reapply restores them while classifying rollback-window
-- inserts and reassigned contacts as verified-only.

CREATE TABLE IF NOT EXISTS "_anei_rollback_0065_avs_classification" (
  "assignment_id" text PRIMARY KEY,
  "requires_verified_parent" boolean NOT NULL,
  "saved_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "_anei_rollback_0065_appt_classification" (
  "appointment_id" text PRIMARY KEY,
  "requires_verified_parent" boolean NOT NULL,
  "legacy_student_user_id" text,
  "saved_at" timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'avs_student_assignment'
      AND column_name = 'requires_verified_parent'
  ) THEN
    INSERT INTO "_anei_rollback_0065_avs_classification" (
      "assignment_id",
      "requires_verified_parent",
      "saved_at"
    )
    SELECT "id", "requires_verified_parent", now()
    FROM "avs_student_assignment"
    ON CONFLICT ("assignment_id") DO UPDATE
      SET "requires_verified_parent" = EXCLUDED."requires_verified_parent",
          "saved_at" = EXCLUDED."saved_at";
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'appointment'
      AND column_name = 'requires_verified_parent'
  ) THEN
    IF EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'appointment'
        AND column_name = 'legacy_student_user_id'
    ) THEN
      INSERT INTO "_anei_rollback_0065_appt_classification" (
        "appointment_id",
        "requires_verified_parent",
        "legacy_student_user_id",
        "saved_at"
      )
      SELECT "id", "requires_verified_parent", "legacy_student_user_id", now()
      FROM "appointment"
      ON CONFLICT ("appointment_id") DO UPDATE
        SET "requires_verified_parent" = EXCLUDED."requires_verified_parent",
            "legacy_student_user_id" = EXCLUDED."legacy_student_user_id",
            "saved_at" = EXCLUDED."saved_at";
    ELSE
      INSERT INTO "_anei_rollback_0065_appt_classification" (
        "appointment_id",
        "requires_verified_parent",
        "legacy_student_user_id",
        "saved_at"
      )
      SELECT "id", "requires_verified_parent", NULL, now()
      FROM "appointment"
      ON CONFLICT ("appointment_id") DO UPDATE
        SET "requires_verified_parent" = EXCLUDED."requires_verified_parent",
            "legacy_student_user_id" = EXCLUDED."legacy_student_user_id",
            "saved_at" = EXCLUDED."saved_at";
    END IF;
  END IF;
END $$;

ALTER TABLE "avs_student_assignment"
  DROP COLUMN IF EXISTS "requires_verified_parent";

ALTER TABLE "appointment"
  DROP CONSTRAINT IF EXISTS "appointment_legacy_student_check",
  DROP COLUMN IF EXISTS "legacy_student_user_id",
  DROP COLUMN IF EXISTS "requires_verified_parent";
