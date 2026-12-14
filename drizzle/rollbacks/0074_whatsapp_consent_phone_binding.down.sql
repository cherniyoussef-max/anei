-- Reversible fail-closed rollback for 0074_whatsapp_consent_phone_binding.sql
--
-- Fail-closed downgrade invariant:
--   1. Pre-0074 application code ignores `whatsapp_opt_in_phone` and does NOT
--      invalidate `whatsapp_opt_in` when a contact's phone number is later
--      edited. Therefore, merely pausing outbound workers during the migration
--      is NOT sufficient once pre-0074 code resumes dispatching (unless outbound
--      WhatsApp dispatch remains verifiably disabled for the entire period the
--      old code is running).
--   2. Non-empty invalid `phone` values normalize to NULL; comparing nullable
--      values with `<>` previously evaluated to UNKNOWN and failed to clear
--      invalid-phone rows. Null-safe `IS DISTINCT FROM` is required whenever
--      comparing against canonical normalized phones.
--   3. Consequently, before dropping `whatsapp_opt_in_phone`, this rollback:
--      (a) clears unbound, invalid/NULL-normalizing (`IS DISTINCT FROM`), and
--          mismatched consent bindings, AND
--      (b) unconditionally clears ALL remaining active `whatsapp_opt_in = true`
--          flags — including rows whose `whatsapp_opt_in_phone` currently
--          matches their current normalized `phone`.
--   4. `whatsapp_opt_out_at` is intentionally preserved untouched so rollback
--      never falsely records an explicit user opt-out.
--
-- Re-consent consequence:
--   All formerly opted-in contacts are set to `whatsapp_opt_in = false`
--   (`whatsapp_opt_in_at = NULL`) on rollback, and reapplying 0074 does NOT
--   restore cleared consent. Every cleared contact requires fresh explicit
--   phone-bound confirmation before becoming send-eligible again.

BEGIN;

-- Pass 1: Clear unbound, invalid/NULL-normalizing (IS DISTINCT FROM), and mismatched bindings.
UPDATE "crm_contact"
SET
  "whatsapp_opt_in" = false,
  "whatsapp_opt_in_at" = NULL
WHERE "whatsapp_opt_in" = true
  AND (
    "whatsapp_opt_in_phone" IS NULL
    OR "whatsapp_opt_in_phone" IS DISTINCT FROM (
      CASE
        WHEN "crm_contact"."phone" IS NULL OR "crm_contact"."phone" = '' THEN NULL
        ELSE (
          SELECT CASE
            WHEN length(v.norm) BETWEEN 11 AND 15 THEN v.norm
            ELSE NULL
          END
          FROM (
            SELECT CASE
              WHEN length(d.digits) = 8 AND left(d.digits, 3) <> '216' AND strpos("crm_contact"."phone", '+') = 0
                THEN '216' || d.digits
              ELSE d.digits
            END AS norm
            FROM (SELECT regexp_replace("crm_contact"."phone", '[^0123456789]', '', 'g') AS digits) d
          ) v
        )
      END
    )
  );

-- Pass 2: Clear all remaining active whatsapp_opt_in = true flags (including
-- currently matching bound rows) so pre-0074 code cannot later dispatch to an
-- edited phone number, while leaving whatsapp_opt_out_at unchanged.
UPDATE "crm_contact"
SET
  "whatsapp_opt_in" = false,
  "whatsapp_opt_in_at" = NULL
WHERE "whatsapp_opt_in" = true;

DROP INDEX IF EXISTS "crm_contact_org_wa_eligible_idx";

ALTER TABLE "crm_contact"
  DROP COLUMN IF EXISTS "whatsapp_opt_in_phone";

CREATE INDEX IF NOT EXISTS "crm_contact_org_wa_eligible_idx"
  ON "crm_contact" ("organization_id", "status", "whatsapp_opt_in", "whatsapp_suppressed")
  WHERE "status" = 'ACTIVE'
    AND "whatsapp_opt_in" = true
    AND "whatsapp_suppressed" = false
    AND "whatsapp_opt_out_at" IS NULL;

COMMIT;
