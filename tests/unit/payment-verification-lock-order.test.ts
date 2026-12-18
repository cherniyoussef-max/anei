import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("payment verification takes the practitioner-day lock before locking the order row", async () => {
  const source = await readFile("src/server/services/checkout.ts", "utf8");
  const start = source.indexOf("async function applyVerification(");
  assert.ok(start > -1, "applyVerification must exist");
  const body = source.slice(start);
  const dayLock = body.indexOf("await lockBookingDayForOrderTx(tx, orderId);");
  const orderLock = body.indexOf('.from(orders).where(eq(orders.id, orderId)).for("update")');
  assert.ok(dayLock > -1, "booking orders must lock the practitioner-day first");
  assert.ok(orderLock > dayLock, "the order row is locked only after the day lock is held");
});
