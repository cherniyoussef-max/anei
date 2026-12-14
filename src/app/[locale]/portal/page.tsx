import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireUser } from "@/server/auth/session";
import { getUserPersonas } from "@/server/queries/personas";
import { personaPortalPath, type Persona } from "@/modules/personas/domain/permissions";

export const dynamic = "force-dynamic";

export default async function PortalIndexPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const current = await requireUser(locale, `/${locale}/portal`);
  if (["ADMIN", "SUPER_ADMIN"].includes(String(current.user.role))) {
    redirect(`/${locale}/admin`);
  }
  const memberships = await getUserPersonas(current.user.id);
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
  redirect(`/${locale}/dashboard`);
}
