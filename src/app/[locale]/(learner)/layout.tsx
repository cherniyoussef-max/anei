import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireUser } from "@/server/auth/session";
import { buildSpaceShellContext, resolveUserCurrentSpaceShell } from "@/server/auth/space-shell";
import { AppShell } from "@/components/shell/AppShell";
import "./dashboard/student-dashboard.css";

export default async function LearnerLayout({
  children,
  params,
}: Readonly<{
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}>) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireUser(locale);

  const reqHeaders = await headers();
  const pathname = reqHeaders.get("x-anei-pathname") ?? "";
  const isSharedNotifications =
    pathname === `/${locale}/dashboard/notifications` ||
    pathname.startsWith(`/${locale}/dashboard/notifications/`);

  const shellContext = isSharedNotifications
    ? await resolveUserCurrentSpaceShell({ locale, userId: session.user.id })
    : await buildSpaceShellContext({
        locale,
        userId: session.user.id,
        persona: "STUDENT",
        profileHref: `/${locale}/dashboard/profil`,
      });

  const impersonation = (session as unknown as {
    impersonation?: {
      active: boolean;
      mode?: string;
      impersonatorId: string;
      impersonatorName: string;
      impersonatorEmail: string;
    };
  }).impersonation;

  return (
    <AppShell
      locale={locale}
      persona={shellContext.persona}
      roleLabel={shellContext.roleLabel}
      navAriaLabel={shellContext.navAriaLabel}
      user={{ name: session.user.name, email: session.user.email }}
      items={shellContext.items}
      bottomTabs={shellContext.bottomTabs}
      moreItems={shellContext.moreItems}
      profileHref={shellContext.profileHref}
      base={shellContext.base}
      availableSpaces={shellContext.availableSpaces}
      notificationCount={shellContext.notificationCount}
      impersonation={impersonation?.mode === "preview" ? undefined : impersonation}
      showWebinarBanner={shellContext.persona === "STUDENT"}
    >
      {children}
    </AppShell>
  );
}
