import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requirePersona } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function PortalOrganizationEntryPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requirePersona(locale, "ORGANIZATION");
  redirect(`/${locale}/organization`);
}
