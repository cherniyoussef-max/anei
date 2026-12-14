import { hasActivePersona } from "@/server/queries/personas";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { PersonaShell } from "@/modules/personas/components/PersonaShell";
import "../../(learner)/dashboard/student-dashboard.css";

export const dynamic = "force-dynamic";

export default async function SpecialistLayout({ children, params }: {
  children: React.ReactNode; params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireActivePersona(locale, "SPECIALIST");
  const ar = locale === "ar";
  const canStudy = await hasActivePersona(session.user.id, "STUDENT");
  return <PersonaShell
    locale={locale}
    roleLabel={ar ? "مساحة الأخصائي" : "Espace spécialiste"}
    user={{ name: session.user.name, email: session.user.email }}
    profileHref={`/${locale}/specialist/profil`}
    base={`/${locale}/specialist`}
    items={[
      { href: `/${locale}/specialist`, icon: "LayoutDashboard", fr: "Vue d’ensemble", ar: "نظرة عامة" },
      { href: `/${locale}/specialist/patients`, icon: "Users", fr: "Patients", ar: "المتعلّمون" },
      { href: `/${locale}/specialist/demandes`, icon: "Inbox", fr: "Demandes de suivi", ar: "طلبات المتابعة" },
      { href: `/${locale}/specialist/consultations`, icon: "Inbox", fr: "Consultations", ar: "الاستشارات" },
      { href: `/${locale}/specialist/interventions`, icon: "Contact", fr: "Interventions", ar: "التدخلات" },
      { href: `/${locale}/specialist/messages`, icon: "MessageSquare", fr: "Messagerie", ar: "الرسائل" },
      ...(canStudy ? [{ href: `/${locale}/dashboard?view=learner`, icon: "GraduationCap" as const, fr: "Mes formations", ar: "تعلّمي" }] : []),
    ]}
  >{children}</PersonaShell>;
}
