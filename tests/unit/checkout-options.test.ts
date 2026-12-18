import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  filterConfiguredPaymentProviders,
  isMockOnlyPaymentMode,
} from "../../src/lib/payments/checkout-options";

test("filterConfiguredPaymentProviders never returns unconfigured providers", () => {
  const result = filterConfiguredPaymentProviders([
    { provider: "clictopay", configured: false },
    { provider: "mock", configured: true },
  ]);

  assert.deepEqual(result, [{ provider: "mock", configured: true }]);
  assert.equal(isMockOnlyPaymentMode(result), true);
});

test("filterConfiguredPaymentProviders keeps both providers when both are configured", () => {
  const result = filterConfiguredPaymentProviders([
    { provider: "clictopay", configured: true },
    { provider: "mock", configured: true },
  ]);

  assert.equal(result.length, 2);
  assert.equal(isMockOnlyPaymentMode(result), false);
});

test("filterConfiguredPaymentProviders returns empty array when nothing is configured", () => {
  const result = filterConfiguredPaymentProviders([
    { provider: "clictopay", configured: false },
    { provider: "mock", configured: false },
  ]);

  assert.deepEqual(result, []);
  assert.equal(isMockOnlyPaymentMode(result), false);
});

test("CheckoutButton renders plain test-payment copy without dev/demo jargon", async () => {
  const source = await readFile("src/components/commerce/CheckoutButton.tsx", "utf8");
  assert.ok(source.includes("Paiement test (aucun débit réel)"));
  assert.ok(source.includes("دفع تجريبي (دون أي خصم فعلي)"));
  assert.ok(source.includes("Test payment (no real charge)"));
  assert.equal(source.includes("Démo locale"), false);
  assert.equal(source.includes("développement"), false);
  assert.equal(source.includes("للتطوير"), false);
});
