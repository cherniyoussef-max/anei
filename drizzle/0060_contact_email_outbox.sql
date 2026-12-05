ALTER TABLE "outbox_event" DROP CONSTRAINT "outbox_event_event_type_check";
ALTER TABLE "outbox_event" ADD CONSTRAINT "outbox_event_event_type_check"
  CHECK ("event_type" IN ('WHATSAPP_TEMPLATE_SEND', 'AUTOMATION_TRIGGER', 'WHATSAPP_AI_REPLY', 'BROADCAST_EMAIL_SEND', 'CONTACT_EMAIL_SEND'));
