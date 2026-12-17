import test from "node:test";
import assert from "node:assert/strict";
import {
  BLOCKING_BOOKING_STATUSES,
  PRACTITIONER_PENDING_BOOKING_STATUSES,
  isPractitionerPendingBookingStatus,
} from "../../src/server/practitioners/availability-math";
import {
  avsProfilePatchSchema,
  normalizeAvsProfileEmail,
} from "../../src/server/practitioners/avs-profile-schema";
import {
  localizeNotificationHref,
  localizeNotificationTitle,
} from "../../src/lib/notification-i18n";

const VALID_BASE_AVS_PROFILE = {
  cityFr: "Tunis",
  cityAr: "تونس",
  governorateFr: "Tunis",
  governorateAr: "تونس",
  specialtyFr: "Accompagnement scolaire spécialisé",
  specialtyAr: "مرافقة مدرسية مختصة",
  availabilityFr: "Disponible immédiatement",
  availabilityAr: "متاح فورًا",
};

test("PRACTITIONER_PENDING_BOOKING_STATUSES treats AWAITING_PRACTITIONER_CONFIRMATION and PENDING as pending", () => {
  assert.deepEqual(PRACTITIONER_PENDING_BOOKING_STATUSES, [
    "AWAITING_PRACTITIONER_CONFIRMATION",
    "PENDING",
  ]);
  assert.equal(isPractitionerPendingBookingStatus("AWAITING_PRACTITIONER_CONFIRMATION"), true);
  assert.equal(isPractitionerPendingBookingStatus("PENDING"), true);
});

test("PRACTITIONER_PENDING_BOOKING_STATUSES excludes AWAITING_PAYMENT and terminal statuses", () => {
  assert.equal(BLOCKING_BOOKING_STATUSES.includes("AWAITING_PAYMENT"), true);
  assert.equal(isPractitionerPendingBookingStatus("AWAITING_PAYMENT"), false);
  assert.equal(isPractitionerPendingBookingStatus("CONFIRMED"), false);
  assert.equal(isPractitionerPendingBookingStatus("DECLINED"), false);
  assert.equal(isPractitionerPendingBookingStatus("COMPLETED"), false);
  assert.equal(isPractitionerPendingBookingStatus("CANCELLED"), false);
});

test("avsProfilePatchSchema accepts empty string email and maps it to undefined (no change)", () => {
  const withEmpty = avsProfilePatchSchema.safeParse({
    ...VALID_BASE_AVS_PROFILE,
    email: "",
  });
  assert.equal(withEmpty.success, true);
  if (withEmpty.success) {
    assert.equal(normalizeAvsProfileEmail(withEmpty.data.email), undefined);
  }

  const withUndefined = avsProfilePatchSchema.safeParse({
    ...VALID_BASE_AVS_PROFILE,
  });
  assert.equal(withUndefined.success, true);
  if (withUndefined.success) {
    assert.equal(normalizeAvsProfileEmail(withUndefined.data.email), undefined);
  }
});

test("avsProfilePatchSchema trims valid email and rejects invalid non-empty email", () => {
  const withValid = avsProfilePatchSchema.safeParse({
    ...VALID_BASE_AVS_PROFILE,
    email: "  avs.contact@anei.tn  ",
  });
  assert.equal(withValid.success, true);
  if (withValid.success) {
    assert.equal(normalizeAvsProfileEmail(withValid.data.email), "avs.contact@anei.tn");
  }

  const withInvalid = avsProfilePatchSchema.safeParse({
    ...VALID_BASE_AVS_PROFILE,
    email: "not-an-email",
  });
  assert.equal(withInvalid.success, false);

  const withWhitespaceOnly = avsProfilePatchSchema.safeParse({
    ...VALID_BASE_AVS_PROFILE,
    email: "   ",
  });
  assert.equal(withWhitespaceOnly.success, false);
});

test("localizeNotificationTitle maps known notification types to viewer locale and falls back for unknown types", () => {
  assert.equal(
    localizeNotificationTitle("booking_requested", "Nouvelle demande de rendez-vous", "ar"),
    "طلب موعد جديد",
  );
  assert.equal(
    localizeNotificationTitle("booking_requested", "طلب موعد جديد", "fr"),
    "Nouvelle demande de rendez-vous",
  );
  assert.equal(
    localizeNotificationTitle("booking_status", "Rendez-vous confirmé", "ar"),
    "تم تأكيد الموعد",
  );
  assert.equal(
    localizeNotificationTitle("booking_status", "Custom status update", "ar"),
    "تحديث بخصوص موعدك",
  );
  assert.equal(
    localizeNotificationTitle("unknown_custom_type", "Stored custom title", "ar"),
    "Stored custom title",
  );
  assert.equal(localizeNotificationHref("/fr/avs/espace", "ar"), "/ar/avs/espace");
  assert.equal(localizeNotificationHref("/ar/mes-rendez-vous", "fr"), "/fr/mes-rendez-vous");
});
