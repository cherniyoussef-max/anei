-- Reversible rollback for 0074_whatsapp_consent_phone_binding.sql
--
-- Fail-closed downgrade invariant:
-- Before older pre-0074 application code (which ignores `whatsapp_opt_in_phone`)
-- can dispatch any WhatsApp message, no contact whose destination phone binding
-- is missing or mismatches its current canonical normalized phone may remain
-- effectively `whatsapp_opt_in = true`.
--
-- Operational rollback sequence:
--   1. Pause/stop outbound WhatsApp worker dispatch (or set ENABLE_WHATSAPP=false).
--   2. Execute this rollback SQL inside a single transaction.
--   3. Deploy/start pre-0074 application code.
-- Operational impact:
--   - Legacy unbound contacts (`whatsapp_opt_in_phone IS NULL`) and mismatched-phone
--     contacts have `whatsapp_opt_in` cleared to `false` (`whatsapp_opt_in_at = NULL`).
--   - `whatsapp_opt_out_at` is intentionally preserved untouched so cleared
--     records are NEVER misrepresented as explicit user opt-outs.
--   - Contacts with a verified matching `whatsapp_opt_in_phone` keep
--     `whatsapp_opt_in = true`; if 0074 is later reapplied, they re-enter fail-closed
--     unbound status until re-confirmed unless restored from pre-rollback backup.

BEGIN;

UPDATE "crm_contact"
SET
  "whatsapp_opt_in" = false,
  "whatsapp_opt_in_at" = NULL
WHERE "whatsapp_opt_in" = true
  AND (
    "whatsapp_opt_in_phone" IS NULL
    OR "phone" IS NULL
    OR "phone" = ''
    OR "whatsapp_opt_in_phone" <> (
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
  );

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
