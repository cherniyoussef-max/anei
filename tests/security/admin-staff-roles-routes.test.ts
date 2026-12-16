import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {
  ADMIN_STAFF_ROLE_PERMISSIONS,
  SUPER_ADMIN_ONLY_PERMISSIONS,
  adminPermissions,
  adminStaffRoles,
  hasAdminPermission,
  hasAnyAdminPermission,
} from "@/modules/admin/domain/permissions";
import { canAccessAdminNavPath, resolveAllowedAdminNavPaths } from "@/modules/admin/domain/navigation";

async function readSource(relPath: string): Promise<string> {
  return fs.readFile(path.join(process.cwd(), relPath), "utf8");
}

test("Canonical role-to-permission matrix covers non-super-admin capabilities cleanly and isolates SUPER_ADMIN-only actions", () => {
  const superOnlySet = new Set<string>(SUPER_ADMIN_ONLY_PERMISSIONS);

  for (const role of adminStaffRoles) {
    const perms = ADMIN_STAFF_ROLE_PERMISSIONS[role];
    assert.ok(perms.length > 0, `Role ${role} should grant at least one permission`);
    for (const perm of perms) {
      assert.equal(
        superOnlySet.has(perm),
        false,
        `Staff role ${role} must NEVER hold SUPER_ADMIN-only permission ${perm}`,
      );
    }
  }

  // Every permission in adminPermissions is either SUPER_ADMIN-only or assigned to at least one staff role
  const assignedPerms = new Set<string>(
    adminStaffRoles.flatMap((role) => [...ADMIN_STAFF_ROLE_PERMISSIONS[role]]),
  );
  for (const perm of adminPermissions) {
    assert.ok(
      superOnlySet.has(perm) || assignedPerms.has(perm),
      `Permission ${perm} must be mapped in either SUPER_ADMIN_ONLY_PERMISSIONS or ADMIN_STAFF_ROLE_PERMISSIONS`,
    );
  }
});

test("hasAdminPermission and hasAnyAdminPermission fail closed when staffRoles omitted for ADMIN", () => {
  assert.equal(hasAdminPermission("ADMIN", "overview.read"), false);
  assert.equal(hasAdminPermission("ADMIN", "overview.read", []), false);
  assert.equal(hasAdminPermission("USER", "overview.read", ["FINANCE"]), false);
  assert.equal(hasAdminPermission("ADMIN", "users.role.change", ["VERIFICATION", "FINANCE", "SUPPORT", "CONTENT"]), false);
  assert.equal(hasAdminPermission("SUPER_ADMIN", "users.role.change"), true);
  assert.equal(hasAnyAdminPermission("ADMIN", ["payments.read", "courses.read"], ["FINANCE"]), true);
  assert.equal(hasAnyAdminPermission("ADMIN", ["courses.read", "users.manage"], ["FINANCE"]), false);
});

test("Navigation domain isolates admin sections strictly by staff role and SUPER_ADMIN exclusivity", () => {
  const financePaths = resolveAllowedAdminNavPaths("ADMIN", ["FINANCE"]);
  assert.deepEqual([...financePaths].sort(), ["", "/orders", "/payments"]);

  const verificationPaths = resolveAllowedAdminNavPaths("ADMIN", ["VERIFICATION"]);
  assert.deepEqual([...verificationPaths].sort(), [
    "",
    "/avs",
    "/institutions",
    "/users",
    "/verification",
  ]);

  assert.equal(canAccessAdminNavPath("ADMIN", "/team", ["SUPPORT"]), false);
  assert.equal(canAccessAdminNavPath("ADMIN", "/audit", ["SUPPORT"]), false);
  assert.equal(canAccessAdminNavPath("ADMIN", "/system", ["CONTENT"]), false);
  assert.equal(canAccessAdminNavPath("SUPER_ADMIN", "/team", []), true);
});

test("Tightened admin routes and pages enforce permission-scoped guards instead of bare admin checks", async () => {
  const checks: Array<{ file: string; mustContain: RegExp[]; mustNotContain?: RegExp[] }> = [
    {
      file: "src/app/api/admin/avs/route.ts",
      mustContain: [/getAdminSessionFor\("verification\.manage"\)/],
      mustNotContain: [/await getAdminSession\(\)/],
    },
    {
      file: "src/app/api/admin/avs/[id]/route.ts",
      mustContain: [/getAdminSessionFor\("verification\.manage"\)/],
      mustNotContain: [/await getAdminSession\(\)/],
    },
    {
      file: "src/app/api/admin/avs/bookings/route.ts",
      mustContain: [/getAdminSessionFor\("relationships\.manage"\)/],
      mustNotContain: [/await getAdminSession\(\)/],
    },
    {
      file: "src/app/api/admin/avs/bookings/[id]/route.ts",
      mustContain: [/getAdminSessionFor\("relationships\.manage"\)/],
    },
    {
      file: "src/app/api/admin/users/[id]/promote-post/route.ts",
      mustContain: [/getAdminSessionFor\("verification\.manage"\)/],
      mustNotContain: [/await getAdminSession\(\)/],
    },
    {
      file: "src/app/api/admin/media/mock-stream-upload/route.ts",
      mustContain: [/getAdminSessionFor\("courses\.update"\)/],
      mustNotContain: [/await getAdminSession\(\)/],
    },
    {
      file: "src/app/api/admin/marketing/export/route.ts",
      mustContain: [/getAdminSessionFor\("crm\.read"\)/],
      mustNotContain: [/overview\.read/],
    },
    {
      file: "src/app/[locale]/admin/audit/page.tsx",
      mustContain: [/requireAdminPermission\((?:locale|resolvedLocale),\s*"audit\.read"\)/],
    },
    {
      file: "src/app/[locale]/admin/system/page.tsx",
      mustContain: [/requireAdminPermission\((?:locale|resolvedLocale),\s*"system\.read"\)/],
    },
    {
      file: "src/app/[locale]/admin/payments/page.tsx",
      mustContain: [/requireAdminPermission\(locale,\s*"payments\.read"\)/],
    },
    {
      file: "src/app/[locale]/admin/enrollments/page.tsx",
      mustContain: [/requireAdminPermission\(locale,\s*"enrollments\.read"\)/],
    },
    {
      file: "src/app/[locale]/admin/certificates/page.tsx",
      mustContain: [/requireAdminPermission\(locale,\s*"certificates\.read"\)/],
    },
    {
      file: "src/app/[locale]/admin/marketing/page.tsx",
      mustContain: [/requireAdminPermission\(locale,\s*"crm\.read"\)/],
    },
    {
      file: "src/app/[locale]/admin/avs/page.tsx",
      mustContain: [/requireAnyAdminPermission\(locale,\s*\[\s*"verification\.manage",\s*"relationships\.manage"\s*\]\)/],
    },
    {
      file: "src/app/api/admin/team/route.ts",
      mustContain: [
        /getSuperAdminSession/,
        /isImpersonationActive/,
        /isTrustedMutation/,
        /adminMutationRateLimit/,
        /isSudoModeActive/,
        /\.strict\(\)/,
      ],
    },
    {
      file: "src/app/api/admin/team/[userId]/route.ts",
      mustContain: [
        /getSuperAdminSession/,
        /isImpersonationActive/,
        /isTrustedMutation/,
        /adminMutationRateLimit/,
        /isSudoModeActive/,
        /\.strict\(\)/,
      ],
    },
    {
      file: "src/app/[locale]/admin/team/page.tsx",
      mustContain: [
        /requireAdminPermission\(locale,\s*"users\.role\.change"\)/,
        /SUPER_ADMIN/,
      ],
    },
  ];

  for (const check of checks) {
    const src = await readSource(check.file);
    for (const pattern of check.mustContain) {
      assert.match(src, pattern, `${check.file} must match ${pattern}`);
    }
    for (const forbidden of check.mustNotContain ?? []) {
      assert.doesNotMatch(src, forbidden, `${check.file} must not match ${forbidden}`);
    }
  }
});
