import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { isLocale } from "@/lib/i18n";
import { getSession } from "@/server/auth/session";
import { hasActivePersona } from "@/server/queries/personas";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const ar = locale === "ar";
  return {
    title: ar ? "فضاء الأخصائي والمستشار | ANEI" : "Espace Spécialiste & Psychologue scolaire | ANEI",
    description: ar
      ? "إدارة طلبات المدارس، برمجة المواعيد، ومشاركة التوجيهات البيداغوجية مع الأساتذة."
      : "Gestion des interventions auprès des établissements scolaires partenaires.",
  };
}

export default async function WorkspaceOverview({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await getSession();
  const target = `/${locale}/specialist/interventions`;
  if (session && await hasActivePersona(session.user.id, "SPECIALIST")) redirect(target);
  const steps = ar ? ["عرض الطلبات المسندة إليك", "جدولة تدخل"] : ["Consulter les demandes qui vous sont attribuées", "Planifier une intervention"];
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-6 py-16">
      <h1 className="text-3xl font-bold">{ar ? "فضاء الأخصائي" : "Espace spécialiste"}</h1>
      <ol className="list-decimal space-y-2 ps-6">{steps.map(step => <li key={step}>{step}</li>)}</ol>
      <Link className="inline-flex min-h-11 items-center rounded-lg bg-[#0b1f4b] px-4 font-semibold text-white"
        href={session ? `/${locale}/dashboard` : `/${locale}/connexion?callbackUrl=${encodeURIComponent(target)}`}>
        {session ? ar ? "فتح مساحتي" : "Ouvrir mon espace" : ar ? "تسجيل الدخول" : "Se connecter"}
      </Link>
    </main>
  );
}
