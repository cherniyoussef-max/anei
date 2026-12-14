import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona, requireOrgMembership } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function OrganizationTenantLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string; orgId: string }>;
}) {
  const { locale, orgId } = await params;
  if (!isLocale(locale)) notFound();
  await requireActivePersona(locale, "ORGANIZATION");
  await requireOrgMembership(locale, orgId, "VIEWER");
  return <>{children}</>;
}
