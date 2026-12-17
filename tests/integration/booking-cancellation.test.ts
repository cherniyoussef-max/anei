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
    process.env.CLICTOPAY_RETURN_BASE_URL = "http://localhost:3226";
    process.env.TEST_DATABASE_URL = url;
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

test.after(async () => {
  if (fakeServer) {
    await fakeServer.close();
    fakeServer = null;
  }
});

async function submitFakeHostedDecision(checkoutUrl: string, action: "pay" | "decline") {
  const urlObj = new URL(checkoutUrl);
  const orderId = urlObj.searchParams.get("orderId");
  assert.ok(orderId, "Fake ClicToPay URL must contain orderId");
  const decisionRes = await fetch(`${urlObj.origin}/payment/merchants/clictopay/pay`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ orderId, action }),
    redirect: "manual",
  });
  const location = decisionRes.headers.get("location");
  assert.ok(location, "Fake ClicToPay decision must redirect");
  return new URL(location);
}

function nextWeekdayIso(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return d.toISOString().slice(0, 10);
}

function pastOrCurrentTunisDate(): string {
  const d = new Date(Date.now() - 2 * 86_400_000);
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Tunis" }).format(d);
}

async function seedFixture(client: Client) {
  const practitionerUserId = crypto.randomUUID();
  const adminUserId = crypto.randomUUID();
  const profileId = crypto.randomUUID();
  const parentId = crypto.randomUUID();

  await client.query(
    `insert into "user" (id, name, email, email_verified, role, locale, created_at, updated_at)
     values
       ($1, 'Dr Cancel Spec', $2, true, 'USER', 'fr', now(), now()),
       ($3, 'Parent Cancel', $4, true, 'USER', 'fr', now(), now()),
       ($5, 'Admin Cancel', $6, true, 'ADMIN', 'fr', now(), now())`,
    [
      practitionerUserId,
      `cancel-prac-${practitionerUserId}@example.test`,
      parentId,
      `cancel-parent-${parentId}@example.test`,
      adminUserId,
      `cancel-admin-${adminUserId}@example.test`,
    ],
  );

  await client.query(
    `insert into avs_profiles
      (id, slug, user_id, directory_type, category, display_name, city_fr, city_ar, specialty_fr, specialty_ar,
       availability_fr, availability_ar, accepted_modalities, availability_status_label, consultation_duration_minutes,
       in_person_price_millimes, online_visio_price_millimes, hourly_rate_millimes, certified, verification_status, created_at, updated_at)
     values
      ($1, $2, $3, 'SPECIALIST', 'ORTHOPHONISTE', 'Dr Cancel Spec', 'Tunis', 'تونس', 'Orthophonie', 'تقويم النطق',
       'Disponible', 'متاح', 'BOTH', 'AVAILABLE_THIS_WEEK', 45, 85000, 85000, 85000, true, 'CERTIFIED_ACTIVE', now(), now())`,
    [profileId, `cancel-spec-${profileId}`, practitionerUserId],
  );

  for (let weekday = 1; weekday <= 5; weekday += 1) {
    await client.query(
      `insert into practitioner_availability_rule
        (id, practitioner_profile_id, weekday, start_minute, end_minute, slot_minutes, modality, active, created_at, updated_at)
       values ($1, $2, $3, 540, 660, 45, 'IN_PERSON', true, now(), now())`,
      [crypto.randomUUID(), profileId, weekday],
    );
  }

  return { practitionerUserId, adminUserId, profileId, parentId };
}

async function cleanupFixture(client: Client, profileId: string, userIds: string[]) {
  await client.query(
    `delete from outbox_event where aggregate_type = 'booking' and aggregate_id in (select id from avs_booking_requests where avs_profile_id = $1)`,
    [profileId],
  );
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

async function createPaidBooking(
  client: Client,
  params: {
    profileId: string;
    parentId: string;
    requestedDate: string;
    slotText: string;
    confirmed?: boolean;
  },
) {
  const { createOrderCheckout, verifyAndApplyByOrderId } = await import("../../src/server/services/checkout");
  const bookingId = crypto.randomUUID();
  const amountMillimes = 100_000;
  const feeMillimes = 15_000;
  const payoutMillimes = 85_000;

  await client.query(
    `insert into avs_booking_requests
      (id, avs_profile_id, parent_user_id, parent_name, parent_email, parent_phone, child_name, need_description,
       requested_date, requested_time_slot, meeting_type, status, hold_expires_at,
       amount_millimes, platform_fee_millimes, avs_payout_millimes, payment_mode, platform_commission_percent,
       net_practitioner_payout_millimes, escrow_status, payment_status, payment_method, created_at, updated_at)
     values
      ($1, $2, $3, 'Parent Cancel', $4, '+21620000010', 'Child Cancel', 'Consultation besoin',
       $5, $6, 'IN_PERSON', 'AWAITING_PAYMENT', now() + interval '20 minutes',
       $7, $8, $9, 'PLATFORM_ESCROW', 15, $9, 'NOT_APPLICABLE', 'PENDING_PAYMENT', 'AWAITING_PROVIDER', now(), now())`,
    [
      bookingId,
      params.profileId,
      params.parentId,
      `cancel-parent-${params.parentId}@example.test`,
      params.requestedDate,
      params.slotText,
      amountMillimes,
      feeMillimes,
      payoutMillimes,
    ],
  );

  const checkout = await createOrderCheckout({
    userId: params.parentId,
    userName: "Parent Cancel",
    userEmail: `cancel-parent-${params.parentId}@example.test`,
    itemType: "booking",
    itemId: bookingId,
    provider: "clictopay",
    idempotencyKey: `cancel-it-${bookingId}`,
    locale: "fr",
  });

  await submitFakeHostedDecision(checkout.payment!.checkoutUrl!, "pay");
  const verified = await verifyAndApplyByOrderId(checkout.order.id);
  assert.equal(verified.result.status, "paid");

  if (params.confirmed) {
    await client.query(
      `update avs_booking_requests set status = 'CONFIRMED', updated_at = now() where id = $1`,
      [bookingId],
    );
  }

  return { bookingId, orderId: checkout.order.id };
}

test("Free cancel (>= 24h) refunds 100%, notifies practitioner, frees slot, and is idempotent on double cancel", { skip: !url }, async () => {
  await withClient(async (client) => {
    const { cancelBooking } = await import("../../src/server/practitioners/booking-cancellation");
    const { computeFreeSlots } = await import("../../src/server/practitioners/profile");
    const { practitionerUserId, adminUserId, profileId, parentId } = await seedFixture(client);

    try {
      const targetDate = nextWeekdayIso(5);
      const { bookingId, orderId } = await createPaidBooking(client, {
        profileId,
        parentId,
        requestedDate: targetDate,
        slotText: "09:00 (45m)",
        confirmed: true,
      });

      const slotsBefore = await computeFreeSlots(profileId, targetDate, targetDate, "IN_PERSON");
      assert.equal(slotsBefore.some((s) => s.startTime === "09:00"), false);

      // Verify booking_paid notification was emitted during grantPaidOrderTx
      const notifPaid = await client.query<{ type: string }>(
        `select type from notifications where user_id = $1 and type = 'booking_paid'`,
        [practitionerUserId],
      );
      assert.equal(notifPaid.rows.length, 1);

      const res = await cancelBooking({
        bookingId,
        actorId: parentId,
        actorRole: "FAMILY",
        reason: "Empêchement familial",
      });
      assert.equal(res.kind, "ok");
      if (res.kind !== "ok") return;
      assert.equal(res.cancellationReason, "FAMILY_FREE");
      assert.equal(res.refundAmountMillimes, 100_000);
      assert.equal(res.practitionerKeptMillimes, 0);
      assert.equal(res.platformKeptMillimes, 0);
      assert.equal(res.refundStatus, "succeeded");

      // Double cancel -> idempotent, zero extra refunds
      const res2 = await cancelBooking({ bookingId, actorId: parentId, actorRole: "FAMILY" });
      assert.equal(res2.kind, "already_cancelled");

      const refundRows = await client.query<{ status: string; amount_millimes: number }>(
        `select status, amount_millimes from payment_refunds where order_id = $1`,
        [orderId],
      );
      assert.equal(refundRows.rows.length, 1);
      assert.equal(refundRows.rows[0]?.status, "succeeded");
      assert.equal(refundRows.rows[0]?.amount_millimes, 100_000);

      const bookingRow = await client.query<{
        status: string;
        payment_status: string;
        escrow_status: string;
        refund_amount_millimes: number;
        practitioner_kept_millimes: number;
        platform_kept_millimes: number;
      }>(
        `select status, payment_status, escrow_status, refund_amount_millimes, practitioner_kept_millimes, platform_kept_millimes
         from avs_booking_requests where id = $1`,
        [bookingId],
      );
      assert.equal(bookingRow.rows[0]?.status, "CANCELLED");
      assert.equal(bookingRow.rows[0]?.payment_status, "REFUNDED_TO_PARENT");
      assert.equal(bookingRow.rows[0]?.escrow_status, "REFUNDED");
      assert.equal(bookingRow.rows[0]?.refund_amount_millimes, 100_000);
      assert.equal(bookingRow.rows[0]?.practitioner_kept_millimes, 0);
      assert.equal(bookingRow.rows[0]?.platform_kept_millimes, 0);

      const slotsAfter = await computeFreeSlots(profileId, targetDate, targetDate, "IN_PERSON");
      assert.equal(slotsAfter.some((s) => s.startTime === "09:00"), true);
    } finally {
      await cleanupFixture(client, profileId, [practitionerUserId, parentId, adminUserId]);
    }
  });
});

test("Late cancel (< 24h confirmed) keeps 50% split 85/15 and sets PARTIALLY_REFUNDED + HELD_IN_ESCROW", { skip: !url }, async () => {
  await withClient(async (client) => {
    const { cancelBooking } = await import("../../src/server/practitioners/booking-cancellation");
    const { practitionerUserId, adminUserId, profileId, parentId } = await seedFixture(client);

    try {
      const targetDate = nextWeekdayIso(1);
      const { bookingId, orderId } = await createPaidBooking(client, {
        profileId,
        parentId,
        requestedDate: targetDate,
        slotText: "09:00 (45m)",
        confirmed: true,
      });

      const slotUtc = new Date(Date.parse(`${targetDate}T09:00:00+01:00`) - 4 * 3600_000);
      const res = await cancelBooking({
        bookingId,
        actorId: parentId,
        actorRole: "FAMILY",
        now: slotUtc,
      });
      assert.equal(res.kind, "ok");
      if (res.kind !== "ok") return;
      assert.equal(res.cancellationReason, "FAMILY_LATE");
      assert.equal(res.refundAmountMillimes, 50_000);
      assert.equal(res.practitionerKeptMillimes, 42_500);
      assert.equal(res.platformKeptMillimes, 7_500);
      assert.equal(res.refundStatus, "succeeded");

      const bookingRow = await client.query<{
        payment_status: string;
        escrow_status: string;
        net_practitioner_payout_millimes: number;
      }>(
        `select payment_status, escrow_status, net_practitioner_payout_millimes from avs_booking_requests where id = $1`,
        [bookingId],
      );
      assert.equal(bookingRow.rows[0]?.payment_status, "PARTIALLY_REFUNDED");
      assert.equal(bookingRow.rows[0]?.escrow_status, "HELD_IN_ESCROW");
      assert.equal(bookingRow.rows[0]?.net_practitioner_payout_millimes, 42_500);

      const orderRow = await client.query<{ status: string }>(`select status from orders where id = $1`, [orderId]);
      assert.equal(orderRow.rows[0]?.status, "partially_refunded");
    } finally {
      await cleanupFixture(client, profileId, [practitionerUserId, parentId, adminUserId]);
    }
  });
});

test("Provider refund failure leaves pending refund retryable by admin", { skip: !url }, async () => {
  await withClient(async (client) => {
    const { cancelBooking } = await import("../../src/server/practitioners/booking-cancellation");
    const { retryPendingRefund } = await import("../../src/server/services/checkout");
    const { practitionerUserId, adminUserId, profileId, parentId } = await seedFixture(client);

    const realFetch = globalThis.fetch;
    try {
      const targetDate = nextWeekdayIso(6);
      const { bookingId, orderId } = await createPaidBooking(client, {
        profileId,
        parentId,
        requestedDate: targetDate,
        slotText: "10:00 (45m)",
        confirmed: true,
      });

      // Intercept /refund.do to simulate temporary gateway failure
      globalThis.fetch = async (input, init) => {
        if (String(input).endsWith("/refund.do")) {
          return new Response(JSON.stringify({ errorCode: "7", errorMessage: "Gateway unavailable" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return realFetch(input, init);
      };

      const cancelRes = await cancelBooking({ bookingId, actorId: parentId, actorRole: "FAMILY" });
      assert.equal(cancelRes.kind, "ok");
      if (cancelRes.kind !== "ok") return;
      assert.equal(cancelRes.refundStatus, "pending");

      const pendingRow = await client.query<{ id: string; status: string }>(
        `select id, status from payment_refunds where order_id = $1`,
        [orderId],
      );
      assert.equal(pendingRow.rows[0]?.status, "pending");

      // Restore fetch and admin retries the pending refund
      globalThis.fetch = realFetch;
      const retryRes = await retryPendingRefund({
        refundId: pendingRow.rows[0]!.id,
        actorUserId: adminUserId,
      });
      assert.equal(retryRes.status, "refunded");

      const finalRefund = await client.query<{ status: string }>(
        `select status from payment_refunds where id = $1`,
        [pendingRow.rows[0]!.id],
      );
      assert.equal(finalRefund.rows[0]?.status, "succeeded");

      const finalBooking = await client.query<{ payment_status: string; escrow_status: string }>(
        `select payment_status, escrow_status from avs_booking_requests where id = $1`,
        [bookingId],
      );
      assert.equal(finalBooking.rows[0]?.payment_status, "REFUNDED_TO_PARENT");
      assert.equal(finalBooking.rows[0]?.escrow_status, "REFUNDED");
    } finally {
      globalThis.fetch = realFetch;
      await cleanupFixture(client, profileId, [practitionerUserId, parentId, adminUserId]);
    }
  });
});

test("Concurrent cancelBooking and verifyAndApplyByOrderId never deadlock and queue exactly one refund", { skip: !url }, async () => {
  await withClient(async (client) => {
    const { cancelBooking } = await import("../../src/server/practitioners/booking-cancellation");
    const { createOrderCheckout, verifyAndApplyByOrderId } = await import("../../src/server/services/checkout");
    const { practitionerUserId, adminUserId, profileId, parentId } = await seedFixture(client);

    try {
      const targetDate = nextWeekdayIso(7);
      const bookingId = crypto.randomUUID();
      await client.query(
        `insert into avs_booking_requests
          (id, avs_profile_id, parent_user_id, parent_name, parent_email, parent_phone, child_name, need_description,
           requested_date, requested_time_slot, meeting_type, status, hold_expires_at,
           amount_millimes, platform_fee_millimes, avs_payout_millimes, payment_mode, platform_commission_percent,
           net_practitioner_payout_millimes, escrow_status, payment_status, payment_method, created_at, updated_at)
         values
          ($1, $2, $3, 'Parent Race', $4, '+21620000011', 'Child Race', 'Need',
           $5, '11:00 (45m)', 'IN_PERSON', 'AWAITING_PAYMENT', now() + interval '20 minutes',
           100000, 15000, 85000, 'PLATFORM_ESCROW', 15, 85000, 'NOT_APPLICABLE', 'PENDING_PAYMENT', 'AWAITING_PROVIDER', now(), now())`,
        [bookingId, profileId, parentId, `cancel-parent-${parentId}@example.test`, targetDate],
      );

      const checkout = await createOrderCheckout({
        userId: parentId,
        userName: "Parent Race",
        userEmail: `cancel-parent-${parentId}@example.test`,
        itemType: "booking",
        itemId: bookingId,
        provider: "clictopay",
        idempotencyKey: `cancel-race-${bookingId}`,
        locale: "fr",
      });
      await submitFakeHostedDecision(checkout.payment!.checkoutUrl!, "pay");

      await Promise.all([
        cancelBooking({ bookingId, actorId: parentId, actorRole: "FAMILY" }),
        verifyAndApplyByOrderId(checkout.order.id),
      ]);

      const bookingRow = await client.query<{ status: string; payment_status: string }>(
        `select status, payment_status from avs_booking_requests where id = $1`,
        [bookingId],
      );
      assert.equal(bookingRow.rows[0]?.status, "CANCELLED");

      const refunds = await client.query<{ id: string; status: string }>(
        `select id, status from payment_refunds where order_id = $1`,
        [checkout.order.id],
      );
      // Either verify won first so cancelBooking queued+refunded (1 refund), OR cancel won first so grantPaidOrderTx queued pending refund (1 refund)
      assert.equal(refunds.rows.length, 1);
    } finally {
      await cleanupFixture(client, profileId, [practitionerUserId, parentId, adminUserId]);
    }
  });
});

test("Practitioner 3-in-30-days flag counts only PRACTITIONER cancellations and excludes NO_SHOW and family cancels", { skip: !url }, async () => {
  await withClient(async (client) => {
    const {
      cancelBooking,
      markBookingNoShow,
      getPractitionerCancellationCounts30Days,
    } = await import("../../src/server/practitioners/booking-cancellation");
    const { practitionerUserId, adminUserId, profileId, parentId } = await seedFixture(client);

    try {
      // 3 practitioner cancellations
      for (let i = 0; i < 3; i += 1) {
        const d = nextWeekdayIso(10 + i * 2);
        const { bookingId } = await createPaidBooking(client, {
          profileId,
          parentId,
          requestedDate: d,
          slotText: "09:00 (45m)",
          confirmed: true,
        });
        const r = await cancelBooking({
          bookingId,
          actorId: practitionerUserId,
          actorRole: "PRACTITIONER",
          reason: `Indisponible #${i + 1}`,
        });
        assert.equal(r.kind, "ok");
      }

      // 1 family cancel (should NOT count towards practitioner flag)
      const famDate = nextWeekdayIso(18);
      const { bookingId: famBookingId } = await createPaidBooking(client, {
        profileId,
        parentId,
        requestedDate: famDate,
        slotText: "10:00 (45m)",
        confirmed: true,
      });
      await cancelBooking({ bookingId: famBookingId, actorId: parentId, actorRole: "FAMILY" });

      // 1 NO_SHOW in past (should NOT count towards practitioner flag)
      const pastDate = pastOrCurrentTunisDate();
      const { bookingId: noShowBookingId } = await createPaidBooking(client, {
        profileId,
        parentId,
        requestedDate: pastDate,
        slotText: "09:00 (45m)",
        confirmed: true,
      });
      const noShowRes = await markBookingNoShow({
        bookingId: noShowBookingId,
        actorId: practitionerUserId,
        actorRole: "PRACTITIONER",
      });
      assert.equal(noShowRes.kind, "ok");

      const counts = await getPractitionerCancellationCounts30Days([profileId]);
      assert.equal(counts[profileId], 3);
    } finally {
      await cleanupFixture(client, profileId, [practitionerUserId, parentId, adminUserId]);
    }
  });
});

test("reconcileBookingRefunds recovers when refundPayment fails before writing payment_refunds row and does nothing on second run", { skip: !url }, async () => {
  await withClient(async (client) => {
    const {
      cancelBooking,
      reconcileBookingRefunds,
    } = await import("../../src/server/practitioners/booking-cancellation");
    const { clictopayGateway } = await import("../../src/server/payments/clictopay");
    const { practitionerUserId, adminUserId, profileId, parentId } = await seedFixture(client);

    const origIsConfigured = clictopayGateway.isConfigured;
    try {
      const targetDate = nextWeekdayIso(12);
      const { bookingId, orderId } = await createPaidBooking(client, {
        profileId,
        parentId,
        requestedDate: targetDate,
        slotText: "09:00 (45m)",
        confirmed: true,
      });

      // Simulate provider misconfiguration/error BEFORE payment_refunds row is inserted
      clictopayGateway.isConfigured = () => false;

      const cancelRes = await cancelBooking({
        bookingId,
        actorId: parentId,
        actorRole: "FAMILY",
      });
      assert.equal(cancelRes.kind, "ok");
      if (cancelRes.kind !== "ok") return;
      assert.equal(cancelRes.refundStatus, "pending");

      const rowsAfterCancel = await client.query<{ id: string }>(
        `select id from payment_refunds where order_id = $1`,
        [orderId],
      );
      assert.equal(rowsAfterCancel.rows.length, 0, "No payment_refunds row should exist when gateway.isConfigured throws");

      // Restore provider and run reconcileBookingRefunds
      clictopayGateway.isConfigured = origIsConfigured;

      const firstReconcile = await reconcileBookingRefunds({ bookingId });
      assert.equal(firstReconcile.checkedCount, 1);
      assert.equal(firstReconcile.succeededCount, 1);
      assert.equal(firstReconcile.failedCount, 0);

      const refundRows = await client.query<{ status: string; amount_millimes: number }>(
        `select status, amount_millimes from payment_refunds where order_id = $1`,
        [orderId],
      );
      assert.equal(refundRows.rows.length, 1);
      assert.equal(refundRows.rows[0]?.status, "succeeded");
      assert.equal(refundRows.rows[0]?.amount_millimes, 100_000);

      const bookingRow = await client.query<{ payment_status: string; escrow_status: string }>(
        `select payment_status, escrow_status from avs_booking_requests where id = $1`,
        [bookingId],
      );
      assert.equal(bookingRow.rows[0]?.payment_status, "REFUNDED_TO_PARENT");
      assert.equal(bookingRow.rows[0]?.escrow_status, "REFUNDED");

      // Second reconcile does nothing
      const secondReconcile = await reconcileBookingRefunds({ bookingId });
      assert.equal(secondReconcile.checkedCount, 0);
      assert.equal(secondReconcile.succeededCount, 0);
    } finally {
      clictopayGateway.isConfigured = origIsConfigured;
      await cleanupFixture(client, profileId, [practitionerUserId, parentId, adminUserId]);
    }
  });
});

test("reconcileBookingRefunds automatically sends BOOKING_CANCELLED_BEFORE_PAYMENT_VERIFY queued refunds", { skip: !url }, async () => {
  await withClient(async (client) => {
    const {
      cancelBooking,
      reconcileBookingRefunds,
    } = await import("../../src/server/practitioners/booking-cancellation");
    const { createOrderCheckout, verifyAndApplyByOrderId } = await import("../../src/server/services/checkout");
    const { practitionerUserId, adminUserId, profileId, parentId } = await seedFixture(client);

    try {
      const targetDate = nextWeekdayIso(14);
      const bookingId = crypto.randomUUID();
      await client.query(
        `insert into avs_booking_requests
          (id, avs_profile_id, parent_user_id, parent_name, parent_email, parent_phone, child_name, need_description,
           requested_date, requested_time_slot, meeting_type, status, hold_expires_at,
           amount_millimes, platform_fee_millimes, avs_payout_millimes, payment_mode, platform_commission_percent,
           net_practitioner_payout_millimes, escrow_status, payment_status, payment_method, created_at, updated_at)
         values
          ($1, $2, $3, 'Parent PreVerify', $4, '+21620000019', 'Child PreVerify', 'Need',
           $5, '10:00 (45m)', 'IN_PERSON', 'AWAITING_PAYMENT', now() + interval '20 minutes',
           100000, 15000, 85000, 'PLATFORM_ESCROW', 15, 85000, 'NOT_APPLICABLE', 'PENDING_PAYMENT', 'AWAITING_PROVIDER', now(), now())`,
        [bookingId, profileId, parentId, `cancel-parent-${parentId}@example.test`, targetDate],
      );

      const checkout = await createOrderCheckout({
        userId: parentId,
        userName: "Parent PreVerify",
        userEmail: `cancel-parent-${parentId}@example.test`,
        itemType: "booking",
        itemId: bookingId,
        provider: "clictopay",
        idempotencyKey: `cancel-preverify-${bookingId}`,
        locale: "fr",
      });

      // Pay on hosted ClicToPay, cancel booking BEFORE verifyAndApplyByOrderId runs, then verify arrives
      await submitFakeHostedDecision(checkout.payment!.checkoutUrl!, "pay");
      const cancelRes = await cancelBooking({ bookingId, actorId: parentId, actorRole: "FAMILY" });
      assert.equal(cancelRes.kind, "ok");

      // Prevent verifyAndApplyByOrderId from cancelling the order early by ensuring order stays pending until verify runs
      // Cancel on AWAITING_PAYMENT cancelled order? Check: if order was cancelled, ClicToPay verification still finds paid if order wasn't cancelled;
      // simulate ClicToPay callback verifying a paid order right after booking cancel (race / concurrent order fetch)
      await client.query(`update orders set status = 'pending' where id = $1`, [checkout.order.id]);
      await client.query(`update payments set status = 'pending' where order_id = $1`, [checkout.order.id]);

      await verifyAndApplyByOrderId(checkout.order.id);

      const queuedRows = await client.query<{ status: string; reason: string; idempotency_key: string | null }>(
        `select status, reason, idempotency_key from payment_refunds where order_id = $1`,
        [checkout.order.id],
      );
      assert.equal(queuedRows.rows.length, 1);
      assert.equal(queuedRows.rows[0]?.status, "pending");
      assert.equal(queuedRows.rows[0]?.reason, "BOOKING_CANCELLED_BEFORE_PAYMENT_VERIFY");
      assert.equal(queuedRows.rows[0]?.idempotency_key, `booking-cancel:${bookingId}`);

      const reconcileRes = await reconcileBookingRefunds();
      assert.equal(reconcileRes.succeededCount, 1);
      assert.equal(reconcileRes.results.some((r) => r.bookingId === bookingId && r.status === "succeeded"), true);

      const finalRefundRows = await client.query<{ status: string; amount_millimes: number }>(
        `select status, amount_millimes from payment_refunds where order_id = $1`,
        [checkout.order.id],
      );
      assert.equal(finalRefundRows.rows.length, 1);
      assert.equal(finalRefundRows.rows[0]?.status, "succeeded");
      assert.equal(finalRefundRows.rows[0]?.amount_millimes, 100_000);

      const secondRes = await reconcileBookingRefunds({ bookingId });
      assert.equal(secondRes.checkedCount, 0);
    } finally {
      await cleanupFixture(client, profileId, [practitionerUserId, parentId, adminUserId]);
    }
  });
});
