import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  accessibleParentLinkVerificationStatuses,
  canAccessExistingChildData,
  canGrantNewChildDataAccess,
  isAccessibleParentLinkVerificationStatus,
  isVerifiedParentLinkVerificationStatus,
  legacyPreservedParentLinkVerificationStatuses,
  verifiedParentLinkVerificationStatuses,
} from "../../src/modules/relationships/domain/permissions";

test("verified vs legacy verification-status policy helpers are exact and mutually consistent", () => {
  assert.deepEqual([...verifiedParentLinkVerificationStatuses], [
    "VERIFIED_NEW_CHILD",
    "VERIFIED_BY_STUDENT",
    "VERIFIED_BY_ADMIN",
  ]);
  assert.deepEqual([...legacyPreservedParentLinkVerificationStatuses], ["LEGACY_UNREVIEWED"]);
  assert.deepEqual([...accessibleParentLinkVerificationStatuses], [
    "VERIFIED_NEW_CHILD",
    "VERIFIED_BY_STUDENT",
    "VERIFIED_BY_ADMIN",
    "LEGACY_UNREVIEWED",
  ]);

  for (const status of verifiedParentLinkVerificationStatuses) {
    assert.equal(isVerifiedParentLinkVerificationStatus(status), true);
    assert.equal(isAccessibleParentLinkVerificationStatus(status), true);
    assert.equal(canAccessExistingChildData({ status: "ACTIVE", verificationStatus: status }), true);
    assert.equal(canGrantNewChildDataAccess({ status: "ACTIVE", verificationStatus: status }), true);
    assert.equal(canAccessExistingChildData({ status: "PENDING", verificationStatus: status }), false);
    assert.equal(canGrantNewChildDataAccess({ status: "REVOKED", verificationStatus: status }), false);
  }

  // Legacy links retain existing child-data access, never new-access grants
  assert.equal(isVerifiedParentLinkVerificationStatus("LEGACY_UNREVIEWED"), false);
  assert.equal(isAccessibleParentLinkVerificationStatus("LEGACY_UNREVIEWED"), true);
  assert.equal(canAccessExistingChildData({ status: "ACTIVE", verificationStatus: "LEGACY_UNREVIEWED" }), true);
  assert.equal(canGrantNewChildDataAccess({ status: "ACTIVE", verificationStatus: "LEGACY_UNREVIEWED" }), false);

  for (const blocked of [
    "PENDING_APPROVAL",
    "PENDING_ADMIN_REVIEW",
    "EXPIRED",
    "DECLINED",
    "CANCELLED",
    "REVOKED",
  ] as const) {
    assert.equal(isVerifiedParentLinkVerificationStatus(blocked), false);
    assert.equal(isAccessibleParentLinkVerificationStatus(blocked), false);
    assert.equal(canAccessExistingChildData({ status: "ACTIVE", verificationStatus: blocked }), false);
    assert.equal(canGrantNewChildDataAccess({ status: "ACTIVE", verificationStatus: blocked }), false);
  }
});

test("schema default and migration 0063 harden verificationStatus without auto-granting legacy access", async () => {
  const schema = await readFile("src/server/db/schema.ts", "utf8");
  assert.equal(
    schema.includes('.default("PENDING_APPROVAL")'),
    true,
    "parentStudentLink.verificationStatus must default to PENDING_APPROVAL",
  );
  assert.equal(schema.includes("parent_student_link_active_verification_check"), true);
  assert.equal(schema.includes("parent_student_link_verified_timestamp_check"), true);

  const migration = await readFile("drizzle/0063_family_link_verified_access_policy.sql", "utf8");
  assert.equal(migration.includes("SET DEFAULT 'PENDING_APPROVAL'"), true);
  assert.equal(migration.includes("parent_student_link_active_verification_check"), true);
  assert.equal(migration.includes("parent_student_link_verified_timestamp_check"), true);
  const migration64 = await readFile("drizzle/0064_care_relationship_verified_policy.sql", "utf8");
  assert.equal(migration64.includes("requires_verified_parent"), true);
  assert.equal(migration64.includes("WHERE \"status\" = 'PENDING'"), true);
  assert.equal(migration64.includes("_anei_rollback_0064_care_classification"), true);
  assert.equal(migration64.includes("WHERE NOT EXISTS"), true);
  assert.equal(migration64.includes("v_saved_cutoff"), false);
  assert.equal(migration64.includes("CANCELLED"), true);

  const rollback64 = await readFile(
    "drizzle/rollbacks/0064_care_relationship_verified_policy.down.sql",
    "utf8",
  );
  assert.equal(rollback64.includes("_anei_rollback_0064_care_classification"), true);
});

test("new child-data access entrypoints require verified family links and active PARENT persona", async () => {
  const careRequestSvc = await readFile("src/server/services/care-relationships.ts", "utf8");
  assert.equal(careRequestSvc.includes("verifiedParentLinkVerificationStatuses"), true);
  assert.equal(careRequestSvc.includes('"verification_required"'), true);
  assert.equal(careRequestSvc.includes('"authorization_invalidated"'), true);
  assert.equal(careRequestSvc.includes("eq(specialistStudentAssignment.status, \"PENDING\")"), true);

  const careRequestRoute = await readFile("src/app/api/care/relationships/request/route.ts", "utf8");
  assert.equal(careRequestRoute.includes("VERIFIED_FAMILY_LINK_REQUIRED"), true);

  const careAcceptRoute = await readFile("src/app/api/care/relationships/[id]/accept/route.ts", "utf8");
  assert.equal(careAcceptRoute.includes("REQUEST_AUTHORIZATION_REVOKED"), true);

  const aiReadTools = await readFile("src/server/tools/definitions/read-expansion.ts", "utf8");
  assert.equal(aiReadTools.includes("canParentAccessStudentWithVerifiedLink("), true);
  assert.equal(aiReadTools.includes("hasVerifiedParentLink("), false);
  assert.equal(aiReadTools.includes("hasActiveParentLink("), false);
});

test("Phase 03 migration 0065 and queries enforce separate appointment ownership (student_user_id) and verified family gating", async () => {
  const migration65 = await readFile("drizzle/0065_family_child_data_verified_policy.sql", "utf8");
  assert.equal(migration65.includes('"avs_student_assignment"'), true);
  assert.equal(migration65.includes('"appointment"'), true);
  assert.equal(migration65.includes('"student_user_id"'), true);
  assert.equal(migration65.includes('"appointment_student_ownership_check"'), true);
  assert.equal(migration65.includes('_anei_rollback_0065_avs_classification'), true);
  assert.equal(migration65.includes('_anei_rollback_0065_appt_classification'), true);
  assert.equal(migration65.includes("WHERE NOT EXISTS"), true);

  const rollback65 = await readFile(
    "drizzle/rollbacks/0065_family_child_data_verified_policy.down.sql",
    "utf8",
  );
  assert.equal(rollback65.includes("_anei_rollback_0065_avs_classification"), true);
  assert.equal(rollback65.includes("_anei_rollback_0065_appt_classification"), true);
  assert.equal(rollback65.includes("student_user_id"), true);

  const appointmentsQuery = await readFile("src/server/queries/appointments.ts", "utf8");
  assert.equal(appointmentsQuery.includes("eq(appointment.requiresVerifiedParent, false)"), true);
  assert.equal(appointmentsQuery.includes("eq(appointment.studentUserId, studentUserId)"), true);
  assert.equal(appointmentsQuery.includes("getNextAppointmentForParentStudent"), true);

  const careTeamQuery = await readFile("src/server/queries/care-notes-documents.ts", "utf8");
  assert.equal(careTeamQuery.includes("eq(avsStudentAssignment.requiresVerifiedParent, false)"), true);
  assert.equal(careTeamQuery.includes("eq(appointment.requiresVerifiedParent, false)"), true);
  assert.equal(careTeamQuery.includes("eq(appointment.studentUserId, studentId)"), true);

  const accountQuery = await readFile("src/server/queries/account.ts", "utf8");
  assert.equal(accountQuery.includes("eq(appointment.studentUserId, userId)"), true);

  const crmSvc = await readFile("src/server/services/crm.ts", "utf8");
  assert.equal(crmSvc.includes("const isFirstAssociation = existing.linkedUserId === null"), true);
  assert.equal(crmSvc.includes("studentUserId: linkedUserId"), true);

  const inviteSvc = await readFile("src/server/services/account-invitations.ts", "utf8");
  assert.equal(inviteSvc.includes("studentUserId: claimantUserId"), true);

  const parentPage = await readFile("src/app/[locale]/(site)/parent/page.tsx", "utf8");
  assert.equal(parentPage.includes("includeVerifiedOnly: isVerifiedParentLinkVerificationStatus"), true);
});

