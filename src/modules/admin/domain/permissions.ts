export const adminPermissions = [
  "overview.read",
  "users.read",
  "users.manage",
  "users.role.change",
  "personas.manage",
  "personas.preview",
  "organizations.manage",
  "relationships.manage",
  "care.relationships.manage",
  "courses.read",
  "courses.create",
  "courses.update",
  "courses.publish",
  "courses.delete",
  "assessments.manage",
  "results.read",
  "enrollments.read",
  "cohorts.manage",
  "learning.read",
  "certificates.read",
  "webinars.read",
  "webinars.manage",
  "resources.read",
  "resources.manage",
  "rewards.manage",
  "availability.manage",
  "news.read",
  "news.manage",
  "orders.read",
  "payments.read",
  "payments.reconcile",
  "contacts.read",
  "contacts.manage",
  "crm.read",
  "crm.manage",
  "audit.read",
  "system.read",
  "ai.knowledge.manage",
  "live.manage",
  "live.broadcast.global",
] as const;

export type AdminPermission = (typeof adminPermissions)[number];
export type AdminRole = "USER" | "ADMIN" | "SUPER_ADMIN";

const adminCapabilities = new Set<AdminPermission>([
  "overview.read", "users.read", "users.manage", "personas.preview", "organizations.manage", "relationships.manage", "care.relationships.manage", "courses.read", "courses.create",
  "courses.update", "courses.publish", "enrollments.read", "cohorts.manage", "learning.read",
  "assessments.manage", "results.read",
  "certificates.read", "webinars.read", "webinars.manage", "resources.read",
  "resources.manage", "rewards.manage", "availability.manage", "news.read", "news.manage", "orders.read", "payments.read",
  "payments.reconcile", "contacts.read", "contacts.manage", "crm.read", "crm.manage", "audit.read", "system.read",
  "live.manage",
]);

export function hasAdminPermission(role: string | null | undefined, permission: AdminPermission) {
  if (role === "SUPER_ADMIN") return true;
  return role === "ADMIN" && adminCapabilities.has(permission);
}
