import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requirePrimaryUser } from "@/server/auth/session";
import { resolveOnboardingState, onboardingPathFor } from "@/server/auth/onboarding";
import { safeAppRedirect } from "@/lib/security/safe-redirect";
import { AuthShell } from "@/components/auth/AuthShell";
import { VerificationChannelForm } from "@/components/auth/VerificationChannelForm";

export const dynamic = "force-dynamic";

export default async function VerificationChannelPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { next } = await searchParams;
  const safeNext = next ? safeAppRedirect(next, locale, "") : "";

  const session = await requirePrimaryUser(locale);
  const state = await resolveOnboardingState();
  if (state.state !== "ASSURANCE_REQUIRED") {
    redirect(onboardingPathFor(locale, state, safeNext || null));
  }

  return (
    <AuthShell locale={locale} mode="login" authenticatedEmail={session.user.email}>
      <VerificationChannelForm locale={locale} nextOverride={safeNext || undefined} />
    </AuthShell>
  );
}
