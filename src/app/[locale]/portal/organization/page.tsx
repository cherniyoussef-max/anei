import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireOrganizationAccess } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function PortalOrganizationEntryPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireOrganizationAccess(locale, `/${locale}/portal/organization`);
  redirect(`/${locale}/organization`);
}
