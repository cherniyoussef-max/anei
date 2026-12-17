-- Rollback: 0083_booking_payment_hold

DROP INDEX IF EXISTS "avs_booking_hold_expires_idx";

ALTER TABLE "avs_booking_requests" DROP CONSTRAINT IF EXISTS "avs_booking_payment_hold_check";

-- Normalize newly added statuses before restoring the stricter status check and unique index.
UPDATE "avs_booking_requests"
SET "status" = 'DECLINED'
WHERE "status" IN ('AWAITING_PAYMENT', 'CANCELLED');

DROP INDEX IF EXISTS "avs_booking_slot_unique";
CREATE UNIQUE INDEX "avs_booking_slot_unique"
  ON "avs_booking_requests" ("avs_profile_id", "requested_date", "requested_time_slot")
  WHERE "status" IN ('AWAITING_PRACTITIONER_CONFIRMATION', 'PENDING', 'CONFIRMED');

ALTER TABLE "avs_booking_requests" DROP CONSTRAINT IF EXISTS "avs_booking_status_check";
ALTER TABLE "avs_booking_requests"
  ADD CONSTRAINT "avs_booking_status_check"
  CHECK ("status" IN (
    'AWAITING_PRACTITIONER_CONFIRMATION',
    'PENDING',
    'CONFIRMED',
    'DECLINED',
    'COMPLETED'
  ));

ALTER TABLE "avs_booking_requests"
  DROP COLUMN IF EXISTS "cancelled_at",
  DROP COLUMN IF EXISTS "cancellation_reason",
  DROP COLUMN IF EXISTS "hold_expires_at";
