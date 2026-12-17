process.env.ENABLE_CLICTOPAY = "true";
process.env.CLICTOPAY_USERNAME = "merchant_test_user";
process.env.CLICTOPAY_PASSWORD = "merchant_super_secret_pw";
process.env.CLICTOPAY_BASE_URL = "http://localhost:4010/payment/rest";
process.env.CLICTOPAY_RETURN_BASE_URL = "http://localhost:3213";

import test from "node:test";
import assert from "node:assert/strict";

test("buildClicToPayRegisterParams encodes millimes, currency 788, locale, and returnUrl", async () => {
  const { buildClicToPayRegisterParams } = await import("../../src/server/payments/clictopay");
  const params = buildClicToPayRegisterParams(
    {
      orderId: "11111111-1111-4111-8111-111111111111",
      amountMillimes: 45500,
      currency: "TND",
      customerName: "Salma",
      customerEmail: "salma@example.test",
      locale: "ar",
      description: "Formation inclusive",
    },
    { userName: "u1", password: "p1" },
    "http://localhost:3213",
  );

  assert.equal(params.get("userName"), "u1");
  assert.equal(params.get("password"), "p1");
  assert.equal(params.get("orderNumber"), "11111111-1111-4111-8111-111111111111");
  assert.equal(params.get("amount"), "45500");
  assert.equal(params.get("currency"), "788");
  assert.equal(params.get("language"), "ar");
  assert.equal(
    params.get("returnUrl"),
    "http://localhost:3213/api/payments/clictopay/return?order=11111111-1111-4111-8111-111111111111&locale=ar",
  );
  assert.equal(params.get("failUrl"), params.get("returnUrl"));
});

test("buildClicToPayRegisterParams rejects non-integer or non-positive amounts", async () => {
  const { buildClicToPayRegisterParams } = await import("../../src/server/payments/clictopay");
  for (const badAmount of [0, -500, 12.5]) {
    assert.throws(
      () =>
        buildClicToPayRegisterParams(
          {
            orderId: "11111111-1111-4111-8111-111111111111",
            amountMillimes: badAmount,
            currency: "TND",
            customerName: "Test",
            customerEmail: "t@example.test",
            locale: "fr",
          },
          { userName: "u1", password: "p1" },
          "http://localhost:3213",
        ),
      /INVALID_PAYMENT_AMOUNT/,
    );
  }
});

test("computeBookingSessionTimeoutSecs clamps between 60s and 1200s and buildClicToPayRegisterParams passes it only when set", async () => {
  const {
    buildClicToPayRegisterParams,
    computeBookingSessionTimeoutSecs,
  } = await import("../../src/server/payments/clictopay");

  const now = new Date("2026-06-01T10:00:00.000Z");

  // Unset or invalid hold returns undefined (course/resource unchanged)
  assert.equal(computeBookingSessionTimeoutSecs(null, now), undefined);
  assert.equal(computeBookingSessionTimeoutSecs(undefined, now), undefined);

  // 12 minutes remaining -> 720s
  assert.equal(
    computeBookingSessionTimeoutSecs(new Date(now.getTime() + 12 * 60 * 1000), now),
    720,
  );

  // More than 20 minutes remaining -> clamped to 1200s
  assert.equal(
    computeBookingSessionTimeoutSecs(new Date(now.getTime() + 30 * 60 * 1000), now),
    1200,
  );

  // Less than 60s remaining -> floored at 60s
  assert.equal(
    computeBookingSessionTimeoutSecs(new Date(now.getTime() + 15 * 1000), now),
    60,
  );

  const bookingParams = buildClicToPayRegisterParams(
    {
      orderId: "22222222-2222-4222-8222-222222222222",
      amountMillimes: 57500,
      currency: "TND",
      customerName: "Parent",
      customerEmail: "parent@example.test",
      locale: "fr",
      description: "Consultation - Dr. Test",
      sessionTimeoutSecs: computeBookingSessionTimeoutSecs(new Date(now.getTime() + 8 * 60 * 1000), now),
    },
    { userName: "u1", password: "p1" },
    "http://localhost:3224",
  );
  assert.equal(bookingParams.get("sessionTimeoutSecs"), "480");

  const courseParams = buildClicToPayRegisterParams(
    {
      orderId: "33333333-3333-4333-8333-333333333333",
      amountMillimes: 30000,
      currency: "TND",
      customerName: "Learner",
      customerEmail: "learner@example.test",
      locale: "fr",
      description: "Formation",
    },
    { userName: "u1", password: "p1" },
    "http://localhost:3224",
  );
  assert.equal(courseParams.get("sessionTimeoutSecs"), null);
});

test("sanitizeClicToPayRaw strips PAN, cardholder, and credential fields", async () => {
  const { sanitizeClicToPayRaw } = await import("../../src/server/payments/clictopay");
  const sanitized = sanitizeClicToPayRaw({
    errorCode: "0",
    orderStatus: 2,
    actionCode: 0,
    amount: 35000,
    currency: "788",
    orderNumber: "ord-1",
    pan: "411111******1111",
    maskedPan: "411111******1111",
    cardAuthInfo: { pan: "411111******1111", expiration: "1229", cardholderName: "JANE DOE" },
    userName: "merchant_test_user",
    password: "merchant_super_secret_pw",
    authInfo: { token: "secret" },
    ip: "1.2.3.4",
  });

  const serialized = JSON.stringify(sanitized);
  assert.equal(serialized.includes("411111"), false);
  assert.equal(serialized.includes("JANE DOE"), false);
  assert.equal(serialized.includes("cardAuthInfo"), false);
  assert.equal(serialized.includes("merchant_super_secret_pw"), false);
  assert.equal(serialized.includes("merchant_test_user"), false);
  assert.equal(sanitized.orderStatus, 2);
  assert.equal(sanitized.amount, 35000);
});

test("mapClicToPayVerification maps BPC status codes, actionCode, and currency safely", async () => {
  const { mapClicToPayVerification, CLICTOPAY_ORDER_STATUS } = await import("../../src/server/payments/clictopay");

  assert.equal(
    mapClicToPayVerification("ext-1", {
      orderStatus: CLICTOPAY_ORDER_STATUS.DEPOSITED_PAID,
      actionCode: 0,
      amount: 35000,
      currency: "788",
      orderNumber: "ord-1",
    }).status,
    "paid",
  );

  assert.equal(
    mapClicToPayVerification("ext-1", {
      orderStatus: CLICTOPAY_ORDER_STATUS.REGISTERED,
      amount: 35000,
      currency: "788",
      orderNumber: "ord-1",
    }).status,
    "pending",
  );

  assert.equal(
    mapClicToPayVerification("ext-1", {
      orderStatus: CLICTOPAY_ORDER_STATUS.PRE_AUTHORIZED,
      amount: 35000,
      currency: "788",
      orderNumber: "ord-1",
    }).status,
    "pending",
  );

  assert.equal(
    mapClicToPayVerification("ext-1", {
      orderStatus: CLICTOPAY_ORDER_STATUS.DECLINED,
      actionCode: 5,
      amount: 35000,
      currency: "788",
      orderNumber: "ord-1",
    }).status,
    "failed",
  );

  assert.equal(
    mapClicToPayVerification("ext-1", {
      orderStatus: CLICTOPAY_ORDER_STATUS.REVERSED,
      amount: 35000,
      currency: "788",
      orderNumber: "ord-1",
    }).status,
    "failed",
  );

  // Non-zero actionCode or wrong currency must never be treated as paid.
  assert.equal(
    mapClicToPayVerification("ext-1", {
      orderStatus: CLICTOPAY_ORDER_STATUS.DEPOSITED_PAID,
      actionCode: 116,
      amount: 35000,
      currency: "788",
      orderNumber: "ord-1",
    }).status,
    "failed",
  );

  assert.equal(
    mapClicToPayVerification("ext-1", {
      orderStatus: CLICTOPAY_ORDER_STATUS.DEPOSITED_PAID,
      actionCode: 0,
      amount: 35000,
      currency: "840",
      orderNumber: "ord-1",
    }).status,
    "failed",
  );
});

test("clictopayGateway never leaks credentials in errors and strips cardAuthInfo on verify", async () => {
  const { clictopayGateway } = await import("../../src/server/payments/clictopay");
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          errorCode: "0",
          orderStatus: 2,
          actionCode: 0,
          amount: 25000,
          currency: "788",
          orderNumber: "ord-safe",
          cardAuthInfo: { pan: "520000******0001", cardholderName: "SECRET NAME" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    const verified = await clictopayGateway.verify("ext-safe");
    assert.equal(verified.status, "paid");
    assert.equal(verified.amountMillimes, 25000);
    assert.equal(verified.merchantReference, "ord-safe");
    const rawStr = JSON.stringify(verified.raw);
    assert.equal(rawStr.includes("520000"), false);
    assert.equal(rawStr.includes("SECRET NAME"), false);

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ errorCode: "5", errorMessage: "Access denied" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

    await assert.rejects(
      () =>
        clictopayGateway.createCheckout({
          orderId: "22222222-2222-4222-8222-222222222222",
          amountMillimes: 10000,
          currency: "TND",
          customerName: "Test",
          customerEmail: "test@example.test",
          locale: "fr",
        }),
      (err: Error) => {
        assert.equal(err.message.includes("merchant_test_user"), false);
        assert.equal(err.message.includes("merchant_super_secret_pw"), false);
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("mapClicToPayVerification fails closed with AMOUNT_UNVERIFIED when amount or currency is missing or wrong", async () => {
  const { mapClicToPayVerification, CLICTOPAY_ORDER_STATUS } = await import("../../src/server/payments/clictopay");

  const missingAmount = mapClicToPayVerification("ext-missing-amt", {
    orderStatus: CLICTOPAY_ORDER_STATUS.DEPOSITED_PAID,
    actionCode: 0,
    currency: "788",
    orderNumber: "ord-1",
  });
  assert.equal(missingAmount.status, "failed");
  assert.equal(missingAmount.failureReason, "AMOUNT_UNVERIFIED");

  const missingCurrency = mapClicToPayVerification("ext-missing-cur", {
    orderStatus: CLICTOPAY_ORDER_STATUS.DEPOSITED_PAID,
    actionCode: 0,
    amount: 35000,
    orderNumber: "ord-1",
  });
  assert.equal(missingCurrency.status, "failed");
  assert.equal(missingCurrency.failureReason, "AMOUNT_UNVERIFIED");

  const wrongCurrency = mapClicToPayVerification("ext-wrong-cur", {
    orderStatus: CLICTOPAY_ORDER_STATUS.DEPOSITED_PAID,
    actionCode: 0,
    amount: 35000,
    currency: "978",
    orderNumber: "ord-1",
  });
  assert.equal(wrongCurrency.status, "failed");
  assert.equal(wrongCurrency.failureReason, "AMOUNT_UNVERIFIED");
});

test("mockGateway.verify returns expected amountMillimes and TND 788 currency", async () => {
  const { mockGateway } = await import("../../src/server/payments/mock");
  const verified = await mockGateway.verify("mock_ord-1", 45000);
  assert.equal(verified.status, "pending");
  assert.equal(verified.amountMillimes, 45000);
  assert.equal(verified.currency, "788");
});
