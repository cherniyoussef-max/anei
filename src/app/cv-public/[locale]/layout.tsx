import { notFound } from "next/navigation";
import { headers, cookies } from "next/headers";
import { isLocale } from "@/lib/i18n";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { auth } from "@/server/auth";
import { getUserPersonas } from "@/server/queries/personas";
import { resolveUserHomePath } from "@/lib/security/safe-redirect";
import type { InitialAccountUser } from "@/components/auth/AccountActions";
import { GlobalWebinarBanner } from "@/components/student/GlobalWebinarBanner";
import { getPushedLiveWebinars } from "@/server/queries/live";
import type { Locale } from "@/types";
import { RouteProgressBar } from "@/components/ui/RouteProgressBar";
import "../../[locale]/(site)/public-theme.css";
import "../../[locale]/(site)/public-reference.css";
import "../../[locale]/(site)/public-home.css";
import "../../[locale]/(site)/academy-home.css";
import "../../[locale]/(site)/prototype-public.css";
import "../../[locale]/(site)/public-footer.css";

export default async function PublicCvGroupLayout({
  children,
  params,
}: Readonly<{ children: React.ReactNode; params: Promise<{ locale: string }> }>) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const reqHeaders = await headers();

  let initialUser: InitialAccountUser = null;
  const cookieStore = await cookies();
  const hasAuthCookie = cookieStore.getAll().some((c) => c.name.includes("session_token"));

  if (hasAuthCookie) {
    try {
      const session = await auth.api.getSession({ headers: reqHeaders });
      if (session?.user) {
        const memberships = await getUserPersonas(session.user.id);
        const primary = memberships.find((m) => m.isPrimary);
        const primaryPersona = primary?.persona ?? null;
        const profileType = (session.user as { profileType?: string }).profileType;
        const portalHref = resolveUserHomePath(locale, {
          role: session.user.role,
          primaryPersona,
          profileType,
        });

        initialUser = {
          name: session.user.name,
          email: session.user.email,
          role: String(session.user.role),
          primaryPersona,
          profileType,
          portalHref,
        };
      }
    } catch {
      // Graceful fallback
    }
  }

  let pushedWebinars: Awaited<ReturnType<typeof getPushedLiveWebinars>> = [];
  try {
    pushedWebinars = await getPushedLiveWebinars();
  } catch {
    // Graceful fallback
  }

  return (
    <div className="app-shell" dir={locale === "ar" ? "rtl" : "ltr"} lang={locale}>
      <RouteProgressBar />
      <div className="public-experience">
        <div className="sticky top-0 z-50">
          <div className="prototype-public-live">
            <GlobalWebinarBanner locale={locale as Locale} initialSessions={pushedWebinars} placement="public" />
          </div>
          <SiteHeader locale={locale} initialUser={initialUser} />
        </div>
        <main id="main-content" tabIndex={-1}>{children}</main>
        <SiteFooter locale={locale} />
      </div>
    </div>
  );
}
