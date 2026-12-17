import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { computeCancellationOutcome } from "../../src/server/practitioners/booking-cancellation";
import { localizeNotificationTitle } from "../../src/lib/notification-i18n";

const basePaidBooking = {
  status: "CONFIRMED",
  paymentStatus: "HELD_IN_ESCROW",
  paymentMethod: "CLICTOPAY",
  amountMillimes: 100_000,
  avsPayoutMillimes: 85_000,
  platformFeeMillimes: 15_000,
  requestedDate: "2026-06-16",
  requestedTimeSlot: "09:00-10:00",
};

test("family cancels AWAITING_PAYMENT hold for free and cancels pending order", () => {
  const out = computeCancellationOutcome({
    ...basePaidBooking,
    status: "AWAITING_PAYMENT",
    paymentStatus: "PENDING_PAYMENT",
    actorRole: "FAMILY",
    now: new Date("2026-06-16T08:00:00+01:00"),
  });
  assert.equal(out.allowed, true);
  if (!out.allowed) return;
  assert.equal(out.nextStatus, "CANCELLED");
  assert.equal(out.cancellationReason, "FAMILY_FREE");
  assert.equal(out.shouldCancelPendingOrder, true);
  assert.equal(out.shouldRefundOnline, false);
  assert.equal(out.refundAmountMillimes, null);
  assert.equal(out.practitionerKeptMillimes, null);
  assert.equal(out.platformKeptMillimes, null);
});

test("AVS pay-on-site booking cancels anytime with no refund or escrow change", () => {
  const out = computeCancellationOutcome({
    status: "CONFIRMED",
    paymentStatus: "PAY_ON_SITE",
    paymentMethod: "PAY_ON_SITE",
    amountMillimes: 0,
    avsPayoutMillimes: 0,
    platformFeeMillimes: 0,
    requestedDate: "2026-06-16",
    requestedTimeSlot: "09:00-10:00",
    actorRole: "FAMILY",
    now: new Date("2026-06-16T08:30:00+01:00"),
  });
  assert.equal(out.allowed, true);
  if (!out.allowed) return;
  assert.equal(out.isPayOnSite, true);
  assert.equal(out.isFreeCancellation, true);
  assert.equal(out.shouldRefundOnline, false);
  assert.equal(out.refundAmountMillimes, null);
});

test("family cancels while AWAITING_PRACTITIONER_CONFIRMATION even < 24h -> 100% refund", () => {
  const out = computeCancellationOutcome({
    ...basePaidBooking,
    status: "AWAITING_PRACTITIONER_CONFIRMATION",
    actorRole: "FAMILY",
    now: new Date("2026-06-16T08:00:00+01:00"),
  });
  assert.equal(out.allowed, true);
  if (!out.allowed) return;
  assert.equal(out.isFreeCancellation, true);
  assert.equal(out.cancellationReason, "FAMILY_FREE");
  assert.equal(out.refundAmountMillimes, 100_000);
  assert.equal(out.practitionerKeptMillimes, 0);
  assert.equal(out.platformKeptMillimes, 0);
});

test("exact boundary 24h00m00s before start (Africa/Tunis) is FREE 100% refund", () => {
  const out = computeCancellationOutcome({
    ...basePaidBooking,
    actorRole: "FAMILY",
    now: new Date("2026-06-15T09:00:00+01:00"),
  });
  assert.equal(out.allowed, true);
  if (!out.allowed) return;
  assert.equal(out.isFreeCancellation, true);
  assert.equal(out.cancellationReason, "FAMILY_FREE");
  assert.equal(out.refundAmountMillimes, 100_000);
  assert.equal(out.practitionerKeptMillimes, 0);
  assert.equal(out.platformKeptMillimes, 0);
});

test("family cancels confirmed booking < 24h -> 50% kept split 85/15 in whole millimes", () => {
  const out = computeCancellationOutcome({
    ...basePaidBooking,
    actorRole: "FAMILY",
    now: new Date("2026-06-15T09:00:01+01:00"),
  });
  assert.equal(out.allowed, true);
  if (!out.allowed) return;
  assert.equal(out.isFreeCancellation, false);
  assert.equal(out.cancellationReason, "FAMILY_LATE");
  assert.equal(out.practitionerKeptMillimes, 42_500);
  assert.equal(out.platformKeptMillimes, 7_500);
  assert.equal(out.refundAmountMillimes, 50_000);
  assert.equal(out.nextEscrowStatus, "HELD_IN_ESCROW");
});

test("odd millimes late cancel preserves exact refund + payout + fee = amountMillimes", () => {
  const out = computeCancellationOutcome({
    status: "CONFIRMED",
    paymentStatus: "HELD_IN_ESCROW",
    paymentMethod: "CLICTOPAY",
    amountMillimes: 35_001,
    avsPayoutMillimes: 29_751,
    platformFeeMillimes: 5_250,
    requestedDate: "2026-06-16",
    requestedTimeSlot: "09:00-10:00",
    actorRole: "FAMILY",
    now: new Date("2026-06-16T08:00:00+01:00"),
  });
  assert.equal(out.allowed, true);
  if (!out.allowed) return;
  assert.equal(out.practitionerKeptMillimes, 14_876);
  assert.equal(out.platformKeptMillimes, 2_625);
  assert.equal(out.refundAmountMillimes, 17_500);
  assert.equal(
    (out.refundAmountMillimes ?? 0) +
      (out.practitionerKeptMillimes ?? 0) +
      (out.platformKeptMillimes ?? 0),
    35_001,
  );
});

test("family cannot cancel confirmed booking at or after start time", () => {
  const out = computeCancellationOutcome({
    ...basePaidBooking,
    actorRole: "FAMILY",
    now: new Date("2026-06-16T09:00:00+01:00"),
  });
  assert.equal(out.allowed, false);
  if (out.allowed) return;
  assert.equal(out.code, "AFTER_START_NOT_ALLOWED");
});

test("practitioner cancel anytime refunds 100%", () => {
  const out = computeCancellationOutcome({
    ...basePaidBooking,
    actorRole: "PRACTITIONER",
    now: new Date("2026-06-16T08:50:00+01:00"),
  });
  assert.equal(out.allowed, true);
  if (!out.allowed) return;
  assert.equal(out.cancellationReason, "PRACTITIONER");
  assert.equal(out.refundAmountMillimes, 100_000);
  assert.equal(out.practitionerKeptMillimes, 0);
  assert.equal(out.platformKeptMillimes, 0);
});

test("no-show is rejected before start time", () => {
  const out = computeCancellationOutcome({
    ...basePaidBooking,
    actorRole: "PRACTITIONER",
    action: "NO_SHOW",
    now: new Date("2026-06-16T08:59:59+01:00"),
  });
  assert.equal(out.allowed, false);
  if (out.allowed) return;
  assert.equal(out.code, "TOO_EARLY_FOR_NO_SHOW");
});

test("no-show at or after start on paid confirmed booking marks COMPLETED + NO_SHOW with 0 refund", () => {
  const out = computeCancellationOutcome({
    ...basePaidBooking,
    actorRole: "PRACTITIONER",
    action: "NO_SHOW",
    now: new Date("2026-06-16T09:00:00+01:00"),
  });
  assert.equal(out.allowed, true);
  if (!out.allowed) return;
  assert.equal(out.nextStatus, "COMPLETED");
  assert.equal(out.cancellationReason, "NO_SHOW");
  assert.equal(out.refundAmountMillimes, 0);
  assert.equal(out.practitionerKeptMillimes, 85_000);
  assert.equal(out.platformKeptMillimes, 15_000);
  assert.equal(out.shouldRefundOnline, false);
});

test("no-show rejected for family actor or unpaid/AVS bookings", () => {
  const byFamily = computeCancellationOutcome({
    ...basePaidBooking,
    actorRole: "FAMILY",
    action: "NO_SHOW",
    now: new Date("2026-06-16T09:30:00+01:00"),
  });
  assert.equal(byFamily.allowed, false);
  if (!byFamily.allowed) assert.equal(byFamily.code, "NO_SHOW_REQUIRES_PAID_CONFIRMED");

  const onAvs = computeCancellationOutcome({
    status: "CONFIRMED",
    paymentStatus: "PAY_ON_SITE",
    paymentMethod: "PAY_ON_SITE",
    amountMillimes: 0,
    avsPayoutMillimes: 0,
    platformFeeMillimes: 0,
    requestedDate: "2026-06-16",
    requestedTimeSlot: "09:00-10:00",
    actorRole: "PRACTITIONER",
    action: "NO_SHOW",
    now: new Date("2026-06-16T09:30:00+01:00"),
  });
  assert.equal(onAvs.allowed, false);
  if (!onAvs.allowed) assert.equal(onAvs.code, "NO_SHOW_REQUIRES_PAID_CONFIRMED");
});

test("localizeNotificationTitle translates booking_paid and cancellation titles to Arabic", () => {
  assert.equal(
    localizeNotificationTitle("booking_paid", "Nouvelle demande de rendez-vous payée", "ar"),
    "طلب موعد جديد مدفوع",
  );
  assert.equal(
    localizeNotificationTitle("booking_cancelled_practitioner", "Rendez-vous annulé par le praticien", "ar"),
    "تم إلغاء الموعد من طرف الممارس",
  );
});

test("lockPractitionerDay in booking-holds.ts is the only place issuing the booking advisory lock SQL", () => {
  const srcRoot = path.resolve(process.cwd(), "src");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
    }
  };
  walk(srcRoot);

  const lockSqlMatches: string[] = [];
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    const rel = path.relative(srcRoot, file);
    if (content.includes("pg_advisory_xact_lock") && content.includes("booking:")) {
      lockSqlMatches.push(rel);
    }
  }
  assert.deepEqual(lockSqlMatches, ["server/practitioners/booking-holds.ts"]);

  const holdersPath = path.join(srcRoot, "server/practitioners/booking-holds.ts");
  const holdersText = fs.readFileSync(holdersPath, "utf8");
  assert.match(holdersText, /export async function lockPractitionerDay\(/);
  assert.match(holdersText, /hashtextextended\(/);

  // Confirm all four booking mutation sites call lockPractitionerDay
  const bookingCreate = fs.readFileSync(path.join(srcRoot, "app/api/avs/bookings/route.ts"), "utf8");
  const checkout = fs.readFileSync(path.join(srcRoot, "server/services/checkout.ts"), "utf8");
  const cancellation = fs.readFileSync(path.join(srcRoot, "server/practitioners/booking-cancellation.ts"), "utf8");
  assert.match(bookingCreate, /lockPractitionerDay\(/);
  assert.match(checkout, /lockPractitionerDay\(/);
  assert.equal((cancellation.match(/lockPractitionerDay\(/g) ?? []).length >= 2, true);
});
