import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { safeAppRedirect } from "@/lib/security/safe-redirect";
import { resolveOnboardingState, onboardingPathFor } from "@/server/auth/onboarding";
import { AuthShell } from "@/components/auth/AuthShell";
import { RegisterWizard } from "@/components/auth/RegisterWizard";
import { googleAuthConfigured } from "@/server/env";

export const dynamic = "force-dynamic";

export default async function RegisterPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string }>;
}) {
  const [{ locale }, sp] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  const safeNext = sp.next ? safeAppRedirect(sp.next, locale, "") : "";
  const state = await resolveOnboardingState();
  if (state.state !== "UNAUTHENTICATED") {
    redirect(onboardingPathFor(locale, state, safeNext || null));
  }

  return (
    <AuthShell locale={locale} mode="register">
      <RegisterWizard locale={locale} googleConfigured={googleAuthConfigured} />
    </AuthShell>
  );
}
