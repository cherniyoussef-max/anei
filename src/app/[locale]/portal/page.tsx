import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { hasAdminConsoleAccess, requireUser } from "@/server/auth/session";
import { getUserPersonas } from "@/server/queries/personas";
import { getUserOrganizationMemberships } from "@/server/queries/organizations";
import { personaPortalPath, type Persona } from "@/modules/personas/domain/permissions";

export const dynamic = "force-dynamic";

export default async function PortalIndexPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const current = await requireUser(locale, `/${locale}/portal`);
  if (await hasAdminConsoleAccess(current.user)) {
    redirect(`/${locale}/admin`);
  }
  const [memberships, orgMemberships] = await Promise.all([
    getUserPersonas(current.user.id),
    getUserOrganizationMemberships(current.user.id),
  ]);
  const primary = memberships.find((row) => row.isPrimary);
  if (primary && primary.status !== "ACTIVE") {
    redirect(`/${locale}/pending-review`);
  }
  if (primary) {
    redirect(`/${locale}${personaPortalPath[primary.persona as Persona]}`);
  }
  const active = memberships.find((row) => row.status === "ACTIVE");
  if (active) {
    redirect(`/${locale}${personaPortalPath[active.persona as Persona]}`);
  }
  if (orgMemberships.length > 0) {
    redirect(`/${locale}/organization`);
  }
  redirect(`/${locale}/dashboard`);
}
