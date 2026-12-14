import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  personas,
  requireOrgMembershipCheck,
  requirePersonaCheck,
} from "../../src/modules/personas/domain/permissions";

const repoRoot = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(repoRoot, relPath), "utf8");
}

test("requirePersonaCheck grants access only when requested persona is ACTIVE and isolates other personas/statuses", () => {
  for (const persona of personas) {
    assert.deepEqual(requirePersonaCheck([{ persona, status: "ACTIVE", isPrimary: true }], persona), {
      allowed: true,
    });
  }

  assert.deepEqual(
    requirePersonaCheck([{ persona: "TEACHER", status: "ACTIVE", isPrimary: true }], "PARENT"),
    { allowed: false, reason: "missing_persona", redirectPath: "/teacher" },
  );

  assert.deepEqual(
    requirePersonaCheck([{ persona: "STUDENT", status: "ACTIVE", isPrimary: true }], "TEACHER"),
    { allowed: false, reason: "missing_persona", redirectPath: "/dashboard" },
  );

  assert.deepEqual(
    requirePersonaCheck([{ persona: "TEACHER", status: "PENDING_REVIEW", isPrimary: true }], "TEACHER"),
    { allowed: false, reason: "pending_review", redirectPath: "/pending-review" },
  );

  assert.deepEqual(
    requirePersonaCheck([{ persona: "SPECIALIST", status: "SUSPENDED", isPrimary: true }], "SPECIALIST"),
    { allowed: false, reason: "suspended", redirectPath: "/pending-review" },
  );

  assert.deepEqual(
    requirePersonaCheck([{ persona: "ORGANIZATION", status: "REJECTED", isPrimary: true }], "ORGANIZATION"),
    { allowed: false, reason: "rejected", redirectPath: "/pending-review" },
  );
});

test("requireOrgMembershipCheck requires ACTIVE organization, ACTIVE membership, and role hierarchy", () => {
  assert.equal(requireOrgMembershipCheck({ role: "OWNER", status: "ACTIVE" }, { status: "SUSPENDED" }, "VIEWER"), false);
  assert.equal(requireOrgMembershipCheck({ role: "OWNER", status: "REVOKED" }, { status: "ACTIVE" }, "VIEWER"), false);
  assert.equal(requireOrgMembershipCheck(null, { status: "ACTIVE" }, "VIEWER"), false);
  assert.equal(requireOrgMembershipCheck({ role: "BOGUS", status: "ACTIVE" }, { status: "ACTIVE" }, "VIEWER"), false);
  assert.equal(requireOrgMembershipCheck({ role: "VIEWER", status: "ACTIVE" }, { status: "ACTIVE" }, "STAFF"), false);
  assert.equal(requireOrgMembershipCheck({ role: "VIEWER", status: "ACTIVE" }, { status: "ACTIVE" }, "VIEWER"), true);
  assert.equal(requireOrgMembershipCheck({ role: "STAFF", status: "ACTIVE" }, { status: "ACTIVE" }, "VIEWER"), true);
  assert.equal(requireOrgMembershipCheck({ role: "MANAGER", status: "ACTIVE" }, { status: "ACTIVE" }, "STAFF"), true);
  assert.equal(requireOrgMembershipCheck({ role: "OWNER", status: "ACTIVE" }, { status: "ACTIVE" }, "MANAGER"), true);
});

test("Phase 11 routes enforce server-side persona and org guards and leave zero dead portal links", () => {
  const orgTenantLayout = readRepoFile("src/app/[locale]/(site)/organization/[orgId]/layout.tsx");
  const orgTenantPage = readRepoFile("src/app/[locale]/(site)/organization/[orgId]/page.tsx");
  assert.match(orgTenantLayout, /requireActivePersona\(locale,\s*"ORGANIZATION"\)/);
  assert.match(orgTenantLayout, /requireOrgMembership\(locale,\s*orgId,\s*"VIEWER"\)/);
  assert.match(orgTenantPage, /requireOrgMembership\(locale,\s*orgId,\s*"VIEWER"\)/);
  assert.match(orgTenantPage, /canSeeStaffViews\s*\?\s*getOrganizationMembersWithUsers/);
  assert.match(orgTenantPage, /canSeeStaffViews\s*\?\s*searchCrmContacts/);
  assert.match(orgTenantPage, /canSeeManagerViews\s*\?\s*listTeacherAssignments/);

  const teacherCohortsPage = readRepoFile("src/app/[locale]/(site)/teacher/cohortes/page.tsx");
  const teacherLayout = readRepoFile("src/app/[locale]/(site)/teacher/layout.tsx");
  assert.match(teacherCohortsPage, /requireActivePersona\(locale,\s*"TEACHER"\)/);
  assert.match(teacherCohortsPage, /getAssignedCohortsWithRosterForTeacher\(session\.user\.id\)/);
  assert.match(teacherLayout, /\/teacher\/cohortes/);

  const careService = readRepoFile("src/server/services/care-relationships.ts");
  const specialistPatientsPage = readRepoFile("src/app/[locale]/(site)/specialist/patients/page.tsx");
  const specialistLayout = readRepoFile("src/app/[locale]/(site)/specialist/layout.tsx");
  assert.match(careService, /href:\s*"\/specialist\/patients"/);
  assert.match(specialistPatientsPage, /requireActivePersona\(locale,\s*"SPECIALIST"\)/);
  assert.match(specialistLayout, /\/specialist\/patients/);

  const portalEntries: Array<[string, RegExp]> = [
    ["src/app/[locale]/portal/page.tsx", /requireUser\(locale,\s*`\/\$\{locale\}\/portal`\)/],
    ["src/app/[locale]/portal/student/page.tsx", /requirePersona\(locale,\s*"STUDENT"\)/],
    ["src/app/[locale]/portal/teacher/page.tsx", /requirePersona\(locale,\s*"TEACHER"\)/],
    ["src/app/[locale]/portal/avs/page.tsx", /requirePersona\(locale,\s*"AVS"\)/],
    ["src/app/[locale]/portal/parent/page.tsx", /requirePersona\(locale,\s*"PARENT"\)/],
    ["src/app/[locale]/portal/specialist/page.tsx", /requirePersona\(locale,\s*"SPECIALIST"\)/],
    ["src/app/[locale]/portal/organization/page.tsx", /requirePersona\(locale,\s*"ORGANIZATION"\)/],
    ["src/app/[locale]/portal/organization/[orgId]/page.tsx", /requireOrgMembership\(locale,\s*orgId,\s*"VIEWER"\)/],
  ];

  for (const [file, guardPattern] of portalEntries) {
    const src = readRepoFile(file);
    assert.match(src, /export const dynamic = "force-dynamic"/, `${file} must opt out of static caching`);
    assert.match(src, guardPattern, `${file} missing expected server auth guard`);
  }

  const siteLayout = readRepoFile("src/app/[locale]/(site)/layout.tsx");
  assert.match(siteLayout, /`\/\$\{locale\}\/portal`/);
});
