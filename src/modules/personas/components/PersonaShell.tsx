import type { Locale } from "@/types";
import type { Persona, PersonaSpaceOption } from "@/modules/personas/domain/permissions";
import { getSpaceNavigation, type SpaceIconName, type SpaceNavItem } from "@/modules/personas/domain/navigation";
import type { PersonaNavItem } from "@/modules/personas/components/PersonaNavigation";
import { AppShell } from "@/components/shell/AppShell";

function inferPersonaFromBase(base: string): Persona {
  if (base.endsWith("/parent")) return "PARENT";
  if (base.endsWith("/teacher")) return "TEACHER";
  if (base.endsWith("/specialist")) return "SPECIALIST";
  if (base.endsWith("/organization")) return "ORGANIZATION";
  if (base.endsWith("/avs/espace")) return "AVS";
  return "STUDENT";
}

export function PersonaShell({
  children,
  locale,
  roleLabel,
  user,
  items,
  profileHref,
  base,
  availableSpaces = [],
}: {
  children: React.ReactNode;
  locale: Locale;
  roleLabel: string;
  user: { name: string; email: string };
  items: PersonaNavItem[];
  profileHref?: string;
  base: string;
  availableSpaces?: PersonaSpaceOption[];
}) {
  const persona = inferPersonaFromBase(base);
  const nav = getSpaceNavigation(locale, persona);

  const mappedItems: SpaceNavItem[] = items.map((item) => ({
    href: item.href,
    icon: item.icon as SpaceIconName,
    fr: item.fr,
    ar: item.ar,
    en: item.fr,
    shortFr: item.fr,
    shortAr: item.ar,
    shortEn: item.fr,
    bottomTab: nav.bottomTabs.some((tab) => tab.href === item.href),
    matchExact: item.href === base,
  }));

  const bottomTabs = mappedItems.filter((item) => item.bottomTab).slice(0, 4);
  const bottomSet = new Set(bottomTabs.map((item) => item.href));
  const moreItems = mappedItems.filter((item) => !bottomSet.has(item.href));

  return (
    <AppShell
      locale={locale}
      persona={persona}
      roleLabel={roleLabel}
      navAriaLabel={roleLabel}
      base={base}
      user={user}
      items={mappedItems}
      bottomTabs={bottomTabs}
      moreItems={moreItems}
      profileHref={profileHref}
      availableSpaces={availableSpaces}
    >
      {children}
    </AppShell>
  );
}
