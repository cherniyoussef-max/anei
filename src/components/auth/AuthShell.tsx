"use client";

import Link from "next/link";
import Image from "next/image";
import "./auth-experience.css";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import type { Locale } from "@/types";
import { authClient } from "@/lib/auth-client";
import { AneiLogo } from "@/components/brand/AneiLogo";
import { DirectionalIcon } from "@/components/ui/Icon";
import { ArrowLeft, LogOut, X } from "lucide-react";

interface AuthShellProps {
  locale: Locale;
  mode: "login" | "register" | "recovery";
  children: ReactNode;
  authenticatedEmail?: string | null;
}

function maskEmail(value: string) {
  const [local, domain] = value.split("@");
  if (!local || !domain) return value;
  const left = local.length <= 1 ? "*" : `${local[0]}***`;
  return `${left}@${domain}`;
}

export function AuthShell({ locale, mode, children, authenticatedEmail = null }: AuthShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const ar = locale === "ar";
  const [signingOut, setSigningOut] = useState(false);

  const isAuthenticated = Boolean(authenticatedEmail);
  const maskedEmail = authenticatedEmail ? maskEmail(authenticatedEmail) : null;
  const switchHref = mode === "login" ? `/${locale}/inscription` : `/${locale}/connexion`;
  const switchLabel = mode === "register"
    ? (ar ? "لديك حساب بالفعل؟ تسجيل الدخول ←" : "Déjà un compte ? Se connecter →")
    : mode === "recovery"
    ? (ar ? "تذكرت كلمة المرور؟ تسجيل الدخول ←" : "Mot de passe retrouvé ? Se connecter →")
    : (ar ? "جديد في الأكاديمية؟ إنشاء حساب ←" : "Nouveau sur ANEI ? Créer un compte →");

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await authClient.signOut();
    } catch {
      // Proceed cleanly back to connexion
    }
    router.replace(`/${locale}/connexion`);
    router.refresh();
  }

  return (
    <div data-auth-mode={mode} className="anei-auth-shell min-h-screen bg-white text-[#0A192F] flex flex-col selection:bg-[#0A192F] selection:text-white">
      {/* Floating Minimalist Header */}
      <header className="anei-auth-header h-20 shrink-0 px-4 sm:px-10 flex items-center justify-between border-b border-slate-100 bg-white sticky top-0 z-40">
        {/* Start: Back/Close & Emblem */}
        <div className="flex items-center gap-2 sm:gap-4">
          <Link
            href={`/${locale}`}
            className="grid size-11 shrink-0 place-items-center -ms-2 text-slate-500 hover:text-[#0A192F] transition-colors rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--brand-primary)]"
            aria-label={ar ? "العودة إلى الصفحة الرئيسية" : "Retour à l'accueil"}
            title={ar ? "العودة إلى الصفحة الرئيسية" : "Retour à l'accueil"}
          >
            <DirectionalIcon icon={ArrowLeft} className="w-5 h-5 hidden sm:block" />
            <X className="w-5 h-5 sm:hidden" />
          </Link>

          <Link
            href={`/${locale}`}
            className="inline-flex min-h-11 items-center focus-visible:outline-2 focus-visible:outline-[var(--brand-primary)] rounded-md"
            aria-label="ANEI"
          >
            <AneiLogo locale={locale} variant="mark" withText={false} height={34} />
          </Link>
        </div>

        {/* End: Language Toggle & Contextual Link / Account Switch */}
        <div className="flex items-center gap-4 sm:gap-7 text-sm font-medium">
          {isAuthenticated ? (
            <div className="hidden sm:inline-flex items-center gap-3">
              <span className="text-xs text-slate-600 font-sans truncate max-w-[200px]">
                <bdi dir="ltr">{maskedEmail}</bdi>
              </span>
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#0A192F] transition-colors cursor-pointer"
              >
                <DirectionalIcon icon={LogOut} className="w-3.5 h-3.5" />
                <span>{ar ? "تبديل الحساب" : "Changer de compte"}</span>
              </button>
            </div>
          ) : (
            <Link
              href={switchHref}
              className="text-slate-600 hover:text-[#0A192F] font-semibold transition-colors hidden sm:inline-flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-[var(--brand-primary)] rounded-md"
            >
              {switchLabel}
            </Link>
          )}

          {/* Minimalist Language Switcher */}
          <div className={`flex items-center gap-1 text-xs font-semibold ${ar ? "" : "uppercase tracking-wider"} text-slate-600`} role="group" aria-label={ar ? "اللغة" : "Langue"}>
            <Link
              href={pathname?.replace(`/${locale}`, "/fr") || "/fr/connexion"}
              lang="fr"
              hrefLang="fr"
              aria-current={locale === "fr" ? "true" : undefined}
              className={`grid min-h-11 min-w-11 place-items-center rounded transition-colors ${
                locale === "fr"
                  ? "text-[#0A192F] font-bold bg-slate-100"
                  : "hover:text-[#0A192F]"
              }`}
            >
              FR
            </Link>
            <span aria-hidden="true" className="text-slate-300">|</span>
            <Link
              href={pathname?.replace(`/${locale}`, "/ar") || "/ar/connexion"}
              lang="ar"
              hrefLang="ar"
              aria-current={locale === "ar" ? "true" : undefined}
              className={`grid min-h-11 min-w-11 place-items-center rounded transition-colors font-arabic ${
                locale === "ar"
                  ? "text-[#0A192F] font-bold bg-slate-100"
                  : "hover:text-[#0A192F]"
              }`}
            >
              عربي
            </Link>
          </div>
        </div>
      </header>

      <div className="anei-auth-main">
        {mode === "login" ? (
          <div className="anei-auth-login-layout">
            <div className="anei-auth-login-form">
              {children}
              {!isAuthenticated ? (
                <div className="sm:hidden mt-5 pt-4 border-t border-slate-100 text-center text-xs text-slate-600">
                  <Link
                    href={switchHref}
                    className="inline-flex min-h-[44px] items-center justify-center font-semibold text-[var(--brand-primary)] hover:underline"
                  >
                    {switchLabel}
                  </Link>
                </div>
              ) : null}
            </div>
            <div className="anei-auth-login-photo">
              <Image src="/media/home-photography/workshop.webp" alt="" fill sizes="(min-width: 900px) 42vw, 1px" />
            </div>
          </div>
        ) : (
          <div className={mode === "register" ? "anei-auth-register-layout" : "anei-auth-recovery-layout"}>{children}</div>
        )}
      </div>

      {/* Discreet Bottom Bar on Mobile (non-login modes; login places link right under submit) */}
      {(mode !== "login" || isAuthenticated) && (
        <footer className="sm:hidden border-t border-slate-100 py-4 px-6 text-center text-xs text-slate-500">
          {isAuthenticated ? (
            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="min-h-[44px] font-semibold text-[var(--brand-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <DirectionalIcon icon={LogOut} className="w-3.5 h-3.5" />
              <span>{ar ? "تبديل الحساب" : "Changer de compte"}</span>
            </button>
          ) : (
            <Link href={switchHref} className="inline-flex min-h-[44px] items-center font-semibold text-[var(--brand-primary)]">
              {switchLabel}
            </Link>
          )}
        </footer>
      )}
    </div>
  );
}
