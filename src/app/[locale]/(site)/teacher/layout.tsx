import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { getUserAvailableSpaces } from "@/server/auth/session";
import { getPersonaNavItems } from "@/modules/personas/domain/permissions";
import { PersonaShell } from "@/modules/personas/components/PersonaShell";
import "../../(learner)/dashboard/student-dashboard.css";

export const dynamic = "force-dynamic";

export default async function TeacherLayout({ children, params }: {
  children: React.ReactNode; params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireActivePersona(locale, "TEACHER");
  const availableSpaces = await getUserAvailableSpaces(locale, session.user.id, "TEACHER");
  const ar = locale === "ar";
  return <PersonaShell
    locale={locale}
    roleLabel={ar ? "مساحة المكوّن" : "Espace formateur"}
    user={{ name: session.user.name, email: session.user.email }}
    profileHref={`/${locale}/teacher/profil`}
    base={`/${locale}/teacher`}
    items={getPersonaNavItems(locale, "TEACHER")}
    availableSpaces={availableSpaces}
  >{children}</PersonaShell>;
}
