import test from "node:test";
import assert from "node:assert/strict";
import {
  APPLICATION_STATUSES,
  PRACTITIONER_LEVEL_LABELS,
  getPractitionerLevelLabel,
  type ApplicationStatus,
  type RenewalReminderStep,
} from "../../src/server/practitioner-applications/constants";
import {
  ALLOWED_APPLICATION_TRANSITIONS,
  addOneYearUtc,
  canTransitionApplicationStatus,
  computeReapplyEligibleAt,
  evaluateApplicationSubmissionEligibility,
  evaluateRenewalCycle,
  evaluateStepAdvancePreconditions,
  isOpenApplicationStatus,
  sniffApplicationDocumentMime,
} from "../../src/server/practitioner-applications/state-machine";

test("state machine validates every allowed and forbidden status transition", () => {
  for (const from of APPLICATION_STATUSES) {
    const allowed = new Set<ApplicationStatus>(ALLOWED_APPLICATION_TRANSITIONS[from]);
    for (const to of APPLICATION_STATUSES) {
      assert.equal(
        canTransitionApplicationStatus(from, to),
        allowed.has(to),
        `Transition ${from} -> ${to} mismatch`,
      );
    }
  }

  // Terminal states cannot transition anywhere
  for (const terminal of ["APPROVED", "REJECTED", "WITHDRAWN"] as const) {
    assert.equal(isOpenApplicationStatus(terminal), false);
    for (const to of APPLICATION_STATUSES) {
      assert.equal(canTransitionApplicationStatus(terminal, to), false);
    }
  }

  // Specific critical invariants
  assert.equal(canTransitionApplicationStatus("DRAFT", "APPROVED"), false);
  assert.equal(canTransitionApplicationStatus("SUBMITTED", "APPROVED"), false);
  assert.equal(canTransitionApplicationStatus("DOCUMENTS_REVIEW", "INTERVIEW"), false);
  assert.equal(canTransitionApplicationStatus("EXAM", "DECISION"), false);
  assert.equal(canTransitionApplicationStatus("DECISION", "APPROVED"), true);
  assert.equal(canTransitionApplicationStatus("DECISION", "REJECTED"), true);
});

test("submission eligibility enforces TRACK eligibility, EQUIVALENCE diploma requirement, and 30-day rejection cooldown", () => {
  const now = new Date("2026-12-16T12:00:00Z");

  // TRACK path requires eligible=true
  assert.deepEqual(
    evaluateApplicationSubmissionEligibility({
      path: "TRACK",
      trackEligible: false,
      hasDiplomaDocument: true,
      now,
    }),
    { ok: false, reason: "TRACK_NOT_COMPLETED" },
  );
  assert.deepEqual(
    evaluateApplicationSubmissionEligibility({
      path: "TRACK",
      trackEligible: true,
      hasDiplomaDocument: false,
      now,
    }),
    { ok: true },
  );

  // EQUIVALENCE path skips track but requires DIPLOMA document
  assert.deepEqual(
    evaluateApplicationSubmissionEligibility({
      path: "EQUIVALENCE",
      trackEligible: false,
      hasDiplomaDocument: false,
      now,
    }),
    { ok: false, reason: "DIPLOMA_DOCUMENT_REQUIRED" },
  );
  assert.deepEqual(
    evaluateApplicationSubmissionEligibility({
      path: "EQUIVALENCE",
      trackEligible: false,
      hasDiplomaDocument: true,
      now,
    }),
    { ok: true },
  );

  // 30-day rejection cooldown blocks both paths
  const cooldownEnd = computeReapplyEligibleAt(new Date("2026-12-01T00:00:00Z"));
  assert.equal(cooldownEnd.toISOString(), "2026-12-31T00:00:00.000Z");
  const blocked = evaluateApplicationSubmissionEligibility({
    path: "EQUIVALENCE",
    trackEligible: true,
    hasDiplomaDocument: true,
    latestRejectedReapplyAt: cooldownEnd,
    now,
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.reason, "REAPPLY_COOLDOWN");
});

test("step advance preconditions require accepted documents, passed exam, and passed interview", () => {
  assert.deepEqual(
    evaluateStepAdvancePreconditions({
      from: "DOCUMENTS_REVIEW",
      to: "EXAM",
      path: "EQUIVALENCE",
      documentsStatus: "IN_REVIEW",
      acceptedDocumentsCount: 1,
      hasAcceptedDiploma: true,
      hasPendingOrRejectedActiveDocs: true,
      examStatus: "NOT_STARTED",
      interviewStatus: "NOT_SCHEDULED",
    }),
    { ok: false, reason: "UNRESOLVED_DOCUMENTS" },
  );

  assert.deepEqual(
    evaluateStepAdvancePreconditions({
      from: "DOCUMENTS_REVIEW",
      to: "EXAM",
      path: "EQUIVALENCE",
      documentsStatus: "ACCEPTED",
      acceptedDocumentsCount: 1,
      hasAcceptedDiploma: false,
      hasPendingOrRejectedActiveDocs: false,
      examStatus: "NOT_STARTED",
      interviewStatus: "NOT_SCHEDULED",
    }),
    { ok: false, reason: "DIPLOMA_NOT_ACCEPTED" },
  );

  assert.deepEqual(
    evaluateStepAdvancePreconditions({
      from: "EXAM",
      to: "INTERVIEW",
      path: "EQUIVALENCE",
      documentsStatus: "ACCEPTED",
      acceptedDocumentsCount: 1,
      hasAcceptedDiploma: true,
      hasPendingOrRejectedActiveDocs: false,
      examStatus: "ASSIGNED",
      interviewStatus: "NOT_SCHEDULED",
    }),
    { ok: false, reason: "EXAM_NOT_PASSED" },
  );

  assert.deepEqual(
    evaluateStepAdvancePreconditions({
      from: "INTERVIEW",
      to: "DECISION",
      path: "EQUIVALENCE",
      documentsStatus: "ACCEPTED",
      acceptedDocumentsCount: 1,
      hasAcceptedDiploma: true,
      hasPendingOrRejectedActiveDocs: false,
      examStatus: "PASSED",
      interviewStatus: "SCHEDULED",
    }),
    { ok: false, reason: "INTERVIEW_NOT_PASSED" },
  );

  assert.deepEqual(
    evaluateStepAdvancePreconditions({
      from: "DECISION",
      to: "APPROVED",
      path: "EQUIVALENCE",
      documentsStatus: "ACCEPTED",
      acceptedDocumentsCount: 1,
      hasAcceptedDiploma: true,
      hasPendingOrRejectedActiveDocs: false,
      examStatus: "PASSED",
      interviewStatus: "PASSED",
    }),
    { ok: true },
  );
});

test("MIME sniffer accepts only real PDF/JPEG/PNG magic bytes and rejects spoofed payloads", () => {
  assert.equal(sniffApplicationDocumentMime(Buffer.from("%PDF-1.4\n1 0 obj")), "application/pdf");
  assert.equal(sniffApplicationDocumentMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00])), "image/jpeg");
  assert.equal(
    sniffApplicationDocumentMime(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    "image/png",
  );
  assert.equal(sniffApplicationDocumentMime(Buffer.from("<svg><script>alert(1)</script></svg>")), null);
  assert.equal(sniffApplicationDocumentMime(Buffer.from("<html>hello</html>")), null);
  assert.equal(sniffApplicationDocumentMime(Uint8Array.from([0x00, 0x01])), null);
});

test("renewal date math handles leap years and reminder de-duplication across 30/7/0 days and expired B3", () => {
  // Leap year Feb 29 -> next year Feb 28
  const leap = new Date("2024-02-29T10:00:00Z");
  assert.equal(addOneYearUtc(leap).toISOString(), "2025-02-28T10:00:00.000Z");

  const due = new Date("2027-01-15T12:00:00Z");

  // 30-day window
  const eval30 = evaluateRenewalCycle({
    now: new Date("2026-12-16T12:00:00Z"),
    renewalDueAt: due,
    b3ExpiresAt: new Date("2027-02-01T00:00:00Z"),
    currentStatus: "ACTIVE",
    sentSteps: new Set(),
  });
  assert.equal(eval30.nextStatus, "ACTIVE");
  assert.equal(eval30.isDueWithin30Days, true);
  assert.deepEqual(eval30.stepsToSend, ["DAYS_30"]);

  // Already sent DAYS_30 -> never twice for same step
  const eval30Dup = evaluateRenewalCycle({
    now: new Date("2026-12-20T12:00:00Z"),
    renewalDueAt: due,
    b3ExpiresAt: new Date("2027-02-01T00:00:00Z"),
    currentStatus: "ACTIVE",
    sentSteps: new Set<RenewalReminderStep>(["DAYS_30"]),
  });
  assert.deepEqual(eval30Dup.stepsToSend, []);

  // 7-day window
  const eval7 = evaluateRenewalCycle({
    now: new Date("2027-01-08T12:00:00Z"),
    renewalDueAt: due,
    b3ExpiresAt: new Date("2027-02-01T00:00:00Z"),
    currentStatus: "ACTIVE",
    sentSteps: new Set<RenewalReminderStep>(["DAYS_30"]),
  });
  assert.equal(eval7.nextStatus, "ACTIVE");
  assert.deepEqual(eval7.stepsToSend, ["DAYS_7"]);

  // 0-day / expired -> RENEWAL_DUE (never auto-SUSPENDED)
  const eval0 = evaluateRenewalCycle({
    now: new Date("2027-01-15T13:00:00Z"),
    renewalDueAt: due,
    b3ExpiresAt: new Date("2027-02-01T00:00:00Z"),
    currentStatus: "ACTIVE",
    sentSteps: new Set<RenewalReminderStep>(["DAYS_30", "DAYS_7"]),
  });
  assert.equal(eval0.nextStatus, "RENEWAL_DUE");
  assert.deepEqual(eval0.stepsToSend, ["DAYS_0"]);

  // Expired B3 while renewalDueAt is still in the future -> RENEWAL_DUE + B3_EXPIRED
  const evalB3 = evaluateRenewalCycle({
    now: new Date("2026-11-01T12:00:00Z"),
    renewalDueAt: due,
    b3ExpiresAt: new Date("2026-10-31T12:00:00Z"),
    currentStatus: "ACTIVE",
    sentSteps: new Set(),
  });
  assert.equal(evalB3.nextStatus, "RENEWAL_DUE");
  assert.equal(evalB3.isB3Expired, true);
  assert.deepEqual(evalB3.stepsToSend, ["B3_EXPIRED"]);

  // SUSPENDED approvals remain SUSPENDED with no reminders
  const evalSusp = evaluateRenewalCycle({
    now: new Date("2027-01-20T12:00:00Z"),
    renewalDueAt: due,
    b3ExpiresAt: new Date("2026-10-31T12:00:00Z"),
    currentStatus: "SUSPENDED",
    sentSteps: new Set(),
  });
  assert.equal(evalSusp.nextStatus, "SUSPENDED");
  assert.deepEqual(evalSusp.stepsToSend, []);
});

test("practitioner level labels expose FR/AR/EN defaults", () => {
  assert.equal(PRACTITIONER_LEVEL_LABELS[1].fr, "Niveau 1 · Junior");
  assert.equal(PRACTITIONER_LEVEL_LABELS[2].fr, "Niveau 2 · Confirmé");
  assert.equal(PRACTITIONER_LEVEL_LABELS[3].fr, "Niveau 3 · Expert");
  assert.equal(getPractitionerLevelLabel(2, "ar"), "المستوى 2 · مؤكد");
  assert.equal(getPractitionerLevelLabel(99, "fr"), null);
});
