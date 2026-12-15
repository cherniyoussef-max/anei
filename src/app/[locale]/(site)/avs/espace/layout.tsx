import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { getUserAvailableSpaces } from "@/server/auth/session";
import { getPersonaNavItems } from "@/modules/personas/domain/permissions";
import { PersonaShell } from "@/modules/personas/components/PersonaShell";
import "../../../(learner)/dashboard/student-dashboard.css";

export const dynamic = "force-dynamic";

// Placed at /avs/espace, not /avs: `/avs` is already the existing public,
// unauthenticated AVS directory listing page and must keep working
// unchanged. This is the authenticated AVS persona portal, a separate
// concern from the public directory profile (`avsProfiles`).
export default async function AvsPortalLayout({ children, params }: {
  children: React.ReactNode; params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireActivePersona(locale, "AVS");
  const availableSpaces = await getUserAvailableSpaces(locale, session.user.id, "AVS");
  const ar = locale === "ar";
  return <PersonaShell
    locale={locale}
    roleLabel={ar ? "مساحة مرافق الحياة المدرسية" : "Espace AVS"}
    user={{ name: session.user.name, email: session.user.email }}
    profileHref={`/${locale}/avs/espace/profil`}
    base={`/${locale}/avs/espace`}
    items={getPersonaNavItems(locale, "AVS")}
    availableSpaces={availableSpaces}
  >{children}</PersonaShell>;
}
