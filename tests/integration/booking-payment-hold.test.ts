/**
 * Integration tests verifying specialist booking payment holds:
 * 1) Active holds block a second family, expireBookingHolds() releases the slot & cancels open pending orders.
 * 2) Payment verified after hold expiry re-attaches when the slot is still free.
 * 3) Payment verified after hold expiry queues a payment_refunds row (no provider call) when the slot was taken.
 */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Client } from "pg";
import { startFakeClicToPayServer } from "../../scripts/fake-clictopay";

const url =
  process.env.TEST_DATABASE_URL ??
  (process.env.NODE_ENV !== "production" ? "postgresql://anei:anei@127.0.0.1:5432/anei" : undefined);

let fakeServer: Awaited<ReturnType<typeof startFakeClicToPayServer>> | null = null;

async function ensureFakeServer() {
  if (!fakeServer) {
    fakeServer = await startFakeClicToPayServer(0);
    process.env.ENABLE_CLICTOPAY = "true";
    process.env.CLICTOPAY_USERNAME = "integration-merchant";
    process.env.CLICTOPAY_PASSWORD = "integration-password";
    process.env.CLICTOPAY_BASE_URL = fakeServer.baseUrl;
    process.env.CLICTOPAY_RETURN_BASE_URL = "http://localhost:3224";
  }
  return fakeServer;
}

async function withClient(run: (client: Client) => Promise<void>) {
  if (!url) return;
  await ensureFakeServer();
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await run(client);
  } finally {
    await client.end();
  }
}

async function seedSpecialistAndParents(client: Client) {
  const practitionerUserId = crypto.randomUUID();
  const profileId = crypto.randomUUID();
  const parentAId = crypto.randomUUID();
  const parentBId = crypto.randomUUID();

  await client.query(
    `insert into "user" (id, name, email, email_verified, role, created_at, updated_at)
     values
       ($1, 'Dr Hold Test', $2, true, 'USER', now(), now()),
       ($3, 'Parent A', $4, true, 'USER', now(), now()),
       ($5, 'Parent B', $6, true, 'USER', now(), now())`,
    [
      practitionerUserId,
      `hold-prac-${practitionerUserId}@example.test`,
      parentAId,
      `hold-parent-a-${parentAId}@example.test`,
      parentBId,
      `hold-parent-b-${parentBId}@example.test`,
    ],
  );

  await client.query(
    `insert into avs_profiles
      (id, slug, user_id, directory_type, category, display_name, city_fr, city_ar, specialty_fr, specialty_ar,
       availability_fr, availability_ar, accepted_modalities, availability_status_label, consultation_duration_minutes,
       in_person_price_millimes, online_visio_price_millimes, hourly_rate_millimes, certified, verification_status, created_at, updated_at)
     values
      ($1, $2, $3, 'SPECIALIST', 'ORTHOPHONISTE', 'Dr Hold Test', 'Tunis', 'تونس', 'Orthophonie', 'تقويم النطق',
       'Disponible', 'متاح', 'BOTH', 'AVAILABLE_THIS_WEEK', 45, 50000, 45000, 50000, true, 'CERTIFIED_ACTIVE', now(), now())`,
    [profileId, `hold-spec-${profileId}`, practitionerUserId],
  );

  // Add active weekly rule every weekday 09:00-12:00 so computeFreeSlots produces 09:00, 10:00, etc.
  for (let weekday = 1; weekday <= 5; weekday += 1) {
    await client.query(
      `insert into practitioner_availability_rule
        (id, practitioner_profile_id, weekday, start_minute, end_minute, slot_minutes, modality, active, created_at, updated_at)
       values ($1, $2, $3, 540, 660, 45, 'IN_PERSON', true, now(), now())`,
      [crypto.randomUUID(), profileId, weekday],
    );
  }

  return { practitionerUserId, profileId, parentAId, parentBId };
}

async function submitFakeHostedDecision(checkoutUrl: string, action: "pay" | "decline") {
  const urlObj = new URL(checkoutUrl);
  const externalOrderId = urlObj.searchParams.get("orderId") ?? "";
  const response = await fetch(`${urlObj.origin}/payment/merchants/clictopay/pay`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ orderId: externalOrderId, action }).toString(),
    redirect: "manual",
  });
  return {
    status: response.status,
    location: response.headers.get("location") ?? "",
    externalOrderId,
  };
}

test.after(async () => {
  if (fakeServer) {
    await fakeServer.close();
    fakeServer = null;
  }
});

async function cleanupFixture(client: Client, profileId: string, userIds: string[]) {
  await client.query(
    `delete from payment_refunds where order_id in (select id from orders where user_id = any($1))`,
    [userIds],
  );
  await client.query(
    `delete from payments where order_id in (select id from orders where user_id = any($1))`,
    [userIds],
  );
  await client.query(`delete from orders where user_id = any($1)`, [userIds]);
  await client.query(`delete from notifications where user_id = any($1)`, [userIds]);
  await client.query(`delete from audit_logs where actor_user_id = any($1)`, [userIds]);
  await client.query(`delete from avs_booking_requests where avs_profile_id = $1`, [profileId]);
  await client.query(`delete from practitioner_availability_rule where practitioner_profile_id = $1`, [profileId]);
  await client.query(`delete from avs_profiles where id = $1`, [profileId]);
  await client.query(`delete from "user" where id = any($1)`, [userIds]);
}

function nextWeekdayIso(daysAhead = 5): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return d.toISOString().slice(0, 10);
}

test("Active hold blocks second family; expireBookingHolds cancels hold and frees slot", { skip: !url }, async () => {
  await withClient(async (client) => {
    process.env.TEST_DATABASE_URL = url;
    const { expireBookingHolds } = await import("../../src/server/practitioners/booking-holds");
    const { computeFreeSlots } = await import("../../src/server/practitioners/profile");
    const { createOrderCheckout } = await import("../../src/server/services/checkout");

    const { practitionerUserId, profileId, parentAId, parentBId } = await seedSpecialistAndParents(client);
    const targetDate = nextWeekdayIso(5);
    const slotText = "09:00 (45m)";
    const bookingAId = crypto.randomUUID();
    const bookingBId = crypto.randomUUID();

    try {
      // 1) Parent A reserves slot with active 20-min hold
      await client.query(
        `insert into avs_booking_requests
          (id, avs_profile_id, parent_user_id, parent_name, parent_email, parent_phone, child_name, need_description,
           requested_date, requested_time_slot, meeting_type, status, hold_expires_at,
           amount_millimes, platform_fee_millimes, avs_payout_millimes, payment_mode, platform_commission_percent,
           net_practitioner_payout_millimes, escrow_status, payment_status, payment_method, created_at, updated_at)
         values
          ($1, $2, $3, 'Parent A', 'a@example.test', '+21620000001', 'Child A', 'Need A',
           $4, $5, 'IN_PERSON', 'AWAITING_PAYMENT', now() + interval '20 minutes',
           57500, 7500, 50000, 'PLATFORM_ESCROW', 15, 50000, 'NOT_APPLICABLE', 'PENDING_PAYMENT', 'AWAITING_PROVIDER', now(), now())`,
        [bookingAId, profileId, parentAId, targetDate, slotText],
      );

      // Pending order tied to Parent A's hold
      const checkout = await createOrderCheckout({
        userId: parentAId,
        userName: "Parent A",
        userEmail: "a@example.test",
        itemType: "booking",
        itemId: bookingAId,
        provider: "clictopay",
        idempotencyKey: `hold-test-${bookingAId}`,
        locale: "fr",
      });
      assert.equal(checkout.order.status, "pending");

      // Second family cannot take the slot while active hold exists
      const freeWhileHeld = await computeFreeSlots(profileId, targetDate, targetDate, "IN_PERSON");
      assert.equal(
        freeWhileHeld.some((s) => s.startTime === "09:00"),
        false,
        "Active AWAITING_PAYMENT hold must block 09:00",
      );

      await assert.rejects(
        () =>
          client.query(
            `insert into avs_booking_requests
              (id, avs_profile_id, parent_user_id, parent_name, parent_email, parent_phone, child_name, need_description,
               requested_date, requested_time_slot, meeting_type, status, hold_expires_at,
               amount_millimes, platform_fee_millimes, avs_payout_millimes, payment_mode, platform_commission_percent,
               net_practitioner_payout_millimes, escrow_status, payment_status, payment_method, created_at, updated_at)
             values
              ($1, $2, $3, 'Parent B', 'b@example.test', '+21620000002', 'Child B', 'Need B',
               $4, $5, 'IN_PERSON', 'AWAITING_PAYMENT', now() + interval '20 minutes',
               57500, 7500, 50000, 'PLATFORM_ESCROW', 15, 50000, 'NOT_APPLICABLE', 'PENDING_PAYMENT', 'AWAITING_PROVIDER', now(), now())`,
            [bookingBId, profileId, parentBId, targetDate, slotText],
          ),
        /23505|avs_booking_slot_unique/,
      );

      // 2) Fast-forward hold expiry past due and run expireBookingHolds()
      await client.query(
        `update avs_booking_requests set hold_expires_at = now() - interval '2 minutes' where id = $1`,
        [bookingAId],
      );
      const expiredSummary = await expireBookingHolds({ avsProfileId: profileId });
      assert.equal(expiredSummary.expiredBookingsCount, 1);
      assert.equal(expiredSummary.cancelledOrdersCount, 1);

      const bookingARow = await client.query(
        `select status, cancellation_reason, cancelled_at from avs_booking_requests where id = $1`,
        [bookingAId],
      );
      assert.equal(bookingARow.rows[0]?.status, "CANCELLED");
      assert.equal(bookingARow.rows[0]?.cancellation_reason, "PAYMENT_TIMEOUT");
      assert.ok(bookingARow.rows[0]?.cancelled_at);

      const orderARow = await client.query(`select status from orders where id = $1`, [checkout.order.id]);
      assert.equal(orderARow.rows[0]?.status, "cancelled");

      // Slot is free again and Parent B can reserve it cleanly
      const freeAfterExpiry = await computeFreeSlots(profileId, targetDate, targetDate, "IN_PERSON");
      assert.equal(
        freeAfterExpiry.some((s) => s.startTime === "09:00"),
        true,
        "Expired hold must release 09:00",
      );

      await client.query(
        `insert into avs_booking_requests
          (id, avs_profile_id, parent_user_id, parent_name, parent_email, parent_phone, child_name, need_description,
           requested_date, requested_time_slot, meeting_type, status, hold_expires_at,
           amount_millimes, platform_fee_millimes, avs_payout_millimes, payment_mode, platform_commission_percent,
           net_practitioner_payout_millimes, escrow_status, payment_status, payment_method, created_at, updated_at)
         values
          ($1, $2, $3, 'Parent B', 'b@example.test', '+21620000002', 'Child B', 'Need B',
           $4, $5, 'IN_PERSON', 'AWAITING_PAYMENT', now() + interval '20 minutes',
           57500, 7500, 50000, 'PLATFORM_ESCROW', 15, 50000, 'NOT_APPLICABLE', 'PENDING_PAYMENT', 'AWAITING_PROVIDER', now(), now())`,
        [bookingBId, profileId, parentBId, targetDate, slotText],
      );
    } finally {
      await cleanupFixture(client, profileId, [practitionerUserId, parentAId, parentBId]);
    }
  });
});

test("Payment confirmed after hold expiry re-attaches when free, or queues refund row when slot taken", { skip: !url }, async () => {
  await withClient(async (client) => {
    process.env.TEST_DATABASE_URL = url;
    await ensureFakeServer();
    const { expireBookingHolds } = await import("../../src/server/practitioners/booking-holds");
    const { createOrderCheckout, verifyAndApplyByOrderId } = await import("../../src/server/services/checkout");

    const { practitionerUserId, profileId, parentAId, parentBId } = await seedSpecialistAndParents(client);
    const dateFree = nextWeekdayIso(6);
    const dateTaken = nextWeekdayIso(7);
    const bookingFreeId = crypto.randomUUID();
    const bookingTakenId = crypto.randomUUID();
    const bookingContenderId = crypto.randomUUID();

    try {
      // Scenario A: expired hold, slot STILL free -> re-attaches cleanly
      await client.query(
        `insert into avs_booking_requests
          (id, avs_profile_id, parent_user_id, parent_name, parent_email, parent_phone, child_name, need_description,
           requested_date, requested_time_slot, meeting_type, status, hold_expires_at,
           amount_millimes, platform_fee_millimes, avs_payout_millimes, payment_mode, platform_commission_percent,
           net_practitioner_payout_millimes, escrow_status, payment_status, payment_method, created_at, updated_at)
         values
          ($1, $2, $3, 'Parent A', 'a@example.test', '+21620000001', 'Child Free', 'Need Free',
           $4, '09:00 (45m)', 'IN_PERSON', 'AWAITING_PAYMENT', now() + interval '20 minutes',
           57500, 7500, 50000, 'PLATFORM_ESCROW', 15, 50000, 'NOT_APPLICABLE', 'PENDING_PAYMENT', 'AWAITING_PROVIDER', now(), now())`,
        [bookingFreeId, profileId, parentAId, dateFree],
      );
      const freeCheckout = await createOrderCheckout({
        userId: parentAId,
        userName: "Parent A",
        userEmail: "a@example.test",
        itemType: "booking",
        itemId: bookingFreeId,
        provider: "clictopay",
        idempotencyKey: `hold-free-${bookingFreeId}`,
        locale: "fr",
      });
      await client.query(
        `update avs_booking_requests set hold_expires_at = now() - interval '1 minute' where id = $1`,
        [bookingFreeId],
      );
      await expireBookingHolds({ avsProfileId: profileId });
      await submitFakeHostedDecision(freeCheckout.payment!.checkoutUrl!, "pay");

      await verifyAndApplyByOrderId(freeCheckout.order.id);
      const reattachedRow = await client.query(
        `select status, hold_expires_at, cancellation_reason, payment_status, escrow_status from avs_booking_requests where id = $1`,
        [bookingFreeId],
      );
      assert.equal(reattachedRow.rows[0]?.status, "AWAITING_PRACTITIONER_CONFIRMATION");
      assert.equal(reattachedRow.rows[0]?.hold_expires_at, null);
      assert.equal(reattachedRow.rows[0]?.cancellation_reason, null);
      assert.equal(reattachedRow.rows[0]?.payment_status, "HELD_IN_ESCROW");
      assert.equal(reattachedRow.rows[0]?.escrow_status, "HELD_IN_ESCROW");

      // Scenario B: expired hold, slot ALREADY TAKEN by Parent B -> queues pending refund row in payment_refunds
      await client.query(
        `insert into avs_booking_requests
          (id, avs_profile_id, parent_user_id, parent_name, parent_email, parent_phone, child_name, need_description,
           requested_date, requested_time_slot, meeting_type, status, hold_expires_at,
           amount_millimes, platform_fee_millimes, avs_payout_millimes, payment_mode, platform_commission_percent,
           net_practitioner_payout_millimes, escrow_status, payment_status, payment_method, created_at, updated_at)
         values
          ($1, $2, $3, 'Parent A', 'a@example.test', '+21620000001', 'Child Late', 'Need Late',
           $4, '10:00 (45m)', 'IN_PERSON', 'AWAITING_PAYMENT', now() + interval '20 minutes',
           57500, 7500, 50000, 'PLATFORM_ESCROW', 15, 50000, 'NOT_APPLICABLE', 'PENDING_PAYMENT', 'AWAITING_PROVIDER', now(), now())`,
        [bookingTakenId, profileId, parentAId, dateTaken],
      );
      const takenCheckout = await createOrderCheckout({
        userId: parentAId,
        userName: "Parent A",
        userEmail: "a@example.test",
        itemType: "booking",
        itemId: bookingTakenId,
        provider: "clictopay",
        idempotencyKey: `hold-taken-${bookingTakenId}`,
        locale: "fr",
      });
      await client.query(
        `update avs_booking_requests set hold_expires_at = now() - interval '1 minute' where id = $1`,
        [bookingTakenId],
      );
      await expireBookingHolds({ avsProfileId: profileId });

      // Parent B takes the freed slot while Parent A was still paying at the gateway
      await client.query(
        `insert into avs_booking_requests
          (id, avs_profile_id, parent_user_id, parent_name, parent_email, parent_phone, child_name, need_description,
           requested_date, requested_time_slot, meeting_type, status,
           amount_millimes, platform_fee_millimes, avs_payout_millimes, payment_mode, platform_commission_percent,
           net_practitioner_payout_millimes, escrow_status, payment_status, payment_method, created_at, updated_at)
         values
          ($1, $2, $3, 'Parent B', 'b@example.test', '+21620000002', 'Child Contender', 'Need Contender',
           $4, '10:00 (45m)', 'IN_PERSON', 'CONFIRMED',
           57500, 7500, 50000, 'PLATFORM_ESCROW', 15, 50000, 'HELD_IN_ESCROW', 'HELD_IN_ESCROW', 'CLICTOPAY', now(), now())`,
        [bookingContenderId, profileId, parentBId, dateTaken],
      );

      await submitFakeHostedDecision(takenCheckout.payment!.checkoutUrl!, "pay");
      await verifyAndApplyByOrderId(takenCheckout.order.id);

      const bookingLateRow = await client.query(
        `select status, payment_status, escrow_status from avs_booking_requests where id = $1`,
        [bookingTakenId],
      );
      assert.equal(bookingLateRow.rows[0]?.status, "CANCELLED");
      assert.equal(bookingLateRow.rows[0]?.payment_status, "REFUND_PENDING");
      assert.equal(bookingLateRow.rows[0]?.escrow_status, "NOT_APPLICABLE");

      const refundRows = await client.query(
        `select status, reason, amount_millimes from payment_refunds where order_id = $1`,
        [takenCheckout.order.id],
      );
      assert.equal(refundRows.rowCount, 1);
      assert.equal(refundRows.rows[0]?.status, "pending");
      assert.equal(refundRows.rows[0]?.reason, "BOOKING_HOLD_EXPIRED_SLOT_TAKEN");
      assert.equal(refundRows.rows[0]?.amount_millimes, 57500);
    } finally {
      await cleanupFixture(client, profileId, [practitionerUserId, parentAId, parentBId]);
    }
  });
});

test("Concurrent late payment confirmation and same-day booking insert serialize cleanly without deadlock", { skip: !url }, async () => {
  await withClient(async (client) => {
    process.env.TEST_DATABASE_URL = url;
    await ensureFakeServer();
    const { db } = await import("../../src/server/db");
    const { avsBookingRequests } = await import("../../src/server/db/schema");
    const { expireBookingHoldsTx } = await import("../../src/server/practitioners/booking-holds");
    const { BLOCKING_BOOKING_STATUSES } = await import("../../src/server/practitioners/availability-math");
    const { createOrderCheckout, verifyAndApplyByOrderId } = await import("../../src/server/services/checkout");
    const { and, eq, inArray, sql } = await import("drizzle-orm");

    const { practitionerUserId, profileId, parentAId, parentBId } = await seedSpecialistAndParents(client);

    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const targetDate = nextWeekdayIso(10);
        const slotPrefix = `${String(9 + attempt).padStart(2, "0")}:00`;
        const slotLabel = `${slotPrefix} (45m)`;
        const bookingAId = crypto.randomUUID();
        const bookingBId = crypto.randomUUID();

        await client.query(
          `insert into avs_booking_requests
            (id, avs_profile_id, parent_user_id, parent_name, parent_email, parent_phone, child_name, need_description,
             requested_date, requested_time_slot, meeting_type, status, hold_expires_at,
             amount_millimes, platform_fee_millimes, avs_payout_millimes, payment_mode, platform_commission_percent,
             net_practitioner_payout_millimes, escrow_status, payment_status, payment_method, created_at, updated_at)
           values
            ($1, $2, $3, 'Parent A', 'a@example.test', '+21620000001', 'Child Race A', 'Need Race A',
             $4, $5, 'IN_PERSON', 'AWAITING_PAYMENT', now() + interval '20 minutes',
             57500, 7500, 50000, 'PLATFORM_ESCROW', 15, 50000, 'NOT_APPLICABLE', 'PENDING_PAYMENT', 'AWAITING_PROVIDER', now(), now())`,
          [bookingAId, profileId, parentAId, targetDate, slotLabel],
        );

        const checkoutA = await createOrderCheckout({
          userId: parentAId,
          userName: "Parent A",
          userEmail: "a@example.test",
          itemType: "booking",
          itemId: bookingAId,
          provider: "clictopay",
          idempotencyKey: `race-a-${bookingAId}`,
          locale: "fr",
        });

        // Hold expires while Parent A finishes paying at ClicToPay.
        await client.query(
          `update avs_booking_requests set hold_expires_at = now() - interval '1 minute' where id = $1`,
          [bookingAId],
        );
        await submitFakeHostedDecision(checkoutA.payment!.checkoutUrl!, "pay");

        // Race late payment confirmation against concurrent booking attempt on the exact same practitioner and date.
        const [verifyOutcome, bookingOutcome] = await Promise.all([
          verifyAndApplyByOrderId(checkoutA.order.id),
          db.transaction(async (tx) => {
            const now = new Date();
            await tx.execute(
              sql`select pg_advisory_xact_lock(hashtextextended(${`booking:${profileId}:${targetDate}`}, 0))`,
            );
            await expireBookingHoldsTx(tx, { now, avsProfileId: profileId, requestedDate: targetDate });
            const [existing] = await tx
              .select({ id: avsBookingRequests.id })
              .from(avsBookingRequests)
              .where(
                and(
                  eq(avsBookingRequests.avsProfileId, profileId),
                  eq(avsBookingRequests.requestedDate, targetDate),
                  sql`left(${avsBookingRequests.requestedTimeSlot}, 5) = ${slotPrefix}`,
                  inArray(avsBookingRequests.status, [...BLOCKING_BOOKING_STATUSES]),
                ),
              )
              .limit(1);
            if (existing) return "conflict" as const;

            await tx.insert(avsBookingRequests).values({
              id: bookingBId,
              avsProfileId: profileId,
              parentUserId: parentBId,
              parentName: "Parent B",
              parentEmail: "b@example.test",
              parentPhone: "+21620000002",
              childName: "Child Race B",
              needDescription: "Need Race B",
              requestedDate: targetDate,
              requestedTimeSlot: slotLabel,
              meetingType: "IN_PERSON",
              status: "AWAITING_PAYMENT",
              holdExpiresAt: new Date(now.getTime() + 20 * 60_000),
              amountMillimes: 57500,
              platformFeeMillimes: 7500,
              avsPayoutMillimes: 50000,
              paymentMode: "PLATFORM_ESCROW",
              platformCommissionPercent: 15,
              netPractitionerPayoutMillimes: 50000,
              escrowStatus: "NOT_APPLICABLE",
              paymentStatus: "PENDING_PAYMENT",
              paymentMethod: "AWAITING_PROVIDER",
            });
            return "booked" as const;
          }),
        ]);

        assert.equal(verifyOutcome.result.status, "paid");
        assert.ok(bookingOutcome === "booked" || bookingOutcome === "conflict");

        if (bookingOutcome === "booked") {
          // Parent B claimed the freed slot first -> Parent A stays CANCELLED and gets a pending refund row.
          const refund = await client.query(
            `select status, reason from payment_refunds where order_id = $1`,
            [checkoutA.order.id],
          );
          assert.equal(refund.rowCount, 1);
          assert.equal(refund.rows[0]?.status, "pending");
          assert.equal(refund.rows[0]?.reason, "BOOKING_HOLD_EXPIRED_SLOT_TAKEN");
        } else {
          // Parent A re-attached first -> HELD_IN_ESCROW, Parent B saw conflict cleanly.
          const rowA = await client.query(
            `select status, payment_status from avs_booking_requests where id = $1`,
            [bookingAId],
          );
          assert.equal(rowA.rows[0]?.status, "AWAITING_PRACTITIONER_CONFIRMATION");
          assert.equal(rowA.rows[0]?.payment_status, "HELD_IN_ESCROW");
        }
      }
    } finally {
      await cleanupFixture(client, profileId, [practitionerUserId, parentAId, parentBId]);
    }
  });
});

