export const adminStaffRoles = [
  "VERIFICATION",
  "FINANCE",
  "SUPPORT",
  "CONTENT",
] as const;

export type AdminStaffRole = (typeof adminStaffRoles)[number];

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
  "tracks.manage",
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
  "payouts.manage",
  "commissions.manage",
  "finance.export",
  "verification.manage",
  "disputes.manage",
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

export const SUPER_ADMIN_ONLY_PERMISSIONS = [
  "users.role.change",
  "personas.manage",
  "courses.delete",
  "live.broadcast.global",
  "audit.read",
  "system.read",
] as const satisfies readonly AdminPermission[];

export const ADMIN_STAFF_ROLE_PERMISSIONS: Record<AdminStaffRole, readonly AdminPermission[]> = {
  VERIFICATION: [
    "overview.read",
    "users.read",
    "verification.manage",
    "organizations.manage",
  ],
  FINANCE: [
    "overview.read",
    "orders.read",
    "payments.read",
    "payments.reconcile",
    "payouts.manage",
    "commissions.manage",
    "finance.export",
  ],
  SUPPORT: [
    "overview.read",
    "users.read",
    "users.manage",
    "personas.preview",
    "contacts.read",
    "contacts.manage",
    "crm.read",
    "crm.manage",
    "relationships.manage",
    "care.relationships.manage",
    "availability.manage",
    "disputes.manage",
    "learning.read",
  ],
  CONTENT: [
    "overview.read",
    "courses.read",
    "courses.create",
    "courses.update",
    "courses.publish",
    "tracks.manage",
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
    "news.read",
    "news.manage",
    "ai.knowledge.manage",
    "live.manage",
  ],
};

const ADMIN_STAFF_ROLE_SETS: Record<AdminStaffRole, ReadonlySet<AdminPermission>> = {
  VERIFICATION: new Set(ADMIN_STAFF_ROLE_PERMISSIONS.VERIFICATION),
  FINANCE: new Set(ADMIN_STAFF_ROLE_PERMISSIONS.FINANCE),
  SUPPORT: new Set(ADMIN_STAFF_ROLE_PERMISSIONS.SUPPORT),
  CONTENT: new Set(ADMIN_STAFF_ROLE_PERMISSIONS.CONTENT),
};

export const ADMIN_STAFF_ROLE_LABELS: Record<
  AdminStaffRole,
  {
    fr: string;
    ar: string;
    en: string;
    descriptionFr: string;
    descriptionAr: string;
    descriptionEn: string;
  }
> = {
  VERIFICATION: {
    fr: "Vérification & Agréments",
    ar: "التحقق والاعتماد",
    en: "Verification & Accreditation",
    descriptionFr: "Candidatures AVS/spécialistes, documents, entretiens, vérification des établissements et lecture utilisateurs.",
    descriptionAr: "مراجعة المترشحين والوثائق والمقابلات واعتماد المؤسسات والاطلاع على المستخدمين.",
    descriptionEn: "Candidate screening, documents, interviews, establishment verification, and user read access.",
  },
  FINANCE: {
    fr: "Finance & Paiements",
    ar: "المالية والمدفوعات",
    en: "Finance & Payments",
    descriptionFr: "Commandes, paiements, rapprochement, remboursements, versements, commissions et exports comptables.",
    descriptionAr: "الطلبات والمدفوعات والمطابقة والاستردادات والتحويلات والعمولات والتقارير المالية.",
    descriptionEn: "Orders, payments, reconciliation, refunds, payouts, commissions, and financial exports.",
  },
  SUPPORT: {
    fr: "Support & Modération",
    ar: "الدعم والإشراف",
    en: "Support & Moderation",
    descriptionFr: "Utilisateurs, contacts, CRM, disponibilités, litiges/signalements et suivis.",
    descriptionAr: "إدارة المستخدمين والرسائل وإدارة العلاقات والمواعيد والنزاعات والمتابعات.",
    descriptionEn: "Users, contacts, CRM, scheduling, disputes/reports, and care relationships.",
  },
  CONTENT: {
    fr: "Contenu & Pédagogie",
    ar: "المحتوى والتكوين",
    en: "Content & Learning",
    descriptionFr: "Formations, ressources, actualités, webinaires, directs et base de connaissances IA.",
    descriptionAr: "الدورات والمكتبة والأخبار والندوات والبث المباشر وقاعدة معرفة الذكاء الاصطناعي.",
    descriptionEn: "Courses, resources, news, webinars, live sessions, and AI knowledge base.",
  },
};

export function isAdminStaffRole(value: string): value is AdminStaffRole {
  return (adminStaffRoles as readonly string[]).includes(value);
}

export function getPermissionsForStaffRoles(
  staffRoles?: Iterable<AdminStaffRole> | null,
): Set<AdminPermission> {
  const granted = new Set<AdminPermission>();
  if (!staffRoles) return granted;
  for (const staffRole of staffRoles) {
    const roleSet = ADMIN_STAFF_ROLE_SETS[staffRole];
    if (!roleSet) continue;
    for (const permission of roleSet) {
      granted.add(permission);
    }
  }
  return granted;
}

export function hasAdminPermission(
  role: string | null | undefined,
  permission: AdminPermission,
  staffRoles?: Iterable<AdminStaffRole> | null,
): boolean {
  if (role === "SUPER_ADMIN") return true;
  if (role !== "ADMIN" || !staffRoles) return false;
  for (const staffRole of staffRoles) {
    if (ADMIN_STAFF_ROLE_SETS[staffRole]?.has(permission)) return true;
  }
  return false;
}

export function hasAnyAdminPermission(
  role: string | null | undefined,
  permissions: readonly AdminPermission[],
  staffRoles?: Iterable<AdminStaffRole> | null,
): boolean {
  return permissions.some((permission) => hasAdminPermission(role, permission, staffRoles));
}
