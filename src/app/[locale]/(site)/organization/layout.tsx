import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireOrganizationAccess } from "@/server/auth/session";
import { buildSpaceShellContext, resolveShellImpersonation } from "@/server/auth/space-shell";
import { AppShell } from "@/components/shell/AppShell";
import "../../(learner)/dashboard/student-dashboard.css";

export const dynamic = "force-dynamic";

export default async function OrganizationLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { session, memberships, hasOrganizationPersona, profileHref } =
    await requireOrganizationAccess(locale);

  const shell = await buildSpaceShellContext({
    locale,
    userId: session.user.id,
    persona: "ORGANIZATION",
    hasOrganizationPersona: hasOrganizationPersona ? true : false,
    firstOrgId: memberships[0]?.organization.id,
    profileHref,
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
