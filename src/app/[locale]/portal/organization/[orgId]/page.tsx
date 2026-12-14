import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireOrgMembership, requirePersona } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function PortalOrganizationTenantEntryPage({
  params,
}: {
  params: Promise<{ locale: string; orgId: string }>;
}) {
  const { locale, orgId } = await params;
  if (!isLocale(locale)) notFound();
  await requirePersona(locale, "ORGANIZATION");
  await requireOrgMembership(locale, orgId, "VIEWER");
  redirect(`/${locale}/organization/${encodeURIComponent(orgId)}`);
}
