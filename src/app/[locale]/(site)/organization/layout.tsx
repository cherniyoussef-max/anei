import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { getUserAvailableSpaces, requireOrganizationAccess } from "@/server/auth/session";
import { getPersonaNavItems } from "@/modules/personas/domain/permissions";
import { PersonaShell } from "@/modules/personas/components/PersonaShell";
import "../../(learner)/dashboard/student-dashboard.css";

export const dynamic = "force-dynamic";

export default async function OrganizationLayout({ children, params }: {
  children: React.ReactNode; params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { session, hasOrganizationPersona, profileHref } = await requireOrganizationAccess(locale);
  const availableSpaces = await getUserAvailableSpaces(locale, session.user.id, "ORGANIZATION");
  const ar = locale === "ar";
  const items = getPersonaNavItems(locale, "ORGANIZATION", {
    hasOrganizationPersona: hasOrganizationPersona ? true : false,
  });
  return <PersonaShell
    locale={locale}
    roleLabel={ar ? "مساحة المؤسسة" : "Espace organisation"}
    user={{ name: session.user.name, email: session.user.email }}
    profileHref={profileHref}
    base={`/${locale}/organization`}
    items={items}
    availableSpaces={availableSpaces}
  >{children}</PersonaShell>;
}
