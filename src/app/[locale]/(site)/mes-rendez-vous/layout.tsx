import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireUser } from "@/server/auth/session";
import { resolveShellImpersonation, resolveUserCurrentSpaceShell } from "@/server/auth/space-shell";
import { AppShell } from "@/components/shell/AppShell";
import "../../(learner)/dashboard/student-dashboard.css";

export const dynamic = "force-dynamic";

export default async function MyAppointmentsLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireUser(locale, `/${locale}/mes-rendez-vous`);
  const shell = await resolveUserCurrentSpaceShell({
    locale,
    userId: session.user.id,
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
