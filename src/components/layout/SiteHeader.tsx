"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { Search } from "lucide-react";
import type { Locale } from "@/types";
import { MobileMenu } from "@/components/interactive/MobileMenu";
import { AccountActions, type InitialAccountUser } from "@/components/auth/AccountActions";

export function SiteHeader({ locale, initialUser }: { locale: Locale; initialUser?: InitialAccountUser }) {
  const pathname = usePathname();
  const ar = locale === "ar";
  const isHome = pathname === `/${locale}` || pathname === `/${locale}/`;

  const homeLinks = [
    ["", ar ? "الرئيسية" : "Accueil"],
    ["formations", ar ? "التكوين" : "Formations"],
    ["bibliotheque", ar ? "المكتبة" : "Bibliothèque"],
    ["avs", ar ? "المرافق المدرسي (AVS)" : "Accompagnement (AVS)"],
    ["specialistes", ar ? "الأخصائيون" : "Spécialistes"],
    ["webinaires", ar ? "الندوات" : "Webinaires"],
    ["actualites", ar ? "الأخبار" : "Actualités"],
    ["contact", ar ? "اتصل بنا" : "Contact"],
  ] as const;

  const links = isHome ? homeLinks : ([
    ["formations", ar ? "التكوين" : "Formations"],
    ["webinaires", ar ? "الندوات" : "Webinaires"],
    ["bibliotheque", ar ? "الموارد" : "Ressources"],
    ["avs", ar ? "اعثر على مرافق" : "Trouver un AVS"],
    ["specialistes", ar ? "الأخصائيون" : "Spécialistes"],
    ["actualites", ar ? "الأخبار" : "Actualités"],
  ] as const);

  // Language switch target paths
  const currentSegments = pathname.split("/");
  const arSegments = [...currentSegments];
  arSegments[1] = "ar";
  const arTarget = arSegments.join("/") || "/ar";

  const frSegments = [...currentSegments];
  frSegments[1] = "fr";
  const frTarget = frSegments.join("/") || "/fr";

  return (
    <header className={`navbar-root prototype-navbar bg-white ${isHome ? "prototype-navbar-home" : "prototype-navbar-editorial"}`}>
      <div className="prototype-navbar-inner w-full mx-auto px-4 sm:px-6 h-full flex items-center justify-between gap-3">
        {/* Left: Always visible Logo + Navigation links */}
        <div className="flex items-center gap-4 xl:gap-7 shrink-0">
          <Link
            href={`/${locale}`}
            prefetch={true}
            className="site-brand-link flex items-center gap-2.5 shrink-0 hover:opacity-90 transition-opacity"
            aria-label={ar ? "الرئيسية ANEI" : "Accueil ANEI"}
          >
            <Image
              src={isHome ? "/brand/anei-mark-trimmed-2x.webp" : "/media/home-v5/logo-nav.png"}
              alt="ANEI"
              width={isHome ? 304 : 420}
              height={isHome ? 160 : 222}
              priority
              unoptimized
              className="h-[40px] sm:h-[44px] w-auto object-contain shrink-0"
            />
            {!isHome && <span className="prototype-header-wordmark"><strong>ANEI</strong><small>{ar ? "التربية الدامجة" : "Éducation inclusive"}</small></span>}
          </Link>

          <nav
            className="prototype-site-nav hidden xl:flex items-center gap-2.5 2xl:gap-4 shrink-0"
            aria-label={ar ? "التنقل الرئيسي" : "Navigation principale"}
          >
            {links.map(([segment, label]) => {
              const href = segment ? `/${locale}/${segment}` : `/${locale}`;
              const isActive = segment ? pathname === href || pathname.startsWith(`${href}/`) : isHome;
              return (
                <Link
                  key={segment || "home"}
                  href={href}
                  prefetch={true}
                  className={`relative py-1 text-[13px] 2xl:text-[13.5px] font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b1f4b] focus-visible:ring-offset-2 rounded ${
                    isActive
                      ? "text-[#0b1f4b] font-bold after:absolute after:bottom-0 after:inset-x-0 after:h-[2px] after:bg-[#b8923a]"
                      : "text-[#46557a] hover:text-[#0b1f4b] hover:after:absolute hover:after:bottom-0 hover:after:inset-x-0 hover:after:h-[2px] hover:after:bg-[#b8923a]"
                  }`}
                  aria-current={isActive ? "page" : undefined}
                >
                  {label}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Right: Search, Divider, AR | FR, User account icon */}
        <div className="navbar-actions flex items-center gap-2.5 sm:gap-3.5 shrink-0 z-10">
          <Link
            href={`/${locale}/formations#course-search`}
            prefetch={true}
            className="navbar-search-btn hidden sm:inline-flex h-11 w-11 items-center justify-center rounded-full text-[#0b1f4b] hover:bg-[#eef4fc] transition-colors shrink-0"
            aria-label={ar ? "البحث عن دورة أو مورد" : "Rechercher une formation ou un sujet"}
          >
            <Search size={18} strokeWidth={1.8} />
          </Link>

          <span className="navbar-divider w-[1px] h-5 bg-[#dde9f8] shrink-0 hidden sm:block" aria-hidden="true" />

          {/* AR | FR Language Switcher Pill */}
          <div
            className="navbar-lang-switch flex min-h-10 items-center gap-0.5 p-0.5 rounded-full bg-[#f1f5f9] border border-[#dde9f8] text-[12.5px] font-semibold text-[#5b6b90] shrink-0"
            role="group"
            aria-label={ar ? "تغيير اللغة" : "Changer de langue"}
            dir="ltr"
          >
            <Link
              href={arTarget}
              prefetch={true}
              className={`grid min-h-8 min-w-8 place-items-center px-1 rounded-full transition-colors ${
                locale === "ar"
                  ? "bg-[#0b1f4b] text-white shadow-xs font-bold"
                  : "text-[#5b6b90] hover:text-[#0b1f4b]"
              }`}
              lang="ar"
              hrefLang="ar"
              aria-current={locale === "ar" ? "true" : undefined}
            >
              AR
            </Link>
            <Link
              href={frTarget}
              prefetch={true}
              className={`grid min-h-8 min-w-8 place-items-center px-1 rounded-full transition-colors ${
                locale === "fr"
                  ? "bg-[#0b1f4b] text-white shadow-xs font-bold"
                  : "text-[#5b6b90] hover:text-[#0b1f4b]"
              }`}
              lang="fr"
              hrefLang="fr"
              aria-current={locale === "fr" ? "true" : undefined}
            >
              FR
            </Link>
          </div>

          <AccountActions locale={locale} initialUser={initialUser} publicStyle={isHome ? "home" : "editorial"} />

          <div className="xl:hidden shrink-0">
            <MobileMenu locale={locale} />
          </div>
        </div>
      </div>
    </header>
  );
}
