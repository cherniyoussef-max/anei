/**
 * Integration tests exercising the ClicToPay checkout, return verification,
 * tamper/replay protection, booking escrow settlement, and full/partial refunds
 * against a real PostgreSQL database and the local fake ClicToPay server.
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
    process.env.CLICTOPAY_RETURN_BASE_URL = "http://localhost:3213";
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

async function seedUser(client: Client, label: string) {
  const userId = crypto.randomUUID();
  await client.query(
    `insert into "user" (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, $2, $3, true, 'USER', now(), now())`,
    [userId, label, `clictopay-${label}-${userId}@example.test`],
  );
  return userId;
}

async function seedAdmin(client: Client) {
  const adminId = crypto.randomUUID();
  await client.query(
    `insert into "user" (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'Admin Test', $2, true, 'ADMIN', now(), now())`,
    [adminId, `clictopay-admin-${adminId}@example.test`],
  );
  return adminId;
}

async function seedCourse(client: Client, priceMillimes: number) {
  const courseId = crypto.randomUUID();
  await client.query(
    `insert into courses
      (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
       category, level, mode, trainer_name, duration_minutes, price_millimes, published, featured,
       objectives, created_at, updated_at)
     values ($1,$2,'Formation ClicToPay','تكوين','Sum','ملخص','Desc','وصف','test','beginner','online',
             'ANEI',60,$3,true,false,$4::jsonb,now(),now())`,
    [courseId, `clictopay-course-${courseId}`, priceMillimes, JSON.stringify({ fr: [], ar: [] })],
  );
  return courseId;
}

async function seedBooking(client: Client, parentUserId: string, amountMillimes: number) {
  const practitionerId = crypto.randomUUID();
  const profileId = crypto.randomUUID();
  const bookingId = crypto.randomUUID();

  await client.query(
    `insert into "user" (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'Praticien Test', $2, true, 'USER', now(), now())`,
    [practitionerId, `clictopay-prac-${practitionerId}@example.test`],
  );
  await client.query(
    `insert into avs_profiles
      (id, slug, user_id, display_name, city_fr, city_ar, specialty_fr, specialty_ar, availability_fr, availability_ar, created_at, updated_at)
     values ($1,$2,$3,'Dr Test','Tunis','تونس','Orthophonie','تقويم النطق','Disponible','متاح',now(),now())`,
    [profileId, `clictopay-avs-${profileId}`, practitionerId],
  );
  await client.query(
    `insert into avs_booking_requests
      (id, avs_profile_id, parent_user_id, parent_name, parent_email, parent_phone, child_name, need_description,
       requested_date, requested_time_slot, meeting_type, status, amount_millimes, platform_fee_millimes, avs_payout_millimes,
       payment_mode, escrow_status, payment_status, payment_method, created_at, updated_at)
     values ($1,$2,$3,'Parent','p@example.test','+21611111111','Enfant','Besoin test',
       '2027-01-15','10:00 (45m)','ONLINE','AWAITING_PRACTITIONER_CONFIRMATION',$4,4500,$5,
       'PLATFORM_ESCROW','NOT_APPLICABLE','PENDING_PAYMENT','CLICTOPAY',now(),now())`,
    [bookingId, profileId, parentUserId, amountMillimes, amountMillimes - 4500],
  );

  return { practitionerId, profileId, bookingId };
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

async function cleanup(
  client: Client,
  userIds: string[],
  courseIds: string[] = [],
  profileIds: string[] = [],
) {
  await client.query("delete from audit_logs where actor_user_id = any($1)", [userIds]);
  await client.query("delete from notifications where user_id = any($1)", [userIds]);
  await client.query("delete from enrollments where user_id = any($1)", [userIds]);
  await client.query("delete from purchases where user_id = any($1)", [userIds]);
  await client.query("delete from avs_booking_requests where parent_user_id = any($1)", [userIds]);
  if (profileIds.length) await client.query("delete from avs_profiles where id = any($1)", [profileIds]);
  await client.query("delete from payments where order_id in (select id from orders where user_id = any($1))", [userIds]);
  await client.query("delete from orders where user_id = any($1)", [userIds]);
  await client.query('delete from "user" where id = any($1)', [userIds]);
  if (courseIds.length) await client.query("delete from courses where id = any($1)", [courseIds]);
}

test.after(async () => {
  if (fakeServer) {
    await fakeServer.close();
    fakeServer = null;
  }
});

test("fake ClicToPay lifecycle: create -> pay -> return verify -> PAID + PAN stripped + idempotent replay", { skip: !url }, async () => {
  await withClient(async (client) => {
    const { createOrderCheckout, verifyAndApplyByOrderId } = await import("../../src/server/services/checkout");
    const userId = await seedUser(client, "PayFlow");
    const courseId = await seedCourse(client, 30000);

    try {
      const created = await createOrderCheckout({
        userId,
        userName: "Parent Pay",
        userEmail: "pay@example.test",
        locale: "fr",
        itemType: "course",
        itemId: courseId,
        provider: "clictopay",
        idempotencyKey: crypto.randomUUID(),
      });
      assert.equal(created.order.status, "pending");
      assert.ok(created.payment?.externalPaymentId);
      assert.ok(created.payment?.checkoutUrl);

      const decision = await submitFakeHostedDecision(created.payment!.checkoutUrl!, "pay");
      assert.equal(decision.status, 303);
      assert.match(decision.location, /\/api\/payments\/clictopay\/return/);

      const verified = await verifyAndApplyByOrderId(created.order.id);
      assert.equal(verified.result.status, "paid");

      const orderRow = await client.query("select status from orders where id = $1", [created.order.id]);
      assert.equal(orderRow.rows[0].status, "paid");

      const paymentRow = await client.query("select status, raw from payments where id = $1", [created.payment!.id]);
      assert.equal(paymentRow.rows[0].status, "paid");
      const rawText = JSON.stringify(paymentRow.rows[0].raw);
      assert.equal(rawText.includes("411111"), false, "PAN must never be persisted in payments.raw");
      assert.equal(rawText.includes("cardAuthInfo"), false);

      // Replay verification: must stay paid and keep exactly 1 enrollment.
      await verifyAndApplyByOrderId(created.order.id);
      const enrollments = await client.query(
        "select count(*) from enrollments where user_id = $1 and course_id = $2",
        [userId, courseId],
      );
      assert.equal(Number(enrollments.rows[0].count), 1);
    } finally {
      await cleanup(client, [userId], [courseId]);
    }
  });
});

test("fake ClicToPay decline marks order failed and grants nothing; tampered return on unpaid order stays pending/failed", { skip: !url }, async () => {
  await withClient(async (client) => {
    const { createOrderCheckout, verifyAndApplyByOrderId } = await import("../../src/server/services/checkout");
    const userId = await seedUser(client, "DeclineFlow");
    const courseId = await seedCourse(client, 25000);

    try {
      const declinedCheckout = await createOrderCheckout({
        userId,
        userName: "Parent Decline",
        userEmail: "decline@example.test",
        locale: "ar",
        itemType: "course",
        itemId: courseId,
        provider: "clictopay",
        idempotencyKey: crypto.randomUUID(),
      });
      await submitFakeHostedDecision(declinedCheckout.payment!.checkoutUrl!, "decline");
      const verified = await verifyAndApplyByOrderId(declinedCheckout.order.id);
      assert.equal(verified.result.status, "failed");

      const orderRow = await client.query("select status from orders where id = $1", [declinedCheckout.order.id]);
      assert.equal(orderRow.rows[0].status, "failed");

      const enrollments = await client.query(
        "select count(*) from enrollments where user_id = $1 and course_id = $2",
        [userId, courseId],
      );
      assert.equal(Number(enrollments.rows[0].count), 0);

      // Unpaid second order cannot be flipped to paid even if re-verified.
      const unpaidCheckout = await createOrderCheckout({
        userId,
        userName: "Parent Unpaid",
        userEmail: "unpaid@example.test",
        locale: "fr",
        itemType: "course",
        itemId: courseId,
        provider: "clictopay",
        idempotencyKey: crypto.randomUUID(),
      });
      const unpaidVerify = await verifyAndApplyByOrderId(unpaidCheckout.order.id);
      assert.equal(unpaidVerify.result.status, "pending");
      const unpaidRow = await client.query("select status from orders where id = $1", [unpaidCheckout.order.id]);
      assert.equal(unpaidRow.rows[0].status, "pending");
    } finally {
      await cleanup(client, [userId], [courseId]);
    }
  });
});

test("booking escrow checkout reuses open ClicToPay order, settles HELD_IN_ESCROW, and supports partial + full refund", { skip: !url }, async () => {
  await withClient(async (client) => {
    const { createOrderCheckout, verifyAndApplyByOrderId, refundPayment } = await import(
      "../../src/server/services/checkout"
    );
    const parentId = await seedUser(client, "BookingParent");
    const adminId = await seedAdmin(client);
    const { practitionerId, profileId, bookingId } = await seedBooking(client, parentId, 45000);

    try {
      const first = await createOrderCheckout({
        userId: parentId,
        userName: "Parent Booking",
        userEmail: "booking@example.test",
        locale: "fr",
        itemType: "booking",
        itemId: bookingId,
        provider: "clictopay",
        idempotencyKey: crypto.randomUUID(),
      });
      const second = await createOrderCheckout({
        userId: parentId,
        userName: "Parent Booking",
        userEmail: "booking@example.test",
        locale: "fr",
        itemType: "booking",
        itemId: bookingId,
        provider: "clictopay",
        idempotencyKey: crypto.randomUUID(),
      });
      assert.equal(second.order.id, first.order.id, "open booking checkout must reuse the same ClicToPay order");
      assert.equal(second.payment?.externalPaymentId, first.payment?.externalPaymentId);

      await submitFakeHostedDecision(first.payment!.checkoutUrl!, "pay");
      await verifyAndApplyByOrderId(first.order.id);

      const bookingPaid = await client.query(
        "select payment_status, escrow_status, payment_reference, paid_at from avs_booking_requests where id = $1",
        [bookingId],
      );
      assert.equal(bookingPaid.rows[0].payment_status, "HELD_IN_ESCROW");
      assert.equal(bookingPaid.rows[0].escrow_status, "HELD_IN_ESCROW");
      assert.equal(bookingPaid.rows[0].payment_reference, first.payment!.externalPaymentId);
      assert.ok(bookingPaid.rows[0].paid_at);

      // Partial refund (15.000 TND)
      const partial = await refundPayment({
        paymentId: first.payment!.id,
        actorUserId: adminId,
        amountMillimes: 15000,
        reason: "Partial adjustment test",
      });
      assert.equal(partial.status, "partially_refunded");
      assert.equal(partial.totalRefundedMillimes, 15000);

      // Over-refund (> remaining 30.000 TND) must be rejected
      await assert.rejects(
        () =>
          refundPayment({
            paymentId: first.payment!.id,
            actorUserId: adminId,
            amountMillimes: 35000,
            reason: "Excessive refund",
          }),
        /INVALID_REFUND_AMOUNT/,
      );

      // Final remaining refund (30.000 TND)
      const full = await refundPayment({
        paymentId: first.payment!.id,
        actorUserId: adminId,
        reason: "Full cancellation refund",
      });
      assert.equal(full.status, "refunded");
      assert.equal(full.totalRefundedMillimes, 45000);

      const bookingRefunded = await client.query(
        "select payment_status, escrow_status, refunded_at from avs_booking_requests where id = $1",
        [bookingId],
      );
      assert.equal(bookingRefunded.rows[0].payment_status, "REFUNDED_TO_PARENT");
      assert.equal(bookingRefunded.rows[0].escrow_status, "REFUNDED");
      assert.ok(bookingRefunded.rows[0].refunded_at);

      const refundsCount = await client.query(
        "select count(*) from payment_refunds where payment_id = $1",
        [first.payment!.id],
      );
      assert.equal(Number(refundsCount.rows[0].count), 2);
    } finally {
      await cleanup(client, [parentId, adminId, practitionerId], [], [profileId]);
    }
  });
});

test("concurrent refundPayment calls serialize via FOR UPDATE pending reservation so gateway.refund is called once", { skip: !url }, async () => {
  await withClient(async (client) => {
    const { createOrderCheckout, verifyAndApplyByOrderId, refundPayment } = await import(
      "../../src/server/services/checkout"
    );
    const parentId = await seedUser(client, "ConcurrentRefundParent");
    const adminId = await seedAdmin(client);
    const { practitionerId, profileId, bookingId } = await seedBooking(client, parentId, 45000);

    const originalFetch = globalThis.fetch;
    try {
      const created = await createOrderCheckout({
        userId: parentId,
        userName: "Concurrent Parent",
        userEmail: "concurrent@example.test",
        locale: "fr",
        itemType: "booking",
        itemId: bookingId,
        provider: "clictopay",
        idempotencyKey: crypto.randomUUID(),
      });
      await submitFakeHostedDecision(created.payment!.checkoutUrl!, "pay");
      await verifyAndApplyByOrderId(created.order.id);

      let refundGatewayCalls = 0;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const target = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (target.endsWith("/refund.do")) {
          refundGatewayCalls += 1;
          await new Promise((resolve) => setTimeout(resolve, 40));
          return new Response(JSON.stringify({ errorCode: "0" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const [r1, r2] = await Promise.allSettled([
        refundPayment({
          paymentId: created.payment!.id,
          actorUserId: adminId,
          reason: "Concurrent admin A",
        }),
        refundPayment({
          paymentId: created.payment!.id,
          actorUserId: adminId,
          reason: "Concurrent admin B",
        }),
      ]);

      assert.equal(refundGatewayCalls, 1, "gateway.refund must only be called once under concurrent requests");
      const fulfilled = [r1, r2].filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof refundPayment>>> => r.status === "fulfilled");
      const rejected = [r1, r2].filter((r): r is PromiseRejectedResult => r.status === "rejected");
      assert.equal(fulfilled.length, 1);
      assert.equal(rejected.length, 1);
      assert.match(String(rejected[0].reason), /INVALID_REFUND_AMOUNT/);

      const paymentRow = await client.query(
        "select amount_millimes, refunded_millimes, status from payments where id = $1",
        [created.payment!.id],
      );
      assert.equal(paymentRow.rows[0].refunded_millimes, 45000);
      assert.equal(paymentRow.rows[0].status, "refunded");

      const refundRows = await client.query(
        "select status, amount_millimes from payment_refunds where payment_id = $1",
        [created.payment!.id],
      );
      assert.equal(refundRows.rows.length, 1);
      assert.equal(refundRows.rows[0].status, "succeeded");
    } finally {
      globalThis.fetch = originalFetch;
      await cleanup(client, [parentId, adminId, practitionerId], [], [profileId]);
    }
  });
});

test("provider timeout leaves payment_refunds row pending (à vérifier / قيد التحقق) and blocks conflicting refunds", { skip: !url }, async () => {
  await withClient(async (client) => {
    const { createOrderCheckout, verifyAndApplyByOrderId, refundPayment } = await import(
      "../../src/server/services/checkout"
    );
    const parentId = await seedUser(client, "TimeoutRefundParent");
    const adminId = await seedAdmin(client);
    const { practitionerId, profileId, bookingId } = await seedBooking(client, parentId, 40000);

    const originalFetch = globalThis.fetch;
    try {
      const created = await createOrderCheckout({
        userId: parentId,
        userName: "Timeout Parent",
        userEmail: "timeout@example.test",
        locale: "fr",
        itemType: "booking",
        itemId: bookingId,
        provider: "clictopay",
        idempotencyKey: crypto.randomUUID(),
      });
      await submitFakeHostedDecision(created.payment!.checkoutUrl!, "pay");
      await verifyAndApplyByOrderId(created.order.id);

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const target = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (target.endsWith("/refund.do")) {
          const timeoutErr = new DOMException("The operation timed out.", "TimeoutError");
          throw timeoutErr;
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const timedOutResult = await refundPayment({
        paymentId: created.payment!.id,
        actorUserId: adminId,
        amountMillimes: 40000,
        reason: "Timeout test refund",
      });
      assert.equal(timedOutResult.status, "pending");
      assert.equal(timedOutResult.pendingVerification, true);

      const refundRows = await client.query(
        "select status, amount_millimes from payment_refunds where payment_id = $1",
        [created.payment!.id],
      );
      assert.equal(refundRows.rows.length, 1);
      assert.equal(refundRows.rows[0].status, "pending");
      assert.equal(refundRows.rows[0].amount_millimes, 40000);

      const paymentRow = await client.query(
        "select refunded_millimes, status from payments where id = $1",
        [created.payment!.id],
      );
      assert.equal(paymentRow.rows[0].refunded_millimes, 0);
      assert.equal(paymentRow.rows[0].status, "paid");

      // A second refund attempt while the full amount is pending must be rejected.
      await assert.rejects(
        () =>
          refundPayment({
            paymentId: created.payment!.id,
            actorUserId: adminId,
            amountMillimes: 1000,
            reason: "Duplicate during pending timeout",
          }),
        /INVALID_REFUND_AMOUNT/,
      );
    } finally {
      globalThis.fetch = originalFetch;
      await cleanup(client, [parentId, adminId, practitionerId], [], [profileId]);
    }
  });
});
