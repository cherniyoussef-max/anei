"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { Building2, ChevronDown, Phone, Search, X } from "lucide-react";
import type { Locale } from "@/types";
import { t } from "@/lib/i18n";
import { INSTITUTION } from "@/lib/config/institution";
import { MobileMenu } from "@/components/interactive/MobileMenu";
import { AccountActions, type InitialAccountUser } from "@/components/auth/AccountActions";
import { HeaderSearchCombobox } from "@/components/search/HeaderSearchCombobox";
import { LanguageSwitch } from "@/components/shell/LanguageSwitch";

export function SiteHeader({
  locale,
  initialUser,
}: {
  locale: Locale;
  initialUser?: InitialAccountUser;
}) {
  const pathname = usePathname();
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

  // Language switch handled by shared LanguageSwitch component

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
        if (event.defaultPrevented) return;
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

  useEffect(() => {
    if (!mobileSearchOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileSearchOpen]);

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
        {/* Top row: Brand identity, centered site-wide search, locale switch, account/menu */}
        <div className="flex flex-nowrap items-center gap-x-1.5 sm:gap-x-2 lg:gap-x-4 xl:gap-x-5 py-2 sm:py-2.5 min-h-[56px] sm:min-h-[60px] lg:min-h-[64px]">
          {/* Brand lockup (Start) */}
          <Link
            href={`/${locale}`}
            prefetch={true}
            className="site-brand-link order-1 inline-flex items-center gap-1.5 sm:gap-2 lg:gap-3 shrink-0 hover:opacity-95 motion-safe:transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary,#082D55)] rounded-[8px]"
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
              className="h-[24px] min-[360px]:h-[26px] sm:h-[32px] lg:h-[38px] w-auto object-contain shrink-0"
            />
            <span
              className="hidden min-[350px]:block w-px h-5 sm:h-6 lg:h-7 bg-[#DFE5EE] shrink-0"
              aria-hidden="true"
            />
            <span className="min-[350px]:hidden text-[13px] font-bold tracking-tight text-[#0B172A]">
              ANEI
            </span>
            <span className="hidden min-[350px]:flex flex-col justify-center leading-tight min-w-0">
              <span className="text-[11.5px] sm:text-[13px] lg:text-[14px] font-bold tracking-tight text-[#0B172A] whitespace-nowrap">
                {ar ? "الأكاديمية الوطنية" : en ? "National Academy" : "Académie Nationale"}
              </span>
              <span className="text-[9.5px] sm:text-[10.5px] lg:text-[11.5px] font-medium text-[#4A5468] whitespace-nowrap mt-0.5">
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
            <HeaderSearchCombobox
              locale={locale}
              variant="desktop"
              inputId="header-site-search"
              inputRef={desktopSearchRef}
              value={searchQuery}
              onValueChange={setSearchQuery}
              placeholder={searchPlaceholder}
              accessibleLabel={searchAccessibleLabel}
            />
          </div>

          {/* Search button (tablet sm..md) + segmented عربي/FR switcher */}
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
              className="navbar-search-btn hidden sm:inline-flex lg:hidden items-center justify-center w-11 h-11 rounded-[12px] border border-[#DFE5EE] bg-white text-[#0B172A] hover:bg-[#F1F4F8] motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary,#082D55)]"
            >
              {mobileSearchOpen ? (
                <X size={18} aria-hidden="true" />
              ) : (
                <Search size={18} strokeWidth={2} aria-hidden="true" />
              )}
            </button>

            {/* Language Switch: shows the other language ("عربي" on FR, "Français" on AR) */}
            <LanguageSwitch locale={locale} variant="pill" className="navbar-lang-switch px-2 sm:px-3.5" />
          </div>

          {/* Account Actions: on phone (<640px) only shows avatar when signed in; Connexion/S'inscrire live in menu */}
          <div className="order-3 sm:order-4 flex items-center justify-end shrink-0">
            <AccountActions
              locale={locale}
              initialUser={initialUser}
              publicStyle={isHome ? "home" : "editorial"}
            />
          </div>

          {/* Mobile Menu Trigger */}
          <div className="order-4 sm:order-5 lg:hidden shrink-0">
            <MobileMenu locale={locale} />
          </div>
        </div>

        {/* Full-Screen Search Overlay on Tablet (sm..md, 640px..1023px); <640px uses MobileMenu search */}
        {mobileSearchOpen ? (
          <div
            id="header-mobile-search"
            role="dialog"
            aria-modal="true"
            aria-label={searchAccessibleLabel}
            dir={ar ? "rtl" : "ltr"}
            className="lg:hidden fixed inset-0 z-[100] bg-[var(--surface-page-warm,#faf8f5)] flex flex-col"
          >
            <div className="flex items-center gap-2 px-3 py-3 bg-white border-b border-[var(--border-warm,#e5dfd3)]">
              <div className="flex-1 min-w-0">
                <HeaderSearchCombobox
                  locale={locale}
                  variant="mobile-bar"
                  inputId="header-mobile-search-input"
                  inputRef={mobileSearchRef}
                  value={searchQuery}
                  onValueChange={setSearchQuery}
                  onNavigate={() => setMobileSearchOpen(false)}
                  placeholder={searchPlaceholder}
                  accessibleLabel={searchAccessibleLabel}
                  showSubmitButton
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileSearchOpen(false);
                  requestAnimationFrame(() => mobileSearchBtnRef.current?.focus());
                }}
                aria-label={ar ? "إغلاق البحث" : en ? "Close search" : "Fermer la recherche"}
                className="inline-flex items-center justify-center w-11 h-11 rounded-[12px] border border-[var(--border-warm,#e5dfd3)] bg-white text-[#0B1F4B] hover:bg-[#F4EFE6] shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary,#082D55)]"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-4 pt-3 pb-6">
              <p className="text-xs font-medium text-[#586375]">
                {ar
                  ? "اكتب كلمتين أو أكثر للبحث في التكوينات والمكتبة والمرافقين والأخصائيين."
                  : en
                    ? "Type at least 2 characters to search courses, guides, AVS and specialists."
                    : "Saisissez au moins 2 caractères pour rechercher une formation, un guide, un AVS ou un spécialiste."}
              </p>
            </div>
          </div>
        ) : null}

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
                className={`relative inline-flex items-center min-h-[44px] py-1 text-[13.5px] whitespace-nowrap motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary,#082D55)] rounded ${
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
                className="inline-flex items-center justify-center w-7 h-10 -me-1 text-[#4A5468] hover:text-[#0B172A] rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary,#082D55)]"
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
                      className="flex items-center min-h-[40px] px-3 py-2 rounded-[8px] text-[13px] font-medium text-[#2D3A4F] hover:bg-[#F6F8FB] hover:text-[#0B172A] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--brand-primary,#082D55)]"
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
                  className={`relative inline-flex items-center min-h-[44px] py-1 text-[13.5px] whitespace-nowrap motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary,#082D55)] rounded ${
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
              className="inline-flex items-center gap-1.5 min-h-[40px] hover:text-[#0B172A] whitespace-nowrap rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary,#082D55)]"
            >
              <Building2 size={15} className="text-[#A66F24] shrink-0" aria-hidden="true" />
              <span>{ar ? "المؤسسات" : en ? "Schools" : "Établissements"}</span>
            </Link>
            <a
              href={`tel:${INSTITUTION.phones.national.replaceAll(" ", "")}`}
              className="inline-flex items-center gap-1.5 min-h-[40px] hover:text-[#0B172A] whitespace-nowrap rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary,#082D55)]"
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
