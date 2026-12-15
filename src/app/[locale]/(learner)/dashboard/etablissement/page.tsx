import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function LegacyWorkspace({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireActivePersona(locale, "ORGANIZATION");
  redirect(`/${locale}/organization/partenariat`);
}
