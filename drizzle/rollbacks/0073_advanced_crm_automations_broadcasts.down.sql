-- Rollback for Phase 12 Advanced CRM migration 0073.
-- Drops new CRM automation/broadcast tables, contact consent columns, and restores outbox_event CHECK.

DROP INDEX IF EXISTS "crm_broadcast_recipient_wa_msg_idx";
DROP INDEX IF EXISTS "crm_broadcast_recipient_broadcast_phone_unique";
DROP INDEX IF EXISTS "crm_broadcast_recipient_broadcast_contact_unique";
DROP TABLE IF EXISTS "crm_broadcast_recipient";

DROP INDEX IF EXISTS "crm_broadcast_org_window_idx";
DROP INDEX IF EXISTS "crm_broadcast_org_created_idx";
DROP INDEX IF EXISTS "crm_broadcast_org_request_unique";
DROP INDEX IF EXISTS "crm_broadcast_id_org_unique";
DROP TABLE IF EXISTS "crm_broadcast";

DROP INDEX IF EXISTS "crm_automation_run_wa_msg_idx";
DROP INDEX IF EXISTS "crm_automation_run_org_created_idx";
DROP INDEX IF EXISTS "crm_automation_run_rule_event_unique";
DROP TABLE IF EXISTS "crm_automation_run";

DROP INDEX IF EXISTS "crm_automation_rule_org_created_idx";
DROP INDEX IF EXISTS "crm_automation_rule_org_trigger_status_idx";
DROP INDEX IF EXISTS "crm_automation_rule_id_org_unique";
DROP TABLE IF EXISTS "crm_automation_rule";

DROP INDEX IF EXISTS "whatsapp_template_id_org_unique";
DROP INDEX IF EXISTS "crm_tag_id_org_unique";
DROP INDEX IF EXISTS "crm_contact_org_wa_eligible_idx";

ALTER TABLE "crm_contact"
  DROP COLUMN IF EXISTS "whatsapp_suppressed",
  DROP COLUMN IF EXISTS "whatsapp_opt_out_at",
  DROP COLUMN IF EXISTS "whatsapp_opt_in_at",
  DROP COLUMN IF EXISTS "whatsapp_opt_in";

ALTER TABLE "outbox_event" DROP CONSTRAINT IF EXISTS "outbox_event_event_type_check";
ALTER TABLE "outbox_event" ADD CONSTRAINT "outbox_event_event_type_check"
  CHECK ("event_type" IN ('WHATSAPP_TEMPLATE_SEND','AUTOMATION_TRIGGER','WHATSAPP_AI_REPLY','BROADCAST_EMAIL_SEND','CONTACT_EMAIL_SEND'));
