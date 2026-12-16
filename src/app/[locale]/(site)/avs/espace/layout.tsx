import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { buildSpaceShellContext, resolveShellImpersonation } from "@/server/auth/space-shell";
import { AppShell } from "@/components/shell/AppShell";
import "../../../(learner)/dashboard/student-dashboard.css";

export const dynamic = "force-dynamic";

// Placed at /avs/espace, not /avs: `/avs` is already the existing public,
// unauthenticated AVS directory listing page and must keep working
// unchanged. This is the authenticated AVS persona portal, a separate
// concern from the public directory profile (`avsProfiles`).
export default async function AvsPortalLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireActivePersona(locale, "AVS");
  const shell = await buildSpaceShellContext({
    locale,
    userId: session.user.id,
    persona: "AVS",
    profileHref: `/${locale}/avs/espace/profil`,
  });

  return (
    <AppShell
      locale={locale}
      persona={shell.persona}
      roleLabel={shell.roleLabel}
      navAriaLabel={shell.navAriaLabel}
      user={{ name: session.user.name, email: session.user.email }}
      items={shell.items}
      bottomTabs={shell.bottomTabs}
      moreItems={shell.moreItems}
      profileHref={shell.profileHref}
      base={shell.base}
      availableSpaces={shell.availableSpaces}
      notificationCount={shell.notificationCount}
      impersonation={resolveShellImpersonation(session)}
    >
      {children}
    </AppShell>
  );
}
