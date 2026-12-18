import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { PublicCvSettingsView } from "@/components/public-cv/PublicCvSettingsView";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const ar = locale === "ar";
  return {
    title: ar ? "سيرتي العامة · مساحة الأخصائي | ANEI" : "Mon CV public · Espace Spécialiste | ANEI",
  };
}

export default async function SpecialistPublicCvPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireActivePersona(locale, "SPECIALIST");

  return <PublicCvSettingsView locale={locale} userId={session.user.id} persona="SPECIALIST" />;
}
