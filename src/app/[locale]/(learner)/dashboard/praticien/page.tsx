import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona, requireUser } from "@/server/auth/session";
import { hasActivePersona } from "@/server/queries/personas";

export const dynamic = "force-dynamic";

export default async function LegacyWorkspace({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireUser(locale, `/${locale}/dashboard/praticien`);
  if (await hasActivePersona(session.user.id, "AVS")) redirect(`/${locale}/avs/espace`);
  await requireActivePersona(locale, "SPECIALIST");
  redirect(`/${locale}/specialist/consultations`);
}
