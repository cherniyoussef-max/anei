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

