-- Rollback: 0084_booking_cancellation

DELETE FROM "outbox_event" WHERE "event_type" = 'BOOKING_CANCELLATION_EMAIL';

ALTER TABLE "outbox_event" DROP CONSTRAINT IF EXISTS "outbox_event_event_type_check";
ALTER TABLE "outbox_event"
  ADD CONSTRAINT "outbox_event_event_type_check"
  CHECK ("event_type" IN (
    'WHATSAPP_TEMPLATE_SEND',
    'AUTOMATION_TRIGGER',
    'WHATSAPP_AI_REPLY',
    'BROADCAST_EMAIL_SEND',
    'CONTACT_EMAIL_SEND',
    'CRM_AUTOMATION_EXECUTE',
    'PRACTITIONER_APPLICATION_EMAIL'
  ));

DROP INDEX IF EXISTS "payment_refunds_idempotency_key_unique";

ALTER TABLE "payment_refunds"
  DROP COLUMN IF EXISTS "idempotency_key";

DROP INDEX IF EXISTS "avs_booking_prac_cancel_idx";

ALTER TABLE "avs_booking_requests" DROP CONSTRAINT IF EXISTS "avs_booking_cancellation_reason_check";
ALTER TABLE "avs_booking_requests" DROP CONSTRAINT IF EXISTS "avs_booking_cancellation_amounts_sum_check";
ALTER TABLE "avs_booking_requests" DROP CONSTRAINT IF EXISTS "avs_booking_cancellation_amounts_nonneg_check";
ALTER TABLE "avs_booking_requests" DROP CONSTRAINT IF EXISTS "avs_booking_cancelled_by_role_check";

ALTER TABLE "avs_booking_requests"
  DROP COLUMN IF EXISTS "platform_kept_millimes",
  DROP COLUMN IF EXISTS "practitioner_kept_millimes",
  DROP COLUMN IF EXISTS "refund_amount_millimes",
  DROP COLUMN IF EXISTS "cancelled_by_role",
  DROP COLUMN IF EXISTS "cancelled_by_user_id";
