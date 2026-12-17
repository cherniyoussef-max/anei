-- Migration 0083: Specialist booking payment hold with automatic expiry
-- Specialists start as AWAITING_PAYMENT with a 20-minute hold_expires_at deadline.
-- Expired holds move to CANCELLED (cancellation_reason = 'PAYMENT_TIMEOUT') so the slot
-- is released back to other families while keeping completed/active holds unique.

ALTER TABLE "avs_booking_requests"
  ADD COLUMN IF NOT EXISTS "hold_expires_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "cancellation_reason" text,
  ADD COLUMN IF NOT EXISTS "cancelled_at" timestamptz;

ALTER TABLE "avs_booking_requests" DROP CONSTRAINT IF EXISTS "avs_booking_status_check";
ALTER TABLE "avs_booking_requests"
  ADD CONSTRAINT "avs_booking_status_check"
  CHECK ("status" IN (
    'AWAITING_PAYMENT',
    'AWAITING_PRACTITIONER_CONFIRMATION',
    'PENDING',
    'CONFIRMED',
    'DECLINED',
    'COMPLETED',
    'CANCELLED'
  ));

ALTER TABLE "avs_booking_requests" DROP CONSTRAINT IF EXISTS "avs_booking_payment_hold_check";
ALTER TABLE "avs_booking_requests"
  ADD CONSTRAINT "avs_booking_payment_hold_check"
  CHECK ("status" <> 'AWAITING_PAYMENT' OR "hold_expires_at" IS NOT NULL);

DROP INDEX IF EXISTS "avs_booking_slot_unique";
CREATE UNIQUE INDEX "avs_booking_slot_unique"
  ON "avs_booking_requests" ("avs_profile_id", "requested_date", "requested_time_slot")
  WHERE "status" IN (
    'AWAITING_PAYMENT',
    'AWAITING_PRACTITIONER_CONFIRMATION',
    'PENDING',
    'CONFIRMED'
  );

CREATE INDEX IF NOT EXISTS "avs_booking_hold_expires_idx"
  ON "avs_booking_requests" ("hold_expires_at")
  WHERE "status" = 'AWAITING_PAYMENT';
