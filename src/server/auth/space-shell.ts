import "server-only";
import { cookies } from "next/headers";
import type { Locale } from "@/types";
import {
  isPersona,
  personaPortalPath,
  resolveAvailableSpaces,
  resolveOrganizationShellProfileHref,
  type Persona,
  type PersonaSpaceOption,
} from "@/modules/personas/domain/permissions";
import {
  getSpaceNavigation,
  SPACE_META,
  type SpaceNavItem,
} from "@/modules/personas/domain/navigation";
import { getUserPersonas } from "@/server/queries/personas";
import { getUserOrganizationMemberships } from "@/server/queries/organizations";
import { getUnreadNotificationCount } from "@/server/queries/account";

export type ShellImpersonation = {
  active: boolean;
  impersonatorId: string;
  impersonatorName: string;
  impersonatorEmail: string;
};

export function resolveShellImpersonation(session: unknown): ShellImpersonation | undefined {
  const imp = (
    session as {
      impersonation?: ShellImpersonation & { mode?: string };
    } | null
  )?.impersonation;
  if (!imp || !imp.active || imp.mode === "preview") return undefined;
  return {
    active: imp.active,
    impersonatorId: imp.impersonatorId,
    impersonatorName: imp.impersonatorName,
    impersonatorEmail: imp.impersonatorEmail,
  };
}

export type ResolvedSpaceShellContext = {
  persona: Persona;
  roleLabel: string;
  navAriaLabel: string;
  base: string;
  profileHref?: string;
  items: SpaceNavItem[];
  bottomTabs: SpaceNavItem[];
  moreItems: SpaceNavItem[];
  availableSpaces: PersonaSpaceOption[];
  notificationCount: number;
};

export async function buildSpaceShellContext({
  locale,
  userId,
  persona,
  hasOrganizationPersona,
  firstOrgId,
  profileHref,
}: {
  locale: Locale;
  userId: string;
  persona: Persona;
  hasOrganizationPersona?: boolean;
  firstOrgId?: string;
  profileHref?: string;
}): Promise<ResolvedSpaceShellContext> {
  const ar = locale === "ar";
  const en = locale === "en";

  const [memberships, orgMemberships, notificationCount] = await Promise.all([
    getUserPersonas(userId),
    getUserOrganizationMemberships(userId),
    getUnreadNotificationCount(userId),
  ]);

  const resolvedHasOrgPersona =
    hasOrganizationPersona ??
    memberships.some((row) => row.persona === "ORGANIZATION" && row.status === "ACTIVE");
  const resolvedFirstOrgId = firstOrgId ?? orgMemberships[0]?.organization.id;

  const { items, bottomTabs, moreItems } = getSpaceNavigation(locale, persona, {
    hasOrganizationPersona: resolvedHasOrgPersona,
    firstOrgId: resolvedFirstOrgId,
  });

  const meta = SPACE_META[persona];
  const roleLabel = ar ? meta.roleAr : en ? meta.roleEn : meta.roleFr;
  const navAriaLabel = ar ? meta.navLabelAr : en ? meta.navLabelEn : meta.navLabelFr;
  const base = `/${locale}${meta.basePath}`;

  let resolvedProfileHref = profileHref;
  if (!resolvedProfileHref) {
    if (persona === "ORGANIZATION") {
      resolvedProfileHref = resolveOrganizationShellProfileHref(locale, memberships);
    } else {
      resolvedProfileHref = `/${locale}${personaPortalPath[persona]}/profil`;
    }
  }

  const availableSpaces = resolveAvailableSpaces(
    locale,
    persona,
    memberships,
    orgMemberships.length,
  );

  return {
    persona,
    roleLabel,
    navAriaLabel,
    base,
    profileHref: resolvedProfileHref,
    items,
    bottomTabs,
    moreItems,
    availableSpaces,
    notificationCount,
  };
}

/**
 * Resolves the user's current active space shell for shared routes
 * (`/mes-rendez-vous`, `/dashboard/notifications`) strictly from DB memberships.
 * Reads `anei_active_space` cookie purely as a UI preference hint when the user
 * holds multiple active spaces.
 */
export async function resolveUserCurrentSpaceShell({
  locale,
  userId,
}: {
  locale: Locale;
  userId: string;
}): Promise<ResolvedSpaceShellContext> {
  const [memberships, orgMemberships] = await Promise.all([
    getUserPersonas(userId),
    getUserOrganizationMemberships(userId),
  ]);

  const activePersonas = new Set<Persona>();
  for (const row of memberships) {
    if (row.status === "ACTIVE" && isPersona(row.persona)) {
      activePersonas.add(row.persona);
    }
  }
  if (orgMemberships.length > 0) {
    activePersonas.add("ORGANIZATION");
  }

  let preferredPersona: Persona | null = null;
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get("anei_active_space")?.value;
    if (raw && isPersona(raw) && activePersonas.has(raw)) {
      preferredPersona = raw;
    }
  } catch {
    // Non-request context fallback
  }

  let selectedPersona: Persona = "STUDENT";
  if (preferredPersona) {
    selectedPersona = preferredPersona;
  } else {
    const primary = memberships.find(
      (row) => row.isPrimary && row.status === "ACTIVE" && isPersona(row.persona),
    );
    if (primary && isPersona(primary.persona)) {
      selectedPersona = primary.persona;
    } else if (activePersonas.size > 0) {
      const firstActive = Array.from(activePersonas)[0];
      if (firstActive) selectedPersona = firstActive;
    } else if (orgMemberships.length > 0) {
      selectedPersona = "ORGANIZATION";
    }
  }

  return buildSpaceShellContext({
    locale,
    userId,
    persona: selectedPersona,
    hasOrganizationPersona: memberships.some(
      (row) => row.persona === "ORGANIZATION" && row.status === "ACTIVE",
    ),
    firstOrgId: orgMemberships[0]?.organization.id,
  });
}
