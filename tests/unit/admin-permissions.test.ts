import test from "node:test";
import assert from "node:assert/strict";
import {
  ADMIN_STAFF_ROLE_PERMISSIONS,
  SUPER_ADMIN_ONLY_PERMISSIONS,
  adminPermissions,
  adminStaffRoles,
  getPermissionsForStaffRoles,
  hasAdminPermission,
  hasAnyAdminPermission,
  isAdminStaffRole,
} from "../../src/modules/admin/domain/permissions";
import {
  canAccessAdminNavPath,
  resolveAllowedAdminNavPaths,
} from "../../src/modules/admin/domain/navigation";

test("USER receives no admin capability even if staff roles are passed", () => {
  for (const permission of adminPermissions) {
    assert.equal(hasAdminPermission("USER", permission), false);
    assert.equal(hasAdminPermission("USER", permission, adminStaffRoles), false);
  }
});

test("ADMIN with no or empty staff roles receives zero capabilities (fail-closed)", () => {
  for (const permission of adminPermissions) {
    assert.equal(hasAdminPermission("ADMIN", permission), false);
    assert.equal(hasAdminPermission("ADMIN", permission, []), false);
  }
});

test("ADMIN_STAFF_ROLE_PERMISSIONS defines valid permissions for all 4 roles and excludes SUPER_ADMIN-only permissions", () => {
  const allPermissionSet = new Set<string>(adminPermissions);
  const superOnlySet = new Set<string>(SUPER_ADMIN_ONLY_PERMISSIONS);

  for (const role of adminStaffRoles) {
    assert.equal(isAdminStaffRole(role), true);
    const rolePerms = ADMIN_STAFF_ROLE_PERMISSIONS[role];
    assert.ok(rolePerms.length > 0, `${role} must declare at least one permission`);
    assert.ok(rolePerms.includes("overview.read"), `${role} must include overview.read`);
    for (const perm of rolePerms) {
      assert.equal(allPermissionSet.has(perm), true, `Unknown permission ${perm} in ${role}`);
      assert.equal(superOnlySet.has(perm), false, `SUPER_ADMIN-only permission ${perm} leaked into ${role}`);
    }
  }
  assert.equal(isAdminStaffRole("UNKNOWN"), false);
});

test("VERIFICATION role receives candidate/verification/establishment/users-read capabilities and not finance/content/crm", () => {
  const roles = ["VERIFICATION"] as const;
  assert.equal(hasAdminPermission("ADMIN", "overview.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "users.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "verification.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "organizations.manage", roles), true);

  assert.equal(hasAdminPermission("ADMIN", "users.manage", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "orders.read", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "payments.reconcile", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "courses.read", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "crm.read", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "users.role.change", roles), false);
});

test("FINANCE role receives orders/payments/reconcile/payouts/commissions/exports and not content/users/crm/verification", () => {
  const roles = ["FINANCE"] as const;
  assert.equal(hasAdminPermission("ADMIN", "overview.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "orders.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "payments.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "payments.reconcile", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "payouts.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "commissions.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "finance.export", roles), true);

  assert.equal(hasAdminPermission("ADMIN", "courses.read", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "users.read", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "crm.read", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "verification.manage", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "users.role.change", roles), false);
});

test("SUPPORT role receives users/contacts/crm/relationships/care/availability/disputes and not finance/courses/verification", () => {
  const roles = ["SUPPORT"] as const;
  assert.equal(hasAdminPermission("ADMIN", "overview.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "users.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "users.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "personas.preview", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "contacts.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "contacts.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "crm.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "crm.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "relationships.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "care.relationships.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "availability.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "disputes.manage", roles), true);

  assert.equal(hasAdminPermission("ADMIN", "orders.read", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "courses.read", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "verification.manage", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "users.role.change", roles), false);
});

test("CONTENT role receives courses/resources/news/webinars/live/ai-knowledge and not finance/users/crm/verification/delete", () => {
  const roles = ["CONTENT"] as const;
  assert.equal(hasAdminPermission("ADMIN", "overview.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "courses.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "courses.create", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "courses.update", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "courses.publish", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "tracks.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "assessments.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "results.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "enrollments.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "cohorts.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "learning.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "certificates.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "webinars.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "webinars.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "resources.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "resources.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "rewards.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "news.read", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "news.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "ai.knowledge.manage", roles), true);
  assert.equal(hasAdminPermission("ADMIN", "live.manage", roles), true);

  assert.equal(hasAdminPermission("ADMIN", "courses.delete", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "live.broadcast.global", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "orders.read", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "users.read", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "crm.read", roles), false);
  assert.equal(hasAdminPermission("ADMIN", "verification.manage", roles), false);
});

test("ADMIN with multiple staff roles receives exact union of permissions and still lacks SUPER_ADMIN-only actions", () => {
  const combined = ["FINANCE", "CONTENT"] as const;
  const permSet = getPermissionsForStaffRoles(combined);
  assert.equal(permSet.has("orders.read"), true);
  assert.equal(permSet.has("courses.update"), true);
  assert.equal(permSet.has("users.read"), false);
  assert.equal(permSet.has("crm.read"), false);

  assert.equal(hasAdminPermission("ADMIN", "orders.read", combined), true);
  assert.equal(hasAdminPermission("ADMIN", "courses.update", combined), true);
  assert.equal(hasAdminPermission("ADMIN", "users.read", combined), false);
  assert.equal(hasAnyAdminPermission("ADMIN", ["users.read", "orders.read"], combined), true);
  assert.equal(hasAnyAdminPermission("ADMIN", ["users.read", "crm.read"], combined), false);

  for (const superOnly of SUPER_ADMIN_ONLY_PERMISSIONS) {
    assert.equal(hasAdminPermission("ADMIN", superOnly, adminStaffRoles), false);
  }
});

test("SUPER_ADMIN receives every capability", () => {
  for (const permission of adminPermissions) {
    assert.equal(hasAdminPermission("SUPER_ADMIN", permission), true);
  }
});

test("navigation resolver exposes only authorized sections per staff role", () => {
  const financePaths = resolveAllowedAdminNavPaths("ADMIN", ["FINANCE"]);
  assert.deepEqual(financePaths.sort(), ["", "/orders", "/payments"].sort());
  assert.equal(canAccessAdminNavPath("ADMIN", "/courses", ["FINANCE"]), false);
  assert.equal(canAccessAdminNavPath("ADMIN", "/team", ["FINANCE"]), false);

  const verificationPaths = resolveAllowedAdminNavPaths("ADMIN", ["VERIFICATION"]);
  assert.deepEqual(verificationPaths.sort(), ["", "/avs", "/institutions", "/users", "/verification"].sort());

  const superPaths = resolveAllowedAdminNavPaths("SUPER_ADMIN");
  assert.equal(superPaths.includes("/team"), true);
  assert.equal(superPaths.includes("/system"), true);
  assert.equal(superPaths.includes("/audit"), true);
});
