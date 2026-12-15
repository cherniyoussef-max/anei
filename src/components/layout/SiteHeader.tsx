"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { Building2, ChevronDown, Phone, Search, X } from "lucide-react";
import type { Locale } from "@/types";
import { t } from "@/lib/i18n";
import { INSTITUTION } from "@/lib/config/institution";
import { MobileMenu } from "@/components/interactive/MobileMenu";
import { AccountActions, type InitialAccountUser } from "@/components/auth/AccountActions";

export function SiteHeader({
  locale,
  initialUser,
}: {
  locale: Locale;
  initialUser?: InitialAccountUser;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";
  const c = t(locale);
  const isHome = pathname === `/${locale}` || pathname === `/${locale}/`;

  const [prevPathname, setPrevPathname] = useState(pathname);
  const [searchQuery, setSearchQuery] = useState("");
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [formationsOpen, setFormationsOpen] = useState(false);

  if (pathname !== prevPathname) {
    setPrevPathname(pathname);
    if (formationsOpen) setFormationsOpen(false);
    if (mobileSearchOpen) setMobileSearchOpen(false);
  }

  const desktopSearchRef = useRef<HTMLInputElement>(null);
  const mobileSearchRef = useRef<HTMLInputElement>(null);
  const mobileSearchBtnRef = useRef<HTMLButtonElement>(null);
  const formationsWrapRef = useRef<HTMLDivElement>(null);
  const formationsBtnRef = useRef<HTMLButtonElement>(null);

  const secondaryLinks = [
    ["bibliotheque", c.nav.library],
    ["avs", c.nav.avs],
    ["specialistes", c.nav.specialists],
    ["webinaires", c.nav.webinars],
    ["actualites", c.nav.news],
    ["about", c.nav.about],
  ] as const;

  const formationItems = [
    {
      href: `/${locale}/formations`,
      label: ar ? "جميع الدورات التكوينية" : en ? "All courses" : "Toutes les formations",
    },
    {
      href: `/${locale}/formations?category=inclusion`,
      label: ar ? "الدمج المدرسي الشامل" : en ? "School inclusion" : "Inclusion scolaire",
    },
    {
      href: `/${locale}/formations?category=autisme`,
      label: ar ? "طيف التوحد (TSA)" : en ? "Autism spectrum (ASD)" : "Autisme (TSA)",
    },
    {
      href: `/${locale}/formations?price=free`,
      label: ar ? "تكوينات مجانية" : en ? "Free courses" : "Formations gratuites",
    },
    {
      href: `/${locale}/formations?category=formation-continue`,
      label: ar ? "التكوين المستمر والشهادات" : en ? "Continuing education" : "Formation continue certifiante",
    },
  ];

  // Language switch target paths preserving route segments
  const currentSegments = pathname.split("/");
  const arSegments = [...currentSegments];
  arSegments[1] = "ar";
  const arTarget = arSegments.join("/") || "/ar";

  const frSegments = [...currentSegments];
  frSegments[1] = "fr";
  const frTarget = frSegments.join("/") || "/fr";

  // Global Ctrl+K / Cmd+K shortcut to focus visible search input (or open mobile search)
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        const desktopInput = desktopSearchRef.current;
        if (desktopInput && desktopInput.offsetParent !== null) {
          desktopInput.focus();
          desktopInput.select();
          return;
        }
        setMobileSearchOpen(true);
        requestAnimationFrame(() => {
          mobileSearchRef.current?.focus();
          mobileSearchRef.current?.select();
        });
      } else if (event.key === "Escape") {
        if (formationsOpen) {
          setFormationsOpen(false);
          formationsBtnRef.current?.focus();
        } else if (mobileSearchOpen) {
          setMobileSearchOpen(false);
          mobileSearchBtnRef.current?.focus();
        }
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [formationsOpen, mobileSearchOpen]);

  // Close Formations dropdown on outside pointer click
  useEffect(() => {
    if (!formationsOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (formationsWrapRef.current && !formationsWrapRef.current.contains(event.target as Node)) {
        setFormationsOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [formationsOpen]);

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = searchQuery.trim().slice(0, 100);
    const targetUrl = trimmed
      ? `/${locale}/formations?q=${encodeURIComponent(trimmed)}`
      : `/${locale}/formations`;
    setMobileSearchOpen(false);
    router.push(targetUrl);
  }

  function toggleMobileSearch() {
    setMobileSearchOpen((prev) => {
      const next = !prev;
      if (next) {
        requestAnimationFrame(() => {
          mobileSearchRef.current?.focus();
        });
      }
      return next;
    });
  }

  const formationsActive =
    pathname === `/${locale}/formations` || pathname.startsWith(`/${locale}/formations/`);

  const searchPlaceholder = ar
    ? "ابحث عن تكوين، دليل، مرافق..."
    : en
      ? "Search courses, guides, AVS..."
      : "Rechercher une formation, un guide, un AVS...";

  const searchAccessibleLabel = ar
    ? "البحث في دورات وموارد ANEI"
    : en
      ? "Search courses, guides and AVS"
      : "Rechercher une formation, un guide ou un AVS";

  return (
    <header
      className={`navbar-root prototype-navbar bg-white border-b border-[#DFE5EE] ${
        isHome ? "prototype-navbar-home" : "prototype-navbar-editorial"
      }`}
    >
      <div className="prototype-navbar-inner w-full mx-auto px-3 sm:px-4 lg:px-6">
        {/* Top row: Brand identity, centered site-wide search, locale switch, Connexion & S'inscrire gratuitement */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-y-2 gap-x-1.5 sm:gap-x-2 lg:gap-x-4 xl:gap-x-5 py-2 sm:py-2.5 min-h-[56px] lg:min-h-[64px]">
          {/* Brand lockup (Start) */}
          <Link
            href={`/${locale}`}
            prefetch={true}
            className="site-brand-link order-1 inline-flex items-center gap-2 lg:gap-3 shrink-0 hover:opacity-95 motion-safe:transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6] rounded-[8px]"
            aria-label={
              ar
                ? "الأكاديمية الوطنية للتربية الدامجة - الرئيسية"
                : en
                  ? "National Academy of Inclusive Education - Home"
                  : "Académie Nationale de l’Éducation Inclusive - Accueil"
            }
          >
            <Image
              src="/brand/anei-mark-trimmed-2x.webp"
              alt="ANEI"
              width={2120}
              height={1117}
              priority
              unoptimized
              className="h-[30px] sm:h-[32px] lg:h-[38px] w-auto object-contain shrink-0"
            />
            <span
              className="hidden min-[400px]:block w-px h-6 lg:h-7 bg-[#DFE5EE] shrink-0"
              aria-hidden="true"
            />
            <span className="min-[400px]:hidden text-[13px] font-bold tracking-tight text-[#0B172A]">
              ANEI
            </span>
            <span className="hidden min-[400px]:flex flex-col justify-center leading-tight min-w-0">
              <span className="text-[12.5px] lg:text-[14px] font-bold tracking-tight text-[#0B172A] whitespace-nowrap">
                {ar ? "الأكاديمية الوطنية" : en ? "National Academy" : "Académie Nationale"}
              </span>
              <span className="text-[10px] lg:text-[11.5px] font-medium text-[#4A5468] whitespace-nowrap mt-0.5">
                {ar
                  ? "للتربية الدامجة"
                  : en
                    ? "of Inclusive Education"
                    : "de l’Éducation Inclusive"}
              </span>
            </span>
          </Link>

          {/* Desktop Search Pill (Center on lg+) */}
          <div className="hidden lg:flex lg:order-2 flex-1 justify-center min-w-0 max-w-[440px] xl:max-w-[470px] mx-auto">
            <form
              action={`/${locale}/formations`}
              method="get"
              role="search"
              onSubmit={handleSearchSubmit}
              className="w-full"
            >
              <label htmlFor="header-site-search" className="sr-only">
                {searchAccessibleLabel}
              </label>
              <div className="public-header-search-pill flex items-center w-full h-[42px] rounded-full border border-[#C9D2DF] bg-[#F8FAFC] hover:border-[#94A3B8] px-3.5 gap-2">
                <button
                  type="submit"
                  className="-ms-1 inline-flex items-center justify-center w-8 h-8 rounded-full text-[#4A5468] hover:text-[#0B172A] shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2559D6]"
                  aria-label={ar ? "تنفيذ البحث" : en ? "Submit search" : "Lancer la recherche"}
                >
                  <Search size={16} strokeWidth={2} aria-hidden="true" />
                </button>
                <input
                  ref={desktopSearchRef}
                  id="header-site-search"
                  type="search"
                  name="q"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  maxLength={100}
                  autoComplete="off"
                  aria-keyshortcuts="Control+k Meta+k"
                  placeholder={searchPlaceholder}
                  className="public-header-search-input w-full min-w-0 bg-transparent text-[13.5px] text-[#0B172A] placeholder:text-[#68758A] focus:outline-none"
                />
                <kbd
                  dir="ltr"
                  className="inline-flex items-center justify-center shrink-0 rounded-[6px] border border-[#DFE5EE] bg-white px-2 py-0.5 text-[11px] font-medium text-[#4A5468] select-none"
                >
                  Ctrl K
                </kbd>
              </div>
            </form>
          </div>

          {/* Search button (mobile/tablet) + segmented عربي/FR switcher */}
          <div className="navbar-actions order-2 lg:order-3 ms-auto lg:ms-0 flex items-center gap-1.5 lg:gap-2.5 shrink-0">
            <button
              ref={mobileSearchBtnRef}
              type="button"
              onClick={toggleMobileSearch}
              aria-expanded={mobileSearchOpen}
              aria-controls="header-mobile-search"
              aria-label={
                mobileSearchOpen
                  ? ar
                    ? "إغلاق شريط البحث"
                    : en
                      ? "Close search bar"
                      : "Fermer la recherche"
                  : searchAccessibleLabel
              }
              className="navbar-search-btn lg:hidden inline-flex items-center justify-center w-11 h-11 rounded-full border border-[#DFE5EE] bg-white text-[#0B172A] hover:bg-[#F1F4F8] motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
            >
              {mobileSearchOpen ? (
                <X size={18} aria-hidden="true" />
              ) : (
                <Search size={18} strokeWidth={2} aria-hidden="true" />
              )}
            </button>

            {/* Segmented عربي | FR Language Pill (full navigation updates html[lang] and html[dir]) */}
            <div
              className="navbar-lang-switch inline-flex items-center gap-0.5 p-0.5 rounded-full bg-[#F6F8FB] border border-[#DFE5EE] min-h-[40px] sm:min-h-[42px] shrink-0"
              role="group"
              aria-label={ar ? "تغيير اللغة" : en ? "Switch language" : "Changer de langue"}
              dir="ltr"
            >
              <a
                href={arTarget}
                className={`inline-flex items-center justify-center min-h-[34px] sm:min-h-[36px] min-w-[36px] sm:min-w-[40px] px-2 sm:px-2.5 rounded-full text-[12px] sm:text-[12.5px] font-semibold motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2559D6] ${
                  locale === "ar"
                    ? "bg-[#0B172A] text-white"
                    : "text-[#4A5468] hover:text-[#0B172A]"
                }`}
                lang="ar"
                hrefLang="ar"
                aria-current={locale === "ar" ? "true" : undefined}
              >
                عربي
              </a>
              <a
                href={frTarget}
                className={`inline-flex items-center justify-center min-h-[34px] sm:min-h-[36px] min-w-[36px] sm:min-w-[38px] px-2 sm:px-2.5 rounded-full text-[12px] sm:text-[12.5px] font-semibold motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2559D6] ${
                  locale === "fr"
                    ? "bg-[#0B172A] text-white"
                    : "text-[#4A5468] hover:text-[#0B172A]"
                }`}
                lang="fr"
                hrefLang="fr"
                aria-current={locale === "fr" ? "true" : undefined}
              >
                FR
              </a>
            </div>
          </div>

          {/* Mobile Menu Trigger (order-3 on xs right after lang; order-5 after account actions on sm..md) */}
          <div className="order-3 sm:order-5 lg:hidden shrink-0">
            <MobileMenu locale={locale} />
          </div>

          {/* Account Actions: wraps cleanly into compact mobile bar (<640px), inline on sm+ */}
          <div className="order-4 w-full sm:w-auto sm:order-4 flex items-center justify-between sm:justify-end pt-2 sm:pt-0 border-t border-[#E8EDF4] sm:border-t-0 shrink-0">
            <AccountActions
              locale={locale}
              initialUser={initialUser}
              publicStyle={isHome ? "home" : "editorial"}
            />
          </div>
        </div>

        {/* Expandable Inline Search Bar on Mobile & Tablet (<1024px) */}
        <div
          id="header-mobile-search"
          hidden={!mobileSearchOpen}
          className={mobileSearchOpen ? "lg:hidden border-t border-[#E8EDF4] py-2.5" : "hidden"}
        >
          <form
            action={`/${locale}/formations`}
            method="get"
            role="search"
            onSubmit={handleSearchSubmit}
            className="flex items-center gap-2"
          >
            <label htmlFor="header-mobile-search-input" className="sr-only">
              {searchAccessibleLabel}
            </label>
            <div className="public-header-search-pill flex items-center flex-1 min-w-0 h-[44px] rounded-full border border-[#C9D2DF] bg-[#F8FAFC] px-3.5 gap-2">
              <Search size={16} className="text-[#4A5468] shrink-0" aria-hidden="true" />
              <input
                ref={mobileSearchRef}
                id="header-mobile-search-input"
                type="search"
                name="q"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                maxLength={100}
                autoComplete="off"
                placeholder={searchPlaceholder}
                className="public-header-search-input w-full min-w-0 bg-transparent text-[14px] text-[#0B172A] placeholder:text-[#68758A] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-full bg-[#0B172A] text-white text-[13px] font-semibold hover:bg-[#142D66] shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
            >
              {ar ? "بحث" : en ? "Search" : "Rechercher"}
            </button>
          </form>
        </div>

        {/* Second row: Desktop Primary Navigation + Opposite Institutional Contact Utilities */}
        <div className="hidden lg:flex items-center justify-between gap-4 border-t border-[#E8EDF4] min-h-[46px]">
          <nav
            className="prototype-site-nav flex items-center gap-3.5 xl:gap-6 min-w-0"
            aria-label={ar ? "التنقل الرئيسي" : en ? "Primary navigation" : "Navigation principale"}
          >
            {/* Formations link + real accessible dropdown submenu */}
            <div ref={formationsWrapRef} className="relative inline-flex items-center shrink-0">
              <Link
                href={`/${locale}/formations`}
                prefetch={true}
                aria-current={formationsActive ? "page" : undefined}
                className={`relative inline-flex items-center min-h-[44px] py-1 text-[13.5px] whitespace-nowrap motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6] rounded ${
                  formationsActive
                    ? "text-[#0B172A] font-bold after:absolute after:bottom-0 after:inset-x-0 after:h-[2px] after:bg-[#A66F24]"
                    : "text-[#2D3A4F] font-semibold hover:text-[#0B172A]"
                }`}
              >
                {c.nav.courses}
              </Link>
              <button
                ref={formationsBtnRef}
                type="button"
                onClick={() => setFormationsOpen((open) => !open)}
                aria-expanded={formationsOpen}
                aria-controls="desktop-formations-menu"
                aria-label={
                  ar
                    ? "قائمة مجالات التكوين"
                    : en
                      ? "Courses categories menu"
                      : "Sous-menu Formations"
                }
                className="inline-flex items-center justify-center w-7 h-10 -me-1 text-[#4A5468] hover:text-[#0B172A] rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
              >
                <ChevronDown
                  size={14}
                  className={`motion-safe:transition-transform duration-150 ${
                    formationsOpen ? "rotate-180 text-[#0B172A]" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>

              {formationsOpen ? (
                <div
                  id="desktop-formations-menu"
                  className="absolute top-full start-0 z-50 mt-1 w-64 rounded-[10px] border border-[#DFE5EE] bg-white p-1.5 shadow-lg"
                >
                  {formationItems.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setFormationsOpen(false)}
                      className="flex items-center min-h-[40px] px-3 py-2 rounded-[8px] text-[13px] font-medium text-[#2D3A4F] hover:bg-[#F6F8FB] hover:text-[#0B172A] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2559D6]"
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>

            {secondaryLinks.map(([segment, label]) => {
              const href = `/${locale}/${segment}`;
              const isActive = pathname === href || pathname.startsWith(`${href}/`);
              return (
                <Link
                  key={segment}
                  href={href}
                  prefetch={true}
                  aria-current={isActive ? "page" : undefined}
                  className={`relative inline-flex items-center min-h-[44px] py-1 text-[13.5px] whitespace-nowrap motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6] rounded ${
                    isActive
                      ? "text-[#0B172A] font-bold after:absolute after:bottom-0 after:inset-x-0 after:h-[2px] after:bg-[#A66F24]"
                      : "text-[#2D3A4F] font-medium hover:text-[#0B172A] hover:after:absolute hover:after:bottom-0 hover:after:inset-x-0 hover:after:h-[2px] hover:after:bg-[#DFE5EE]"
                  }`}
                >
                  {label}
                </Link>
              );
            })}
          </nav>

          {/* Opposite-side institutional utility details */}
          <div className="flex items-center gap-4 xl:gap-5 shrink-0 text-[13px] font-medium text-[#2D3A4F]">
            <Link
              href={`/${locale}/contact?type=school`}
              className="inline-flex items-center gap-1.5 min-h-[40px] hover:text-[#0B172A] whitespace-nowrap rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
            >
              <Building2 size={15} className="text-[#A66F24] shrink-0" aria-hidden="true" />
              <span>{ar ? "المؤسسات" : en ? "Schools" : "Établissements"}</span>
            </Link>
            <a
              href={`tel:${INSTITUTION.phones.national.replaceAll(" ", "")}`}
              className="inline-flex items-center gap-1.5 min-h-[40px] hover:text-[#0B172A] whitespace-nowrap rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
            >
              <Phone size={15} className="text-[#A66F24] shrink-0" aria-hidden="true" />
              <bdi dir="ltr">{INSTITUTION.phones.national}</bdi>
            </a>
          </div>
        </div>
      </div>
    </header>
  );
}
