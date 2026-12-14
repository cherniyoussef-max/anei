-- Reversible rollback for 0074_whatsapp_consent_phone_binding.sql

DROP INDEX IF EXISTS "crm_contact_org_wa_eligible_idx";

ALTER TABLE "crm_contact"
  DROP COLUMN IF EXISTS "whatsapp_opt_in_phone";

CREATE INDEX IF NOT EXISTS "crm_contact_org_wa_eligible_idx"
  ON "crm_contact" ("organization_id", "status", "whatsapp_opt_in", "whatsapp_suppressed")
  WHERE "status" = 'ACTIVE'
    AND "whatsapp_opt_in" = true
    AND "whatsapp_suppressed" = false
    AND "whatsapp_opt_out_at" IS NULL;
