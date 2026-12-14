import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireOrganizationAccess } from "@/server/auth/session";
import { PersonaShell } from "@/modules/personas/components/PersonaShell";
import type { PersonaNavItem } from "@/modules/personas/components/PersonaNavigation";
import "../../(learner)/dashboard/student-dashboard.css";

export const dynamic = "force-dynamic";

export default async function OrganizationLayout({ children, params }: {
  children: React.ReactNode; params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { session, hasOrganizationPersona, profileHref } = await requireOrganizationAccess(locale);
  const ar = locale === "ar";
  const items: PersonaNavItem[] = [
    { href: `/${locale}/organization`, icon: "LayoutDashboard", fr: "Vue d’ensemble", ar: "نظرة عامة" },
    ...(hasOrganizationPersona
      ? [{ href: `/${locale}/organization/partenariat`, icon: "Contact" as const, fr: "Partenariat", ar: "الشراكة" }]
      : []),
  ];
  return <PersonaShell
    locale={locale}
    roleLabel={ar ? "مساحة المؤسسة" : "Espace organisation"}
    user={{ name: session.user.name, email: session.user.email }}
    profileHref={profileHref}
    base={`/${locale}/organization`}
    items={items}
  >{children}</PersonaShell>;
}
