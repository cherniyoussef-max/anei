import type { Locale } from "@/types";
import type { Persona, PersonaSpaceOption } from "@/modules/personas/domain/permissions";
import { getSpaceNavigation, SPACE_META } from "@/modules/personas/domain/navigation";
import { AppShell } from "@/components/shell/AppShell";

export function StudentShell({
  children,
  locale,
  user,
  notificationCount = 0,
  impersonation,
  activePersona = "STUDENT",
  availableSpaces = [],
}: {
  children: React.ReactNode;
  locale: Locale;
  user: { name: string; email: string };
  pointsBalance?: number;
  notificationCount?: number;
  assistantEnabled?: boolean;
  impersonation?: {
    active: boolean;
    impersonatorId: string;
    impersonatorName: string;
    impersonatorEmail: string;
  };
  activePersona?: Persona;
  availableSpaces?: PersonaSpaceOption[];
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const meta = SPACE_META[activePersona];
  const nav = getSpaceNavigation(locale, activePersona);

  return (
    <AppShell
      locale={locale}
      persona={activePersona}
      roleLabel={ar ? meta.roleAr : en ? meta.roleEn : meta.roleFr}
      navAriaLabel={ar ? meta.navLabelAr : en ? meta.navLabelEn : meta.navLabelFr}
      base={`/${locale}${meta.basePath}`}
      user={user}
      items={nav.items}
      bottomTabs={nav.bottomTabs}
      moreItems={nav.moreItems}
      profileHref={`/${locale}/dashboard/profil`}
      availableSpaces={availableSpaces}
      notificationCount={notificationCount}
      impersonation={impersonation}
      showWebinarBanner={activePersona === "STUDENT"}
    >
      {children}
    </AppShell>
  );
}
