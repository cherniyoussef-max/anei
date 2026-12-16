import test from "node:test";
import assert from "node:assert/strict";
import {
  availabilityExceptionInputSchema,
  availabilityRuleInputSchema,
  computeFreeSlotsFromData,
  getTunisNowParts,
  legacyWeeklyScheduleToRules,
  rulesToLegacyWeeklySchedule,
  validateNoOverlappingRules,
} from "../../src/server/practitioners/availability-math";
import {
  availabilityUpdateSchema,
  practitionerAdminUpdateSchema,
  practitionerSelfUpdateSchema,
} from "../../src/server/practitioners/profile";

test("legacyWeeklyScheduleToRules merges contiguous slots and maps modalities", () => {
  const schedule = {
    "0": { enabled: false, slots: ["09:00", "10:00"] },
    "1": { enabled: true, slots: ["09:00", "09:45", "14:00"] },
    "6": { enabled: true, slots: ["10:00"] },
  };

  const rules = legacyWeeklyScheduleToRules(schedule, "BOTH", 45);
  // Monday: 09:00+45m=09:45 and 09:45+45m=10:30 merge into 09:00-10:30; 14:00 stays 14:00-14:45.
  // Saturday: 10:00-10:45.
  // 3 ranges * 2 modalities (IN_PERSON, ONLINE) = 6 rules.
  assert.equal(rules.length, 6);
  assert.equal(validateNoOverlappingRules(rules).valid, true);

  const mondayInPerson = rules.filter((r) => r.weekday === 1 && r.modality === "IN_PERSON");
  assert.deepEqual(
    mondayInPerson.map((r) => [r.startMinute, r.endMinute]),
    [
      [540, 630],
      [840, 885],
    ],
  );

  // Round-trip back to legacy weekly schedule preserves exact slots
  const legacyAgain = rulesToLegacyWeeklySchedule(
    rules.map((r) => ({ ...r, active: true })),
    "IMMEDIATE_FULL_TIME",
  );
  assert.deepEqual(legacyAgain["0"], { enabled: false, slots: [] });
  assert.deepEqual(legacyAgain["1"], { enabled: true, slots: ["09:00", "09:45", "14:00"] });
  assert.deepEqual(legacyAgain["6"], { enabled: true, slots: ["10:00"] });
});

test("legacyWeeklyScheduleToRules respects ONLINE_ONLY and IN_PERSON_ONLY", () => {
  const schedule = { "2": { enabled: true, slots: ["09:00"] } };
  const onlineOnly = legacyWeeklyScheduleToRules(schedule, "ONLINE_ONLY", 60);
  assert.equal(onlineOnly.length, 1);
  assert.equal(onlineOnly[0].modality, "ONLINE");

  const inPersonOnly = legacyWeeklyScheduleToRules(schedule, "IN_PERSON_ONLY", 60);
  assert.equal(inPersonOnly.length, 1);
  assert.equal(inPersonOnly[0].modality, "IN_PERSON");
});

test("validateNoOverlappingRules catches overlaps for same weekday+modality and allows adjacent or cross-modality", () => {
  const overlap = validateNoOverlappingRules([
    { weekday: 1, modality: "IN_PERSON", startMinute: 540, endMinute: 720 },
    { weekday: 1, modality: "IN_PERSON", startMinute: 700, endMinute: 800 },
  ]);
  assert.deepEqual(overlap, { valid: false, weekday: 1, modality: "IN_PERSON" });

  const adjacent = validateNoOverlappingRules([
    { weekday: 1, modality: "IN_PERSON", startMinute: 540, endMinute: 720 },
    { weekday: 1, modality: "IN_PERSON", startMinute: 720, endMinute: 840 },
    { weekday: 1, modality: "ONLINE", startMinute: 540, endMinute: 720 },
  ]);
  assert.equal(adjacent.valid, true);
});

test("computeFreeSlotsFromData subtracts exceptions, bookings, and past slots in DST-free Africa/Tunis", () => {
  // 2026-12-16 is a Wednesday (weekday 3).
  // 09:15 UTC = 10:15 in Africa/Tunis (UTC+1, no DST).
  const nowWinter = new Date("2026-12-16T09:15:00Z");
  assert.deepEqual(getTunisNowParts(nowWinter), {
    dateIso: "2026-12-16",
    minutesSinceMidnight: 10 * 60 + 15,
    weekday: 3,
  });

  // Summer date: 2026-07-15T09:15:00Z is ALSO 10:15 in Africa/Tunis (DST-free).
  assert.equal(getTunisNowParts(new Date("2026-07-15T09:15:00Z")).minutesSinceMidnight, 10 * 60 + 15);

  const rules = [
    // Wednesday (3): 09:00-12:00 in-person (45m slots -> 09:00, 09:45, 10:30, 11:15)
    { weekday: 3, startMinute: 540, endMinute: 720, slotMinutes: 45, modality: "IN_PERSON" as const, active: true },
    // Thursday (4): 09:00-12:00 in-person + online
    { weekday: 4, startMinute: 540, endMinute: 720, slotMinutes: 45, modality: "IN_PERSON" as const, active: true },
    { weekday: 4, startMinute: 540, endMinute: 720, slotMinutes: 45, modality: "ONLINE" as const, active: true },
    // Friday (5): 23:00-24:00 day boundary (60m slot -> 23:00)
    { weekday: 5, startMinute: 23 * 60, endMinute: 24 * 60, slotMinutes: 60, modality: "ONLINE" as const, active: true },
  ];

  const exceptions = [
    // Thursday partial block 09:30-10:30 for all modalities -> removes 09:00 (09:00-09:45 overlaps 09:30) and 09:45 (09:45-10:30)
    {
      startDate: "2026-12-17",
      endDate: "2026-12-17",
      allDay: false,
      startMinute: 9 * 60 + 30,
      endMinute: 10 * 60 + 30,
      reason: "UNAVAILABLE" as const,
      modality: null,
    },
    // Sunday 2026-12-20 EXTRA opening 10:00-11:30 ONLINE
    {
      startDate: "2026-12-20",
      endDate: "2026-12-20",
      allDay: false,
      startMinute: 10 * 60,
      endMinute: 11 * 60 + 30,
      reason: "EXTRA" as const,
      modality: "ONLINE" as const,
    },
    // Monday 2026-12-21 HOLIDAY all day
    {
      startDate: "2026-12-21",
      endDate: "2026-12-21",
      allDay: true,
      startMinute: null,
      endMinute: null,
      reason: "HOLIDAY" as const,
      modality: null,
    },
  ];

  const bookings = [
    // Confirmed booking on Thursday 10:30 blocks BOTH in-person and online at 10:30
    { requestedDate: "2026-12-17", requestedTimeSlot: "10:30 (45m)", status: "CONFIRMED" },
    // Declined booking on Thursday 11:15 does NOT block
    { requestedDate: "2026-12-17", requestedTimeSlot: "11:15 (45m)", status: "DECLINED" },
  ];

  const slots = computeFreeSlotsFromData({
    from: "2026-12-15", // yesterday -> clipped to today 2026-12-16
    to: "2026-12-21",
    rules,
    exceptions,
    bookings,
    defaultSlotMinutes: 45,
    now: nowWinter,
  });

  // Wed 2026-12-16: 09:00 and 09:45 are past (now is 10:15 Tunis); 10:30 and 11:15 remain.
  assert.deepEqual(
    slots.filter((s) => s.date === "2026-12-16").map((s) => s.startTime),
    ["10:30", "11:15"],
  );

  // Thu 2026-12-17: 09:00 and 09:45 blocked by exception, 10:30 blocked by CONFIRMED booking -> only 11:15 remains (IN_PERSON + ONLINE)
  assert.deepEqual(
    slots.filter((s) => s.date === "2026-12-17").map((s) => `${s.startTime}:${s.modality}`),
    ["11:15:IN_PERSON", "11:15:ONLINE"],
  );

  // Fri 2026-12-18: day boundary 23:00-24:00 emits 23:00 and ends cleanly at 24:00
  const fri = slots.filter((s) => s.date === "2026-12-18");
  assert.equal(fri.length, 1);
  assert.equal(fri[0].startAtIso, "2026-12-18T23:00:00+01:00");
  assert.equal(fri[0].endAtIso, "2026-12-19T00:00:00+01:00" === fri[0].endAtIso ? "2026-12-19T00:00:00+01:00" : "2026-12-18T24:00:00+01:00");
  assert.equal(fri[0].endTime, "24:00");

  // Sun 2026-12-20: EXTRA window 10:00-11:30 at 45m -> 10:00 and 10:45 ONLINE
  assert.deepEqual(
    slots.filter((s) => s.date === "2026-12-20").map((s) => `${s.startTime}:${s.modality}`),
    ["10:00:ONLINE", "10:45:ONLINE"],
  );

  // UNAVAILABLE global status returns []
  assert.deepEqual(
    computeFreeSlotsFromData({
      from: "2026-12-16",
      to: "2026-12-20",
      rules,
      exceptions,
      bookings,
      availabilityStatusLabel: "UNAVAILABLE",
      now: nowWinter,
    }),
    [],
  );
});

test("Zod schemas enforce strict fields, FR/AR updates, and availability bounds", () => {
  const validSelf = practitionerSelfUpdateSchema.safeParse({
    cityFr: "Tunis",
    cityAr: "تونس",
    bioFr: "Orthophoniste spécialisée.",
    bioAr: "أخصائية تقويم نطق.",
    languages: ["fr", "ar"],
    subSpecialties: ["TSA", "Dyslexie"],
  });
  assert.equal(validSelf.success, true);

  // Self schema must reject admin-only fields and unknown keys (.strict())
  assert.equal(practitionerSelfUpdateSchema.safeParse({ certified: true }).success, false);
  assert.equal(practitionerSelfUpdateSchema.safeParse({ visible: true }).success, false);
  assert.equal(practitionerSelfUpdateSchema.safeParse({ unknownField: "x" }).success, false);

  // Admin schema accepts certified/visible
  assert.equal(practitionerAdminUpdateSchema.safeParse({ certified: true, visible: false }).success, true);

  // Rule validation rejects end <= start, range < slotMinutes, and bad timezone
  assert.equal(
    availabilityRuleInputSchema.safeParse({
      weekday: 1,
      startMinute: 600,
      endMinute: 540,
      slotMinutes: 45,
      modality: "IN_PERSON",
    }).success,
    false,
  );
  assert.equal(
    availabilityRuleInputSchema.safeParse({
      weekday: 1,
      startMinute: 600,
      endMinute: 630,
      slotMinutes: 45,
      modality: "IN_PERSON",
    }).success,
    false,
  );
  assert.equal(
    availabilityRuleInputSchema.safeParse({
      weekday: 1,
      startMinute: 540,
      endMinute: 720,
      slotMinutes: 45,
      modality: "SCHOOL",
      timezone: "Europe/Paris",
    }).success,
    false,
  );

  // Exception validation
  assert.equal(
    availabilityExceptionInputSchema.safeParse({
      startDate: "2026-12-25",
      endDate: "2026-12-20",
      allDay: true,
      reason: "HOLIDAY",
    }).success,
    false,
  );
  assert.equal(
    availabilityExceptionInputSchema.safeParse({
      startDate: "2026-12-20",
      endDate: "2026-12-20",
      allDay: false,
      startMinute: null,
      endMinute: null,
      reason: "UNAVAILABLE",
    }).success,
    false,
  );
  assert.equal(
    availabilityUpdateSchema.safeParse({
      availabilityStatusLabel: "WEEKDAYS",
      acceptedModalities: "BOTH",
      rules: [],
    }).success,
    true,
  );
});
