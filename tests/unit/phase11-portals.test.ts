import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  personas,
  requireOrganizationAccessCheck,
  requireOrgMembershipCheck,
  requirePersonaCheck,
  resolveOrganizationShellProfileHref,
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

test("requireOrganizationAccessCheck authorizes active org membership without requiring ORGANIZATION persona", () => {
  assert.deepEqual(requireOrganizationAccessCheck(1, []), {
    allowed: true,
    hasOrganizationPersona: false,
  });

  assert.deepEqual(
    requireOrganizationAccessCheck(1, [{ persona: "STUDENT", status: "ACTIVE", isPrimary: true }]),
    { allowed: true, hasOrganizationPersona: false },
  );

  assert.deepEqual(
    requireOrganizationAccessCheck(1, [{ persona: "TEACHER", status: "ACTIVE", isPrimary: true }]),
    { allowed: true, hasOrganizationPersona: false },
  );

  assert.deepEqual(
    requireOrganizationAccessCheck(0, [{ persona: "ORGANIZATION", status: "ACTIVE", isPrimary: true }]),
    { allowed: true, hasOrganizationPersona: true },
  );

  assert.deepEqual(
    requireOrganizationAccessCheck(0, [{ persona: "ORGANIZATION", status: "PENDING_REVIEW", isPrimary: true }]),
    { allowed: false, reason: "pending_review", redirectPath: "/pending-review" },
  );

  assert.deepEqual(
    requireOrganizationAccessCheck(0, [{ persona: "TEACHER", status: "ACTIVE", isPrimary: true }]),
    { allowed: false, reason: "missing_membership", redirectPath: "/teacher" },
  );

  assert.deepEqual(requireOrganizationAccessCheck(0, []), {
    allowed: false,
    reason: "missing_membership",
    redirectPath: "/dashboard",
  });
});

test("resolveOrganizationShellProfileHref never points membership-only users to persona-only /organization/profil", () => {
  assert.equal(resolveOrganizationShellProfileHref("fr", []), "/fr/dashboard/profil");
  assert.equal(
    resolveOrganizationShellProfileHref("ar", [{ persona: "STUDENT", status: "ACTIVE", isPrimary: true }]),
    "/ar/dashboard/profil",
  );
  assert.equal(
    resolveOrganizationShellProfileHref("fr", [{ persona: "TEACHER", status: "ACTIVE", isPrimary: true }]),
    "/fr/teacher/profil",
  );
  assert.equal(
    resolveOrganizationShellProfileHref("fr", [{ persona: "TEACHER", status: "PENDING_REVIEW", isPrimary: true }]),
    undefined,
  );
  assert.equal(
    resolveOrganizationShellProfileHref("fr", [{ persona: "ORGANIZATION", status: "ACTIVE", isPrimary: true }]),
    "/fr/organization/profil",
  );
});

test("organization tenant routes enforce membership without ORGANIZATION persona prerequisite while personal portals stay persona-gated", () => {
  const orgFiles = [
    "src/app/[locale]/(site)/organization/layout.tsx",
    "src/app/[locale]/(site)/organization/page.tsx",
    "src/app/[locale]/(site)/organization/[orgId]/layout.tsx",
    "src/app/[locale]/(site)/organization/[orgId]/page.tsx",
    "src/app/[locale]/portal/organization/page.tsx",
    "src/app/[locale]/portal/organization/[orgId]/page.tsx",
  ];
  for (const file of orgFiles) {
    const src = readRepoFile(file);
    assert.equal(
      /require(?:Active)?Persona\s*\([^)]*"ORGANIZATION"/.test(src),
      false,
      `${file} must not gate org membership routes on ORGANIZATION persona`,
    );
  }

  for (const tenantFile of [
    "src/app/[locale]/(site)/organization/[orgId]/layout.tsx",
    "src/app/[locale]/(site)/organization/[orgId]/page.tsx",
    "src/app/[locale]/portal/organization/[orgId]/page.tsx",
  ]) {
    assert.match(readRepoFile(tenantFile), /requireOrgMembership\(locale,\s*orgId,\s*"VIEWER"\)/);
  }

  // Legacy persona-specific pages keep individual ORGANIZATION persona gates, unreachable without active persona
  assert.match(readRepoFile("src/app/[locale]/(site)/organization/partenariat/page.tsx"), /requireActivePersona\(locale,\s*"ORGANIZATION"\)/);
  assert.match(readRepoFile("src/app/[locale]/(site)/organization/profil/page.tsx"), /requireActivePersona\(locale,\s*"ORGANIZATION"\)/);

  // Personal portal entry points keep persona guards and repair specialist dead link
  const personalPortalEntries: Array<[string, RegExp]> = [
    ["src/app/[locale]/portal/student/page.tsx", /requirePersona\(locale,\s*"STUDENT"\)/],
    ["src/app/[locale]/portal/teacher/page.tsx", /requirePersona\(locale,\s*"TEACHER"\)/],
    ["src/app/[locale]/portal/avs/page.tsx", /requirePersona\(locale,\s*"AVS"\)/],
    ["src/app/[locale]/portal/parent/page.tsx", /requirePersona\(locale,\s*"PARENT"\)/],
    ["src/app/[locale]/portal/specialist/page.tsx", /requirePersona\(locale,\s*"SPECIALIST"\)/],
  ];
  for (const [file, guard] of personalPortalEntries) {
    const src = readRepoFile(file);
    assert.match(src, /export const dynamic = "force-dynamic"/);
    assert.match(src, guard);
  }

  assert.match(readRepoFile("src/app/[locale]/(site)/teacher/cohortes/page.tsx"), /getAssignedCohortsWithRosterForTeacher\(session\.user\.id\)/);
  assert.match(readRepoFile("src/app/[locale]/(site)/specialist/patients/page.tsx"), /requireActivePersona\(locale,\s*"SPECIALIST"\)/);
  assert.match(readRepoFile("src/server/services/care-relationships.ts"), /href:\s*"\/specialist\/patients"/);
  assert.match(readRepoFile("src/app/[locale]/(site)/layout.tsx"), /`\/\$\{locale\}\/portal`/);
});
