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
    title: ar ? "فضاء المؤسسة الشريكة | ANEI" : "Espace Établissement partenaire | ANEI",
    description: ar
      ? "إدارة الشراكة المؤسساتية ومتابعة طلبات التدخل والتكوين وأداة التقييم الذاتي للشمول."
      : "Espace institutionnel pour les collèges, lycées et écoles partenaires d'ANEI.",
  };
}

export default async function WorkspaceOverview({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await getSession();
  const target = `/${locale}/organization/partenariat`;
  if (session && await hasActivePersona(session.user.id, "ORGANIZATION")) redirect(target);
  const steps = ar ? ["طلب تدخل", "متابعة الرد والموعد"] : ["Demander une intervention", "Suivre la réponse et le rendez-vous"];
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-6 py-16">
      <h1 className="text-3xl font-bold">{ar ? "فضاء المؤسسة" : "Espace établissement"}</h1>
      <ol className="list-decimal space-y-2 ps-6">{steps.map(step => <li key={step}>{step}</li>)}</ol>
      <Link className="inline-flex min-h-11 items-center rounded-lg bg-[#0b1f4b] px-4 font-semibold text-white"
        href={session ? `/${locale}/dashboard` : `/${locale}/connexion?callbackUrl=${encodeURIComponent(target)}`}>
        {session ? ar ? "فتح مساحتي" : "Ouvrir mon espace" : ar ? "تسجيل الدخول" : "Se connecter"}
      </Link>
    </main>
  );
}
