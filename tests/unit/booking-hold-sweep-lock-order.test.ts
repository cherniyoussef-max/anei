import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("the global booking-hold sweep takes each practitioner-day lock before touching rows", async () => {
  const source = await readFile("src/server/practitioners/booking-holds.ts", "utf8");
  const start = source.indexOf("export async function expireBookingHolds(");
  assert.ok(start > -1, "expireBookingHolds must exist");
  const body = source.slice(start);
  const lock = body.indexOf("await lockPractitionerDay(tx,");
  const expire = body.indexOf("expireBookingHoldsTx(tx,");
  assert.ok(lock > -1, "the sweep must lock each practitioner-day (advisory lock before row locks)");
  assert.ok(expire > lock, "rows are expired only after the day lock is held");
});
