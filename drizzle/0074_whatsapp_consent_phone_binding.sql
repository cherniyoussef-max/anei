-- Phase 12 finish hardening: bind WhatsApp marketing/automation consent
-- strictly to the canonical normalized phone number for which it was granted.
--
-- Backfill / legacy fail-closed policy:
-- Pre-0074 `crm_contact` rows keep `whatsapp_opt_in_phone = NULL` rather than
-- blindly binding consent to the current `phone` column (which may have been
-- edited after consent was recorded), and `whatsapp_opt_out_at` is left
-- untouched so legacy rows are NOT represented as explicit user opt-outs.
-- Because application and SQL eligibility checks require a non-null
-- `whatsapp_opt_in_phone` matching the canonical normalized `phone`, existing
-- unbound rows fail closed until fresh consent is confirmed for a valid phone.

ALTER TABLE "crm_contact"
  ADD COLUMN IF NOT EXISTS "whatsapp_opt_in_phone" text;

DROP INDEX IF EXISTS "crm_contact_org_wa_eligible_idx";

CREATE INDEX IF NOT EXISTS "crm_contact_org_wa_eligible_idx"
  ON "crm_contact" ("organization_id", "status", "whatsapp_opt_in", "whatsapp_suppressed")
  WHERE "status" = 'ACTIVE'
    AND "whatsapp_opt_in" = true
    AND "whatsapp_suppressed" = false
    AND "whatsapp_opt_out_at" IS NULL
    AND "whatsapp_opt_in_phone" IS NOT NULL;
