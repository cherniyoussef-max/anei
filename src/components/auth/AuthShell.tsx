"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import type { Locale } from "@/types";
import { AneiLogo } from "@/components/brand/AneiLogo";
import { ArrowLeft, X } from "lucide-react";

interface AuthShellProps {
  locale: Locale;
  mode: "login" | "register" | "recovery";
  children: ReactNode;
}

export function AuthShell({ locale, mode, children }: AuthShellProps) {
  const pathname = usePathname();
  const ar = locale === "ar";

  const switchHref = mode === "login" ? `/${locale}/inscription` : `/${locale}/connexion`;
  const switchLabel = mode === "register"
    ? (ar ? "لديك حساب بالفعل؟ تسجيل الدخول ←" : "Déjà un compte ? Se connecter →")
    : mode === "recovery"
    ? (ar ? "تذكرت كلمة المرور؟ تسجيل الدخول ←" : "Mot de passe retrouvé ? Se connecter →")
    : (ar ? "جديد في الأكاديمية؟ إنشاء حساب ←" : "Nouveau sur ANEI ? Créer un compte →");

  return (
    <div className="min-h-screen bg-white text-[#0A192F] flex flex-col selection:bg-[#0A192F] selection:text-white">
      {/* Floating Minimalist Header */}
      <header className="h-20 shrink-0 px-4 sm:px-10 flex items-center justify-between border-b border-slate-100 bg-white sticky top-0 z-40">
        {/* Start: Back/Close & Emblem */}
        <div className="flex items-center gap-2 sm:gap-4">
          <Link
            href={`/${locale}`}
            className="grid size-11 shrink-0 place-items-center -ms-2 text-slate-500 hover:text-[#0A192F] transition-colors rounded-lg focus-visible:outline-2 focus-visible:outline-[#0056D2]"
            aria-label={ar ? "العودة إلى الصفحة الرئيسية" : "Retour à l'accueil"}
            title={ar ? "العودة إلى الصفحة الرئيسية" : "Retour à l'accueil"}
          >
            <ArrowLeft className="w-5 h-5 rtl:rotate-180 hidden sm:block" />
            <X className="w-5 h-5 sm:hidden" />
          </Link>

          <Link
            href={`/${locale}`}
            className="inline-flex min-h-11 items-center focus-visible:outline-2 focus-visible:outline-[#0056D2] rounded-md"
            aria-label="ANEI"
          >
            <AneiLogo locale={locale} variant="mark" withText={false} height={34} />
          </Link>
        </div>

        {/* End: Language Toggle & Contextual Link */}
        <div className="flex items-center gap-5 sm:gap-7 text-sm font-medium">
          <Link
            href={switchHref}
            className="text-slate-600 hover:text-[#0A192F] font-semibold transition-colors hidden sm:inline-flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-[#0056D2] rounded-md"
          >
            {switchLabel}
          </Link>

          {/* Minimalist Language Switcher */}
          <div className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-slate-600" role="group" aria-label={ar ? "اللغة" : "Langue"}>
            <Link
              href={pathname?.replace(`/${locale}`, "/fr") || "/fr/connexion"}
              lang="fr"
              hrefLang="fr"
              aria-current={locale === "fr" ? "true" : undefined}
              className={`grid min-h-9 min-w-9 place-items-center rounded transition-colors ${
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
              className={`grid min-h-9 min-w-9 place-items-center rounded transition-colors font-arabic ${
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

      {/* Main Central Step Container */}
      <div className={`flex flex-1 flex-col justify-center px-4 sm:px-6 ${mode === "register" ? "py-6 sm:py-10" : "py-8 sm:py-12"}`}>
        <div className={`mx-auto w-full ${mode === "register" ? "max-w-[960px]" : "max-w-[580px]"}`}>
          {children}
        </div>
      </div>

      {/* Discreet Bottom Bar on Mobile */}
      <footer className="sm:hidden border-t border-slate-100 py-4 px-6 text-center text-xs text-slate-500">
        <Link href={switchHref} className="font-semibold text-[#0056D2]">
          {switchLabel}
        </Link>
      </footer>
    </div>
  );
}
