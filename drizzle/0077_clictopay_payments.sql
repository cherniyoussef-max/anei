-- Phase 1 (Agent 12): ClicToPay as the active payment provider, preserving historical Flouci rows,
-- adding booking order support and full/partial refund tracking. Additive & idempotent.

ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "orders_provider_check";
ALTER TABLE "orders" ADD CONSTRAINT "orders_provider_check"
  CHECK ("provider" IN ('mock','flouci','clictopay','free'));

ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "orders_item_type_check";
ALTER TABLE "orders" ADD CONSTRAINT "orders_item_type_check"
  CHECK ("item_type" IN ('course','resource','booking'));

ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "orders_status_check";
ALTER TABLE "orders" ADD CONSTRAINT "orders_status_check"
  CHECK ("status" IN ('pending','paid','failed','expired','cancelled','partially_refunded','refunded'));

ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_provider_check";
ALTER TABLE "payments" ADD CONSTRAINT "payments_provider_check"
  CHECK ("provider" IN ('mock','flouci','clictopay'));

ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_status_check";
ALTER TABLE "payments" ADD CONSTRAINT "payments_status_check"
  CHECK ("status" IN ('pending','paid','failed','expired','cancelled','partially_refunded','refunded'));

ALTER TABLE "payments"
  ADD COLUMN IF NOT EXISTS "refunded_millimes" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "refunded_at" timestamp with time zone;

ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_refunded_range";
ALTER TABLE "payments" ADD CONSTRAINT "payments_refunded_range"
  CHECK ("refunded_millimes" >= 0 AND "refunded_millimes" <= "amount_millimes");

CREATE TABLE IF NOT EXISTS "payment_refunds" (
  "id" text PRIMARY KEY NOT NULL,
  "payment_id" text NOT NULL REFERENCES "payments"("id") ON DELETE cascade,
  "order_id" text NOT NULL REFERENCES "orders"("id") ON DELETE cascade,
  "actor_user_id" text REFERENCES "user"("id") ON DELETE set null,
  "provider" text NOT NULL,
  "external_refund_id" text,
  "amount_millimes" integer NOT NULL,
  "reason" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "raw" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE "payment_refunds" DROP CONSTRAINT IF EXISTS "payment_refunds_amount_positive";
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_amount_positive"
  CHECK ("amount_millimes" > 0);

ALTER TABLE "payment_refunds" DROP CONSTRAINT IF EXISTS "payment_refunds_provider_check";
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_provider_check"
  CHECK ("provider" IN ('mock','clictopay'));

ALTER TABLE "payment_refunds" DROP CONSTRAINT IF EXISTS "payment_refunds_status_check";
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_status_check"
  CHECK ("status" IN ('pending','succeeded','failed'));

CREATE INDEX IF NOT EXISTS "payment_refunds_payment_idx" ON "payment_refunds" ("payment_id");
CREATE INDEX IF NOT EXISTS "payment_refunds_order_idx" ON "payment_refunds" ("order_id");
