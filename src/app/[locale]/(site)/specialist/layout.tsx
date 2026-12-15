import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { getUserAvailableSpaces } from "@/server/auth/session";
import { getPersonaNavItems } from "@/modules/personas/domain/permissions";
import { PersonaShell } from "@/modules/personas/components/PersonaShell";
import "../../(learner)/dashboard/student-dashboard.css";

export const dynamic = "force-dynamic";

export default async function SpecialistLayout({ children, params }: {
  children: React.ReactNode; params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireActivePersona(locale, "SPECIALIST");
  const availableSpaces = await getUserAvailableSpaces(locale, session.user.id, "SPECIALIST");
  const ar = locale === "ar";
  return <PersonaShell
    locale={locale}
    roleLabel={ar ? "مساحة الأخصائي" : "Espace spécialiste"}
    user={{ name: session.user.name, email: session.user.email }}
    profileHref={`/${locale}/specialist/profil`}
    base={`/${locale}/specialist`}
    items={getPersonaNavItems(locale, "SPECIALIST")}
    availableSpaces={availableSpaces}
  >{children}</PersonaShell>;
}
