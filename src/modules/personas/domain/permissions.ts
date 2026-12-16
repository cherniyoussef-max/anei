// Product-facing personas (TEACHER/AVS/PARENT/SPECIALIST/ORGANIZATION/STUDENT)
// are a separate concept from the Better Auth security role (`user.role`:
// USER/ADMIN/SUPER_ADMIN). A user can hold multiple personas; exactly one is
// primary and drives default portal routing.

export const personas = ["STUDENT", "TEACHER", "AVS", "PARENT", "SPECIALIST", "ORGANIZATION"] as const;
export type Persona = (typeof personas)[number];

export const personaStatuses = ["PENDING_REVIEW", "ACTIVE", "SUSPENDED", "REJECTED"] as const;
export type PersonaStatus = (typeof personaStatuses)[number];

export function isPersona(value: string): value is Persona {
  return (personas as readonly string[]).includes(value);
}

// Personas that require admin review before becoming ACTIVE.
const professionalPersonas: readonly Persona[] = ["TEACHER", "AVS", "SPECIALIST", "ORGANIZATION"];

export function isProfessionalPersona(persona: Persona): boolean {
  return professionalPersonas.includes(persona);
}

export function defaultStatusFor(persona: Persona): PersonaStatus {
  return isProfessionalPersona(persona) ? "PENDING_REVIEW" : "ACTIVE";
}

export const profileTypeToPersona = {
  learner: "STUDENT",
  teacher: "TEACHER",
  avs: "AVS",
  parent: "PARENT",
  specialist: "SPECIALIST",
  institution: "ORGANIZATION",
} as const;

export type LegacyProfileType = keyof typeof profileTypeToPersona;

/**
 * LEGACY ONLY. For deriving a persona from a pre-existing/historical
 * `profileType` DB value (e.g. reading an already-created row). Silently
 * defaults an unrecognized value to STUDENT rather than throwing, because a
 * legacy row cannot be "rejected" after the fact.
 *
 * Never use this to validate new registration input — see
 * `parseRegistrationProfileType`, which rejects anything outside the six
 * supported values instead of defaulting.
 */
export function legacyPersonaFromProfileType(profileType: string): Persona {
  return (profileTypeToPersona as Record<string, Persona>)[profileType] ?? "STUDENT";
}

/**
 * STRICT, new-registration boundary only. Accepts exactly the six publicly
 * supported profileType values submitted by the registration dropdown.
 * Returns null for anything else (unknown string, empty string, wrong
 * type) — the caller must reject the request, never fall back to STUDENT.
 * The browser dropdown is not a security boundary; this is the single
 * canonical validator for that input, used at the actual registration
 * boundary before the user row is created.
 */
export function parseRegistrationProfileType(value: unknown): LegacyProfileType | null {
  if (typeof value !== "string") return null;
  return Object.prototype.hasOwnProperty.call(profileTypeToPersona, value)
    ? (value as LegacyProfileType)
    : null;
}

// Portal root path per persona, relative to `/[locale]`. AVS deliberately
// uses `/avs/espace` (not `/avs`) because `/avs` is already the existing
// public, unauthenticated AVS directory listing page.
export const personaPortalPath: Record<Persona, string> = {
  STUDENT: "/dashboard",
  TEACHER: "/teacher",
  AVS: "/avs/espace",
  PARENT: "/parent",
  SPECIALIST: "/specialist",
  ORGANIZATION: "/organization",
};

export type PersonaCheckResult =
  | { allowed: true }
  | {
      allowed: false;
      reason: "missing_persona" | "pending_review" | "suspended" | "rejected";
      redirectPath: string;
    };

/**
 * Pure server-side persona membership evaluator used by `requirePersona` /
 * `requireActivePersona` and unit contracts. Never trusts client profileType or URL.
 */
export function requirePersonaCheck(
  memberships: ReadonlyArray<{ persona: string; status: string; isPrimary?: boolean }>,
  requiredPersona: Persona,
): PersonaCheckResult {
  const membership = memberships.find((row) => row.persona === requiredPersona);
  if (!membership) {
    const primary = memberships.find((row) => row.isPrimary);
    if (primary && primary.persona !== "STUDENT" && primary.status === "ACTIVE") {
      return {
        allowed: false,
        reason: "missing_persona",
        redirectPath: personaPortalPath[primary.persona as Persona],
      };
    }
    return { allowed: false, reason: "missing_persona", redirectPath: "/dashboard" };
  }
  if (membership.status === "ACTIVE") {
    return { allowed: true };
  }
  const reason =
    membership.status === "SUSPENDED"
      ? "suspended"
      : membership.status === "REJECTED"
        ? "rejected"
        : "pending_review";
  return { allowed: false, reason, redirectPath: "/pending-review" };
}

const orgRoleRank: Record<"VIEWER" | "STAFF" | "MANAGER" | "OWNER", number> = {
  VIEWER: 0,
  STAFF: 1,
  MANAGER: 2,
  OWNER: 3,
};

/**
 * Pure organization membership evaluator: requires both an ACTIVE organization
 * and an ACTIVE membership meeting or exceeding `minRole`.
 */
export function requireOrgMembershipCheck(
  membership: { role: string; status: string } | null | undefined,
  org: { status: string } | null | undefined,
  minRole: "VIEWER" | "STAFF" | "MANAGER" | "OWNER" = "VIEWER",
): boolean {
  if (!org || org.status !== "ACTIVE") return false;
  if (!membership || membership.status !== "ACTIVE") return false;
  const rank = orgRoleRank[membership.role as keyof typeof orgRoleRank];
  if (rank === undefined) return false;
  return rank >= orgRoleRank[minRole];
}

export type OrganizationAccessCheckResult =
  | { allowed: true; hasOrganizationPersona: boolean }
  | {
      allowed: false;
      reason: "missing_membership" | "pending_review" | "suspended" | "rejected";
      redirectPath: string;
    };

/**
 * Pure organization portal access check: active organization membership grants
 * access even when the user does not hold an `ORGANIZATION` persona row; active
 * `ORGANIZATION` persona holders also retain access to legacy partnership pages.
 */
export function requireOrganizationAccessCheck(
  activeOrgMembershipCount: number,
  personaMemberships: ReadonlyArray<{ persona: string; status: string; isPrimary?: boolean }>,
): OrganizationAccessCheckResult {
  const orgPersonaVerdict = requirePersonaCheck(personaMemberships, "ORGANIZATION");
  if (activeOrgMembershipCount > 0 || orgPersonaVerdict.allowed) {
    return { allowed: true, hasOrganizationPersona: orgPersonaVerdict.allowed };
  }
  if (
    orgPersonaVerdict.reason === "pending_review" ||
    orgPersonaVerdict.reason === "suspended" ||
    orgPersonaVerdict.reason === "rejected"
  ) {
    return {
      allowed: false,
      reason: orgPersonaVerdict.reason,
      redirectPath: orgPersonaVerdict.redirectPath,
    };
  }
  return {
    allowed: false,
    reason: "missing_membership",
    redirectPath: orgPersonaVerdict.redirectPath,
  };
}

/**
 * Resolves a profile href that a caller entering the organization shell is
 * guaranteed to be authorized to open — never points membership-only users to
 * `/organization/profil` (which requires the `ORGANIZATION` persona).
 */
export function resolveOrganizationShellProfileHref(
  locale: string,
  personaMemberships: ReadonlyArray<{ persona: string; status: string; isPrimary?: boolean }>,
): string | undefined {
  const hasActiveOrgPersona = personaMemberships.some(
    (row) => row.persona === "ORGANIZATION" && row.status === "ACTIVE",
  );
  if (hasActiveOrgPersona) {
    return `/${locale}/organization/profil`;
  }
  const primary = personaMemberships.find((row) => row.isPrimary);
  if (!primary) {
    return `/${locale}/dashboard/profil`;
  }
  if (primary.persona === "STUDENT") {
    return primary.status === "ACTIVE" ? `/${locale}/dashboard/profil` : undefined;
  }
  if (primary.status === "ACTIVE" && primary.persona !== "ORGANIZATION") {
    return `/${locale}${personaPortalPath[primary.persona as Persona]}/profil`;
  }
  return undefined;
}

export type PersonaFeature =
  | "student.dashboard"
  | "student.tracks"
  | "student.courses"
  | "student.live"
  | "student.resources"
  | "student.certificates"
  | "student.application"
  | "student.public_cv"
  | "student.profile"
  | "teacher.overview"
  | "teacher.cohorts"
  | "teacher.inclusive_class"
  | "teacher.assistant"
  | "teacher.profile"
  | "avs.overview"
  | "avs.availability"
  | "avs.directory"
  | "avs.public_cv"
  | "avs.profile"
  | "parent.overview"
  | "parent.children"
  | "parent.courses"
  | "parent.library"
  | "parent.specialists"
  | "parent.appointments"
  | "parent.messages"
  | "parent.profile"
  | "specialist.overview"
  | "specialist.patients"
  | "specialist.requests"
  | "specialist.consultations"
  | "specialist.availability"
  | "specialist.interventions"
  | "specialist.messages"
  | "specialist.public_cv"
  | "specialist.profile"
  | "organization.overview"
  | "organization.partnership"
  | "organization.profile";

export const PERSONA_FEATURES: Record<Persona, readonly PersonaFeature[]> = {
  STUDENT: [
    "student.dashboard",
    "student.tracks",
    "student.courses",
    "student.live",
    "student.resources",
    "student.certificates",
    "student.application",
    "student.public_cv",
    "student.profile",
  ],
  TEACHER: [
    "teacher.overview",
    "teacher.cohorts",
    "teacher.inclusive_class",
    "teacher.assistant",
    "teacher.profile",
  ],
  AVS: [
    "avs.overview",
    "avs.availability",
    "avs.directory",
    "avs.public_cv",
    "avs.profile",
  ],
  PARENT: [
    "parent.overview",
    "parent.children",
    "parent.courses",
    "parent.library",
    "parent.specialists",
    "parent.appointments",
    "parent.messages",
    "parent.profile",
  ],
  SPECIALIST: [
    "specialist.overview",
    "specialist.patients",
    "specialist.requests",
    "specialist.consultations",
    "specialist.availability",
    "specialist.interventions",
    "specialist.messages",
    "specialist.public_cv",
    "specialist.profile",
  ],
  ORGANIZATION: [
    "organization.overview",
    "organization.partnership",
    "organization.profile",
  ],
};

export function hasPersonaFeature(
  persona: Persona,
  feature: PersonaFeature,
  options?: { hasOrganizationPersona?: boolean },
): boolean {
  if (persona === "ORGANIZATION") {
    if (feature === "organization.partnership" || feature === "organization.profile") {
      return Boolean(options?.hasOrganizationPersona);
    }
  }
  return PERSONA_FEATURES[persona].includes(feature);
}

export type PersonaPortalIconName =
  | "LayoutDashboard"
  | "Users"
  | "Contact"
  | "UserCheck"
  | "Inbox"
  | "MessageSquare"
  | "GraduationCap"
  | "BookOpen"
  | "CalendarDays"
  | "FileCheck2"
  | "IdCard";

export type PersonaNavItemDescriptor = {
  feature: PersonaFeature;
  path: string;
  icon: PersonaPortalIconName;
  fr: string;
  ar: string;
};

export const PERSONA_NAV_DESCRIPTORS: Record<Persona, readonly PersonaNavItemDescriptor[]> = {
  STUDENT: [
    { feature: "student.dashboard", path: "/dashboard", icon: "LayoutDashboard", fr: "Tableau de bord", ar: "لوحة التحكم" },
    { feature: "student.tracks", path: "/dashboard/parcours", icon: "BookOpen", fr: "Mon parcours", ar: "مساري" },
    { feature: "student.courses", path: "/dashboard/formations", icon: "GraduationCap", fr: "Mes formations", ar: "دوراتي" },
    { feature: "student.live", path: "/learning/live", icon: "MessageSquare", fr: "Directs & Webinaires", ar: "البث المباشر والندوات" },
    { feature: "student.resources", path: "/dashboard/ressources", icon: "BookOpen", fr: "Mes ressources", ar: "مواردي" },
    { feature: "student.certificates", path: "/dashboard/certificats", icon: "Contact", fr: "Mes certificats", ar: "شهاداتي" },
    { feature: "student.application", path: "/candidature", icon: "FileCheck2", fr: "Ma candidature", ar: "طلبي" },
    { feature: "student.public_cv", path: "/dashboard/cv-public", icon: "IdCard", fr: "Mon CV public", ar: "سيرتي العامة" },
    { feature: "student.profile", path: "/dashboard/profil", icon: "UserCheck", fr: "Profil", ar: "الملف الشخصي" },
  ],
  TEACHER: [
    { feature: "teacher.overview", path: "/teacher", icon: "LayoutDashboard", fr: "Vue d’ensemble", ar: "نظرة عامة" },
    { feature: "teacher.cohorts", path: "/teacher/cohortes", icon: "BookOpen", fr: "Mes cohortes", ar: "المجموعات" },
    { feature: "teacher.inclusive_class", path: "/teacher/classe-inclusive", icon: "Users", fr: "Classe inclusive", ar: "القسم الدامج" },
    { feature: "teacher.assistant", path: "/teacher/assistant", icon: "MessageSquare", fr: "Conseiller IA", ar: "المستشار البيداغوجي" },
  ],
  AVS: [
    { feature: "avs.overview", path: "/avs/espace", icon: "LayoutDashboard", fr: "Vue d’ensemble", ar: "نظرة عامة" },
    { feature: "avs.availability", path: "/avs/espace/disponibilites", icon: "CalendarDays", fr: "Disponibilités", ar: "التوافر والمواعيد" },
    { feature: "avs.public_cv", path: "/avs/espace/cv-public", icon: "IdCard", fr: "Mon CV public", ar: "سيرتي العامة" },
    { feature: "avs.directory", path: "/avs", icon: "Contact", fr: "Annuaire public", ar: "الدليل العام" },
  ],
  PARENT: [
    { feature: "parent.overview", path: "/parent", icon: "LayoutDashboard", fr: "Vue d’ensemble", ar: "نظرة عامة" },
    { feature: "parent.children", path: "/parent/enfants", icon: "Users", fr: "Mes enfants", ar: "أبنائي" },
    { feature: "parent.courses", path: "/parent/formations", icon: "GraduationCap", fr: "Formations", ar: "الدورات والورشات" },
    { feature: "parent.library", path: "/parent/bibliotheque", icon: "BookOpen", fr: "Bibliothèque", ar: "المكتبة التربوية" },
    { feature: "parent.specialists", path: "/parent/specialistes", icon: "Users", fr: "Spécialistes", ar: "المختصون" },
    { feature: "parent.appointments", path: "/mes-rendez-vous", icon: "Inbox", fr: "Mes rendez-vous", ar: "مواعيدي" },
    { feature: "parent.messages", path: "/parent/messages", icon: "MessageSquare", fr: "Messagerie", ar: "الرسائل" },
  ],
  SPECIALIST: [
    { feature: "specialist.overview", path: "/specialist", icon: "LayoutDashboard", fr: "Vue d’ensemble", ar: "نظرة عامة" },
    { feature: "specialist.patients", path: "/specialist/patients", icon: "Users", fr: "Patients", ar: "المتعلّمون" },
    { feature: "specialist.requests", path: "/specialist/demandes", icon: "Inbox", fr: "Demandes de suivi", ar: "طلبات المتابعة" },
    { feature: "specialist.consultations", path: "/specialist/consultations", icon: "Inbox", fr: "Consultations", ar: "الاستشارات" },
    { feature: "specialist.availability", path: "/specialist/disponibilites", icon: "CalendarDays", fr: "Disponibilités", ar: "التوافر والمواعيد" },
    { feature: "specialist.interventions", path: "/specialist/interventions", icon: "Contact", fr: "Interventions", ar: "التدخلات" },
    { feature: "specialist.messages", path: "/specialist/messages", icon: "MessageSquare", fr: "Messagerie", ar: "الرسائل" },
    { feature: "specialist.public_cv", path: "/specialist/cv-public", icon: "IdCard", fr: "Mon CV public", ar: "سيرتي العامة" },
  ],
  ORGANIZATION: [
    { feature: "organization.overview", path: "/organization", icon: "LayoutDashboard", fr: "Vue d’ensemble", ar: "نظرة عامة" },
    { feature: "organization.partnership", path: "/organization/partenariat", icon: "Contact", fr: "Partenariat", ar: "الشراكة" },
  ],
};

export function getPersonaNavItems(
  locale: string,
  persona: Persona,
  options?: { hasOrganizationPersona?: boolean },
): Array<{ href: string; icon: PersonaPortalIconName; fr: string; ar: string }> {
  return PERSONA_NAV_DESCRIPTORS[persona]
    .filter((item) => hasPersonaFeature(persona, item.feature, options))
    .map((item) => ({
      href: `/${locale}${item.path}`,
      icon: item.icon,
      fr: item.fr,
      ar: item.ar,
    }));
}

export type LearnerSpaceAccessResult =
  | { allowed: true }
  | { allowed: false; redirectPath: string };

/**
 * Pure server-side access evaluator for learner dashboard routes (`/dashboard/*`).
 * Allows ACTIVE STUDENT persona holders; redirects non-ACTIVE STUDENT holders to
 * `/pending-review`; redirects non-STUDENT persona holders without an ACTIVE
 * STUDENT persona to their own portal. Preserves legacy/org-only fallback when
 * requested (e.g. for `/dashboard/profil` shared by membership-only org staff).
 */
export function resolveLearnerSpaceAccessCheck(
  memberships: ReadonlyArray<{ persona: string; status: string; isPrimary?: boolean }>,
  options?: { allowNoPersonaFallback?: boolean; activeOrgMembershipCount?: number },
): LearnerSpaceAccessResult {
  const studentRow = memberships.find((row) => row.persona === "STUDENT");
  if (studentRow) {
    if (studentRow.status === "ACTIVE") return { allowed: true };
    return { allowed: false, redirectPath: "/pending-review" };
  }

  if (memberships.length > 0) {
    const primary = memberships.find((row) => row.isPrimary);
    if (primary) {
      if (primary.status !== "ACTIVE") {
        return { allowed: false, redirectPath: "/pending-review" };
      }
      if (primary.persona !== "STUDENT" && personaPortalPath[primary.persona as Persona]) {
        return { allowed: false, redirectPath: personaPortalPath[primary.persona as Persona] };
      }
    }
    const anyActive = memberships.find((row) => row.status === "ACTIVE" && row.persona !== "STUDENT");
    if (anyActive && personaPortalPath[anyActive.persona as Persona]) {
      return { allowed: false, redirectPath: personaPortalPath[anyActive.persona as Persona] };
    }
    return { allowed: false, redirectPath: "/pending-review" };
  }

  if (options?.allowNoPersonaFallback) {
    return { allowed: true };
  }
  if ((options?.activeOrgMembershipCount ?? 0) > 0) {
    return { allowed: false, redirectPath: "/organization" };
  }
  return { allowed: true };
}

export type PersonaSpaceOption = {
  persona: Persona;
  href: string;
  fr: string;
  ar: string;
  en: string;
  isCurrent: boolean;
};

const PERSONA_SPACE_LABELS: Record<Persona, { path: string; fr: string; ar: string; en: string }> = {
  STUDENT: { path: "/portal/student", fr: "Espace Apprenant", ar: "مساحة المتعلّم", en: "Learner Space" },
  TEACHER: { path: "/portal/teacher", fr: "Espace Formateur", ar: "مساحة المكوّن", en: "Teacher Space" },
  AVS: { path: "/portal/avs", fr: "Espace AVS", ar: "مساحة المرافق", en: "AVS Space" },
  PARENT: { path: "/portal/parent", fr: "Espace Parent", ar: "مساحة الوالدين", en: "Parent Space" },
  SPECIALIST: { path: "/portal/specialist", fr: "Espace Spécialiste", ar: "مساحة الأخصائي", en: "Specialist Space" },
  ORGANIZATION: { path: "/portal/organization", fr: "Espace Organisation", ar: "مساحة المؤسسة", en: "Organization Space" },
};

/**
 * Resolves all active persona spaces a user can switch between via `/portal/*`.
 * Only returns entries for ACTIVE personas (plus ORGANIZATION if the user holds
 * at least one active org membership).
 */
export function resolveAvailableSpaces(
  locale: string,
  currentPersona: Persona,
  memberships: ReadonlyArray<{ persona: string; status: string }>,
  activeOrgMembershipCount = 0,
): PersonaSpaceOption[] {
  const activeSet = new Set<Persona>();
  for (const row of memberships) {
    if (row.status === "ACTIVE" && isPersona(row.persona)) {
      activeSet.add(row.persona);
    }
  }
  if (activeOrgMembershipCount > 0) {
    activeSet.add("ORGANIZATION");
  }
  // Ensure the active portal itself is represented when user is inside it
  activeSet.add(currentPersona);

  return personas
    .filter((p) => activeSet.has(p))
    .map((p) => ({
      persona: p,
      href: `/${locale}${PERSONA_SPACE_LABELS[p].path}`,
      fr: PERSONA_SPACE_LABELS[p].fr,
      ar: PERSONA_SPACE_LABELS[p].ar,
      en: PERSONA_SPACE_LABELS[p].en,
      isCurrent: p === currentPersona,
    }));
}


