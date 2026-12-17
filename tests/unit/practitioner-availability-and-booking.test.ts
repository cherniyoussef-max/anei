import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

// Availability Schema under test
const availabilitySchema = z.object({
  availabilityStatusLabel: z.enum([
    "IMMEDIATE_FULL_TIME",
    "WEEKDAYS",
    "WEEKENDS_AND_EVENINGS",
    "UNAVAILABLE",
  ]).default("IMMEDIATE_FULL_TIME"),
  acceptedModalities: z.enum(["BOTH", "IN_PERSON_ONLY", "ONLINE_ONLY"]).default("BOTH"),
  availableLocationsText: z.string().max(500).default(""),
  weeklySchedule: z.record(
    z.string(),
    z.object({
      enabled: z.boolean(),
      slots: z.array(z.string().trim().regex(/^\d{1,2}:\d{2}$/)).max(24),
    })
  ),
  contactPhone: z.string().max(30).optional().nullable(),
  whatsappPhone: z.string().max(30).optional().nullable(),
});

// Booking Action Schema
const actionSchema = z.object({
  action: z.enum(["CONFIRM", "DECLINE", "COMPLETE"]),
  practitionerNotes: z.string().max(2000).optional(),
});

test("Availability schema validates standard practitioner schedule", () => {
  const valid = availabilitySchema.safeParse({
    availabilityStatusLabel: "IMMEDIATE_FULL_TIME",
    acceptedModalities: "BOTH",
    availableLocationsText: "Grand Tunis, Ariana, La Marsa",
    weeklySchedule: {
      "1": { enabled: true, slots: ["09:00", "10:30", "14:00", "15:30"] },
      "2": { enabled: true, slots: ["09:00", "10:30"] },
      "0": { enabled: false, slots: [] },
    },
    contactPhone: "+216 20 123 456",
  });

  assert.equal(valid.success, true);
});

test("Availability schema rejects invalid time slot formats", () => {
  const invalid = availabilitySchema.safeParse({
    availabilityStatusLabel: "WEEKDAYS",
    acceptedModalities: "IN_PERSON_ONLY",
    weeklySchedule: {
      "1": { enabled: true, slots: ["9am", "invalid-time"] },
    },
  });

  assert.equal(invalid.success, false);
});

test("Availability schema rejects invalid modalities or unknown status", () => {
  const invalidModality = availabilitySchema.safeParse({
    acceptedModalities: "TELEPATHY",
    weeklySchedule: {},
  });
  assert.equal(invalidModality.success, false);

  const invalidStatus = availabilitySchema.safeParse({
    availabilityStatusLabel: "ALWAYS_FREE_24_7",
    weeklySchedule: {},
  });
  assert.equal(invalidStatus.success, false);
});

test("Booking action schema validates CONFIRM, DECLINE, and COMPLETE with notes", () => {
  const confirmAction = actionSchema.safeParse({
    action: "CONFIRM",
  });
  assert.equal(confirmAction.success, true);

  const declineAction = actionSchema.safeParse({
    action: "DECLINE",
    practitionerNotes: "Créneau complet en raison d'une urgence cabinet.",
  });
  assert.equal(declineAction.success, true);

  const completeAction = actionSchema.safeParse({
    action: "COMPLETE",
  });
  assert.equal(completeAction.success, true);
});

test("Booking action schema rejects unauthorized action strings", () => {
  const badAction = actionSchema.safeParse({
    action: "DELETE_FOREVER",
  });
  assert.equal(badAction.success, false);
});

test("Collision logic correctly identifies conflicting slot reservations", () => {
  interface ExistingBooking {
    avsProfileId: string;
    requestedDate: string;
    requestedTimeSlot: string;
    status: string;
  }

  const existingBookings: ExistingBooking[] = [
    {
      avsProfileId: "prof-ortho-1",
      requestedDate: "2026-10-20",
      requestedTimeSlot: "10:30",
      status: "AWAITING_PRACTITIONER_CONFIRMATION",
    },
    {
      avsProfileId: "prof-ortho-1",
      requestedDate: "2026-10-20",
      requestedTimeSlot: "14:00",
      status: "DECLINED", // previously declined - slot is released!
    },
    {
      avsProfileId: "prof-ortho-1",
      requestedDate: "2026-10-21",
      requestedTimeSlot: "09:00",
      status: "CONFIRMED",
    },
  ];

  function isSlotConflicting(profileId: string, date: string, slot: string): boolean {
    const blockingStatuses = ["AWAITING_PRACTITIONER_CONFIRMATION", "PENDING", "CONFIRMED"];
    return existingBookings.some(
      (b) =>
        b.avsProfileId === profileId &&
        b.requestedDate === date &&
        b.requestedTimeSlot === slot &&
        blockingStatuses.includes(b.status)
    );
  }

  // 1. Conflicting slot (in pending confirmation)
  assert.equal(isSlotConflicting("prof-ortho-1", "2026-10-20", "10:30"), true);

  // 2. Conflicting slot (already confirmed)
  assert.equal(isSlotConflicting("prof-ortho-1", "2026-10-21", "09:00"), true);

  // 3. Free slot (was declined, slot is open again)
  assert.equal(isSlotConflicting("prof-ortho-1", "2026-10-20", "14:00"), false);

  // 4. Free slot (different practitioner)
  assert.equal(isSlotConflicting("prof-ortho-2", "2026-10-20", "10:30"), false);
});

test("Pricing & commission calculations: specialists always pay online (15% fee), AVS keeps request flow", () => {
  function computeBookingFinancials(params: {
    directoryType: "AVS" | "SPECIALIST";
    meetingType: "IN_PERSON" | "ONLINE" | "ONLINE_VISIO";
    inPersonPriceMillimes: number;
    onlinePriceMillimes: number;
  }) {
    const isOnline = params.meetingType === "ONLINE" || params.meetingType === "ONLINE_VISIO";
    const isSpecialist = params.directoryType === "SPECIALIST";

    if (!isSpecialist) {
      return {
        paymentMode: "PAY_ON_SITE",
        platformCommissionPercent: 0,
        platformFeeMillimes: 0,
        totalAmountMillimes: params.inPersonPriceMillimes,
        practitionerPayoutMillimes: params.inPersonPriceMillimes,
        escrowStatus: "NOT_APPLICABLE",
      };
    }

    const commissionPercent = 15;
    const baseRate = isOnline ? params.onlinePriceMillimes : params.inPersonPriceMillimes;
    const platformFee = Math.round(baseRate * (commissionPercent / 100));
    return {
      paymentMode: "PLATFORM_ESCROW",
      platformCommissionPercent: commissionPercent,
      platformFeeMillimes: platformFee,
      totalAmountMillimes: baseRate + platformFee,
      practitionerPayoutMillimes: baseRate,
      escrowStatus: "HELD_IN_ESCROW",
    };
  }

  // Case 1: Specialist in cabinet (45 DT + 15% = 51.75 DT online)
  const specialistCabinet = computeBookingFinancials({
    directoryType: "SPECIALIST",
    meetingType: "IN_PERSON",
    inPersonPriceMillimes: 45000,
    onlinePriceMillimes: 40000,
  });
  assert.equal(specialistCabinet.paymentMode, "PLATFORM_ESCROW");
  assert.equal(specialistCabinet.platformCommissionPercent, 15);
  assert.equal(specialistCabinet.platformFeeMillimes, 6750);
  assert.equal(specialistCabinet.totalAmountMillimes, 51750);
  assert.equal(specialistCabinet.practitionerPayoutMillimes, 45000);
  assert.equal(specialistCabinet.escrowStatus, "HELD_IN_ESCROW");

  // Case 2: Specialist in Visio (40 DT + 15% = 46 DT online)
  const specialistVisio = computeBookingFinancials({
    directoryType: "SPECIALIST",
    meetingType: "ONLINE_VISIO",
    inPersonPriceMillimes: 45000,
    onlinePriceMillimes: 40000,
  });
  assert.equal(specialistVisio.paymentMode, "PLATFORM_ESCROW");
  assert.equal(specialistVisio.platformCommissionPercent, 15);
  assert.equal(specialistVisio.platformFeeMillimes, 6000);
  assert.equal(specialistVisio.totalAmountMillimes, 46000);
  assert.equal(specialistVisio.practitionerPayoutMillimes, 40000);
  assert.equal(specialistVisio.escrowStatus, "HELD_IN_ESCROW");

  // Case 3: AVS request flow (no online payment)
  const avsRequest = computeBookingFinancials({
    directoryType: "AVS",
    meetingType: "IN_PERSON",
    inPersonPriceMillimes: 25000,
    onlinePriceMillimes: 25000,
  });
  assert.equal(avsRequest.paymentMode, "PAY_ON_SITE");
  assert.equal(avsRequest.platformCommissionPercent, 0);
  assert.equal(avsRequest.platformFeeMillimes, 0);
});

test("Shared booking-pricing rule computes 15% specialist fee on top and 0% for AVS", async () => {
  const { computeBookingAmounts, getBookingCommissionPercent } = await import("../../src/lib/booking-pricing");
  const specialistPercent = getBookingCommissionPercent(true);
  assert.equal(specialistPercent, 15);

  const spec50 = computeBookingAmounts(50000, specialistPercent);
  assert.deepEqual(spec50, {
    baseMillimes: 50000,
    platformCommissionPercent: 15,
    platformFeeMillimes: 7500,
    totalAmountMillimes: 57500,
  });

  const avsPercent = getBookingCommissionPercent(false);
  assert.equal(avsPercent, 0);
  assert.deepEqual(computeBookingAmounts(28000, avsPercent), {
    baseMillimes: 28000,
    platformCommissionPercent: 0,
    platformFeeMillimes: 0,
    totalAmountMillimes: 28000,
  });
});

test("resolveSpecialistBaseMillimes returns consistent base rate for profiles with no listed price", async () => {
  const { resolveSpecialistBaseMillimes } = await import("../../src/lib/booking-pricing");

  // Profile with no listed prices falls back to category defaults
  const noPricePsychologue = {
    category: "PSYCHOLOGUE",
    inPersonPriceMillimes: 0,
    onlineVisioPriceMillimes: 0,
    hourlyRateMillimes: 0,
  };
  assert.equal(resolveSpecialistBaseMillimes(noPricePsychologue, "IN_PERSON"), 60000);
  assert.equal(resolveSpecialistBaseMillimes(noPricePsychologue, "ONLINE"), 50000);
  assert.equal(resolveSpecialistBaseMillimes(noPricePsychologue, "ONLINE_VISIO"), 50000);

  // Unknown category with no listed prices falls back to AUTRE_SPECIALISTE defaults
  const noCategoryNoPrice = {
    category: null,
    inPersonPriceMillimes: null,
    onlineVisioPriceMillimes: null,
    hourlyRateMillimes: null,
  };
  assert.equal(resolveSpecialistBaseMillimes(noCategoryNoPrice, "IN_PERSON"), 45000);
  assert.equal(resolveSpecialistBaseMillimes(noCategoryNoPrice, "ONLINE"), 35000);

  // hourlyRateMillimes applies when modality-specific price is absent, while listed modality wins
  assert.equal(
    resolveSpecialistBaseMillimes(
      { category: "PSYCHOLOGUE", hourlyRateMillimes: 70000, inPersonPriceMillimes: 0, onlineVisioPriceMillimes: 55000 },
      "IN_PERSON",
    ),
    70000,
  );
  assert.equal(
    resolveSpecialistBaseMillimes(
      { category: "PSYCHOLOGUE", hourlyRateMillimes: 70000, inPersonPriceMillimes: 0, onlineVisioPriceMillimes: 55000 },
      "ONLINE",
    ),
    55000,
  );
});

test("Booking hold blocking rule: active AWAITING_PAYMENT blocks slot, expired hold or CANCELLED does not", async () => {
  const {
    BLOCKING_BOOKING_STATUSES,
    computeFreeSlotsFromData,
    isBookingBlockingSlot,
  } = await import("../../src/server/practitioners/availability-math");

  assert.equal(BLOCKING_BOOKING_STATUSES.includes("AWAITING_PAYMENT"), true);
  assert.equal(BLOCKING_BOOKING_STATUSES.includes("CANCELLED" as never), false);

  const now = new Date("2026-05-10T09:00:00Z");
  const activeHold = {
    requestedDate: "2026-05-12",
    requestedTimeSlot: "10:00 (45m)",
    status: "AWAITING_PAYMENT",
    holdExpiresAt: new Date("2026-05-10T09:15:00Z"),
  };
  const expiredHold = {
    requestedDate: "2026-05-12",
    requestedTimeSlot: "11:00 (45m)",
    status: "AWAITING_PAYMENT",
    holdExpiresAt: new Date("2026-05-10T08:59:00Z"),
  };
  const cancelledHold = {
    requestedDate: "2026-05-12",
    requestedTimeSlot: "12:00 (45m)",
    status: "CANCELLED",
    holdExpiresAt: new Date("2026-05-10T08:30:00Z"),
  };

  assert.equal(isBookingBlockingSlot(activeHold, now), true);
  assert.equal(isBookingBlockingSlot(expiredHold, now), false);
  assert.equal(isBookingBlockingSlot(cancelledHold, now), false);

  const slots = computeFreeSlotsFromData({
    from: "2026-05-12",
    to: "2026-05-12",
    rules: [
      {
        weekday: 2, // Tuesday
        startMinute: 10 * 60,
        endMinute: 13 * 60,
        slotMinutes: 60,
        modality: "IN_PERSON",
        active: true,
      },
    ],
    exceptions: [],
    bookings: [activeHold, expiredHold, cancelledHold],
    availabilityStatusLabel: "AVAILABLE_THIS_WEEK",
    defaultSlotMinutes: 60,
    now,
  });

  assert.deepEqual(
    slots.map((s) => s.startTime),
    ["11:00", "12:00"],
  );
});

test("expireBookingHoldsTx cancels overdue AWAITING_PAYMENT holds and pending booking orders", async () => {
  const { expireBookingHoldsTx } = await import("../../src/server/practitioners/booking-holds");
  const updates: Array<{ payload: Record<string, unknown> }> = [];
  let callIndex = 0;

  const fakeTx = {
    update() {
      callIndex += 1;
      const step = callIndex;
      return {
        set(payload: Record<string, unknown>) {
          updates.push({ payload });
          return {
            where() {
              if (step === 1) {
                return {
                  async returning() {
                    return [{ id: "booking-expired-1" }];
                  },
                };
              }
              if (step === 2) {
                return {
                  async returning() {
                    return [{ id: "order-pending-1" }];
                  },
                };
              }
              return Promise.resolve([]);
            },
          };
        },
      };
    },
  };

  const now = new Date("2026-05-10T10:00:00Z");
  const res = await expireBookingHoldsTx(fakeTx as never, { now });

  assert.deepEqual(res, { expiredBookingsCount: 1, cancelledOrdersCount: 1 });
  assert.equal(updates.length, 3);
  assert.equal(updates[0].payload.status, "CANCELLED");
  assert.equal(updates[0].payload.cancellationReason, "PAYMENT_TIMEOUT");
  assert.equal(updates[1].payload.status, "cancelled");
  assert.equal(updates[2].payload.status, "cancelled");
});

