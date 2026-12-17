-- Migration 0084: Appointment cancellation tracking, refund splits, practitioner 30-day flag index,
-- idempotent refund keys, and outbox email event type. Additive & idempotent.

ALTER TABLE "avs_booking_requests"
  ADD COLUMN IF NOT EXISTS "cancelled_by_user_id" text REFERENCES "user"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "cancelled_by_role" text,
  ADD COLUMN IF NOT EXISTS "refund_amount_millimes" integer,
  ADD COLUMN IF NOT EXISTS "practitioner_kept_millimes" integer,
  ADD COLUMN IF NOT EXISTS "platform_kept_millimes" integer;

ALTER TABLE "avs_booking_requests" DROP CONSTRAINT IF EXISTS "avs_booking_cancelled_by_role_check";
ALTER TABLE "avs_booking_requests"
  ADD CONSTRAINT "avs_booking_cancelled_by_role_check"
  CHECK ("cancelled_by_role" IS NULL OR "cancelled_by_role" IN ('FAMILY', 'PRACTITIONER', 'SYSTEM'));

ALTER TABLE "avs_booking_requests" DROP CONSTRAINT IF EXISTS "avs_booking_cancellation_amounts_nonneg_check";
ALTER TABLE "avs_booking_requests"
  ADD CONSTRAINT "avs_booking_cancellation_amounts_nonneg_check"
  CHECK (
    ("refund_amount_millimes" IS NULL OR "refund_amount_millimes" >= 0)
    AND ("practitioner_kept_millimes" IS NULL OR "practitioner_kept_millimes" >= 0)
    AND ("platform_kept_millimes" IS NULL OR "platform_kept_millimes" >= 0)
  );

ALTER TABLE "avs_booking_requests" DROP CONSTRAINT IF EXISTS "avs_booking_cancellation_amounts_sum_check";
ALTER TABLE "avs_booking_requests"
  ADD CONSTRAINT "avs_booking_cancellation_amounts_sum_check"
  CHECK (
    ("refund_amount_millimes" IS NULL AND "practitioner_kept_millimes" IS NULL AND "platform_kept_millimes" IS NULL)
    OR (
      "refund_amount_millimes" IS NOT NULL
      AND "practitioner_kept_millimes" IS NOT NULL
      AND "platform_kept_millimes" IS NOT NULL
      AND "refund_amount_millimes" + "practitioner_kept_millimes" + "platform_kept_millimes" = "amount_millimes"
    )
  );

ALTER TABLE "avs_booking_requests" DROP CONSTRAINT IF EXISTS "avs_booking_cancellation_reason_check";
ALTER TABLE "avs_booking_requests"
  ADD CONSTRAINT "avs_booking_cancellation_reason_check"
  CHECK (
    "cancellation_reason" IS NULL
    OR "cancellation_reason" IN (
      'PAYMENT_TIMEOUT',
      'FAMILY_FREE',
      'FAMILY_LATE',
      'FAMILY_UNCONFIRMED',
      'PRACTITIONER',
      'NO_SHOW'
    )
  );

CREATE INDEX IF NOT EXISTS "avs_booking_prac_cancel_idx"
  ON "avs_booking_requests" ("avs_profile_id", "cancelled_by_role", "cancelled_at");

ALTER TABLE "payment_refunds"
  ADD COLUMN IF NOT EXISTS "idempotency_key" text;

CREATE UNIQUE INDEX IF NOT EXISTS "payment_refunds_idempotency_key_unique"
  ON "payment_refunds" ("idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;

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
    'PRACTITIONER_APPLICATION_EMAIL',
    'BOOKING_CANCELLATION_EMAIL'
  ));
