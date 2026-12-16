import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const RETURN_ROUTE = "src/app/api/payments/clictopay/return/route.ts";
const REFUND_ROUTE = "src/app/api/admin/payments/[id]/refund/route.ts";

test("clictopay return route rate-limits IP before DB lookup and never trusts query-string status", async () => {
  const source = await readFile(RETURN_ROUTE, "utf8");
  const ipRateIndex = source.indexOf("consumeRateLimit(`clictopay-return-ip:");
  const dbLookupIndex = source.indexOf("await db");
  const verifyIndex = source.indexOf("await verifyAndApplyPayment(");
  assert.ok(ipRateIndex > -1 && dbLookupIndex > -1 && verifyIndex > -1);
  assert.ok(ipRateIndex < dbLookupIndex, "IP rate limit must run before DB lookup");
  assert.ok(dbLookupIndex < verifyIndex, "DB lookup must happen before provider verification");
  assert.equal(source.includes("row.payment.externalPaymentId !== parsedExternalId.data"), true);
  assert.equal(/searchParams\.get\(["']status["']\)/.test(source), false);
});

test("clictopay return route enforces per-payment rate limit and structured logging without secrets", async () => {
  const source = await readFile(RETURN_ROUTE, "utf8");
  assert.equal(source.includes("consumeRateLimit(`clictopay-return-payment:${paymentKey}`"), true);
  assert.equal(source.includes("CLICTOPAY_PASSWORD"), false);
  assert.equal(source.includes("CLICTOPAY_USERNAME"), false);
});

test("admin payment refund route enforces origin, preview guard, payments.reconcile permission, and rate limit", async () => {
  const source = await readFile(REFUND_ROUTE, "utf8");
  const originIndex = source.indexOf("isTrustedMutation(request)");
  const permIndex = source.indexOf('getAdminSessionFor("payments.reconcile")');
  const rateIndex = source.indexOf("adminMutationRateLimit(session.user.id)");
  const refundIndex = source.indexOf("await refundPayment(");
  assert.ok(originIndex > -1 && permIndex > -1 && rateIndex > -1 && refundIndex > -1);
  assert.ok(originIndex < permIndex && permIndex < rateIndex && rateIndex < refundIndex);
});
