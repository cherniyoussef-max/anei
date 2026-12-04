import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireUser } from "@/server/auth/session";
import { hasActivePersona } from "@/server/queries/personas";

export default async function LegacyWorkspace({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireUser(locale);
  if (await hasActivePersona(session.user.id, "AVS")) redirect(`/${locale}/avs/espace`);
  redirect(`/${locale}/specialist/consultations`);
}
