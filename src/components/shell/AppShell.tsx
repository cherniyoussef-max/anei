"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertTriangle,
  Globe,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
} from "lucide-react";
import type { Locale } from "@/types";
import type { Persona, PersonaSpaceOption } from "@/modules/personas/domain/permissions";
import type { SpaceNavItem } from "@/modules/personas/domain/navigation";
import { getFirstName } from "@/lib/formatters";
import { PersonaSpaceSwitcher } from "@/modules/personas/components/PersonaSpaceSwitcher";
import { AneiLogo } from "@/components/brand/AneiLogo";
import { StudentSignOutButton } from "@/components/student/StudentSignOutButton";
import { GlobalWebinarBanner } from "@/components/student/GlobalWebinarBanner";
import { CareNotificationCenter } from "@/components/care/CareNotificationCenter";
import { Icon } from "@/components/ui/Icon";
import { LanguageSwitch } from "@/components/shell/LanguageSwitch";
import { AppBreadcrumbs, ShellBreadcrumbProvider } from "@/components/shell/AppBreadcrumbs";
import { AppMoreSheet } from "@/components/shell/AppMoreSheet";
import { SpaceNavIcon } from "@/components/shell/AppIcon";
import { subscribeCourseFullscreen } from "@/components/learning/CourseFullscreenHost";

const SIDEBAR_COLLAPSE_KEY = "anei:app-sidebar-collapsed";
const SIDEBAR_COLLAPSE_EVENT = "anei:sidebar-collapse-change";

function subscribeSidebarCollapse(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(SIDEBAR_COLLAPSE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(SIDEBAR_COLLAPSE_EVENT, onStoreChange);
  };
}

function getSidebarCollapsedSnapshot(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

function getSidebarCollapsedServerSnapshot(): boolean {
  return false;
}

function isNavItemActive(
  pathname: string,
  href: string,
  base: string,
  matchExact?: boolean,
): boolean {
  const cleanHref = href.split("#")[0]?.split("?")[0] ?? href;
  if (href.includes("#") || href.includes("?")) return false;
  if (cleanHref === base || matchExact) return pathname === cleanHref;
  const isWithinSection = cleanHref.startsWith(`${base}/`);
  return pathname === cleanHref || (isWithinSection && pathname.startsWith(`${cleanHref}/`));
}

export function AppShell({
  children,
  locale,
  persona,
  roleLabel,
  navAriaLabel,
  user,
  items,
  bottomTabs,
  moreItems,
  profileHref,
  base,
  availableSpaces = [],
  notificationCount = 0,
  impersonation,
  showWebinarBanner = false,
}: {
  children: React.ReactNode;
  locale: Locale;
  persona: Persona;
  roleLabel: string;
  navAriaLabel: string;
  user: { name: string; email: string };
  items: SpaceNavItem[];
  bottomTabs: SpaceNavItem[];
  moreItems: SpaceNavItem[];
  profileHref?: string;
  base: string;
  availableSpaces?: PersonaSpaceOption[];
  notificationCount?: number;
  impersonation?: {
    active: boolean;
    impersonatorId: string;
    impersonatorName: string;
    impersonatorEmail: string;
  };
  showWebinarBanner?: boolean;
}) {
  const pathname = usePathname() ?? base;
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";
  const fallbackName = ar ? "حسابي" : en ? "Account" : "ANEI";
  const firstName = getFirstName(user.name, fallbackName);
  const initial = firstName.charAt(0).toLocaleUpperCase(locale) || "A";

  const collapsed = useSyncExternalStore(
    subscribeSidebarCollapse,
    getSidebarCollapsedSnapshot,
    getSidebarCollapsedServerSnapshot,
  );
  const [sheetState, setSheetState] = useState<{ open: boolean; pathname: string }>({
    open: false,
    pathname,
  });
  const moreOpen = sheetState.open && sheetState.pathname === pathname;
  const setMoreOpen = useCallback(
    (next: boolean) => setSheetState({ open: next, pathname }),
    [pathname],
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [lessonFullscreen, setLessonFullscreen] = useState(false);

  const moreTriggerRef = useRef<HTMLButtonElement>(null);

  // Persist current UI space preference (display-only; never used for server auth)
  useEffect(() => {
    try {
      document.cookie = `anei_active_space=${persona}; path=/; max-age=604800; SameSite=Lax`;
    } catch {
      // Ignore cookie write failures in restricted contexts
    }
  }, [persona]);

  function toggleCollapsed() {
    try {
      const next = !getSidebarCollapsedSnapshot();
      window.localStorage.setItem(SIDEBAR_COLLAPSE_KEY, next ? "1" : "0");
      window.dispatchEvent(new Event(SIDEBAR_COLLAPSE_EVENT));
    } catch {
      // Ignore storage errors
    }
  }

  // Close More sheet automatically on desktop resize
  useEffect(() => {
    const desktopQuery = window.matchMedia("(min-width: 1024px)");
    function onChange(event: MediaQueryListEvent) {
      if (event.matches) setMoreOpen(false);
    }
    desktopQuery.addEventListener("change", onChange);
    return () => desktopQuery.removeEventListener("change", onChange);
  }, [setMoreOpen]);

  // Track fullscreen player state so bottom bar stays hidden inside full-screen player
  useEffect(() => {
    const checkFullscreen = () => {
      const active =
        document.documentElement.dataset.lessonFullscreen === "true" ||
        Boolean(document.fullscreenElement);
      setLessonFullscreen(active);
    };
    checkFullscreen();
    return subscribeCourseFullscreen(checkFullscreen);
  }, [pathname]);

  // Hide bottom bar visually when real mobile virtual keyboard shrinks visualViewport
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    function updateViewport() {
      if (!vv) return;
      const heightDelta = window.innerHeight - vv.height;
      setKeyboardOpen(window.innerWidth < 1024 && heightDelta > 140);
    }
    updateViewport();
    vv.addEventListener("resize", updateViewport);
    return () => {
      vv.removeEventListener("resize", updateViewport);
    };
  }, []);

  function handleSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      router.push(`/${locale}/recherche`);
      return;
    }
    router.push(`/${locale}/recherche?q=${encodeURIComponent(q)}`);
  }

  const isCourseRoom = pathname.includes("/apprendre/");
  const hideBottomNavVisual = lessonFullscreen || keyboardOpen;

  // Determine whether an item outside the 4 bottom tabs is currently active (so "More" highlights!)
  const anyBottomTabActive = bottomTabs.some((tab) =>
    isNavItemActive(pathname, tab.href, base, tab.matchExact),
  );
  const moreIsActive = !anyBottomTabActive && (
    moreItems.some((item) => isNavItemActive(pathname, item.href, base, item.matchExact)) ||
    (profileHref ? pathname === profileHref : false) ||
    pathname.includes("/notifications")
  );

  const notificationsHref = `/${locale}/dashboard/notifications`;

  return (
    <ShellBreadcrumbProvider>
      <div
        className="student-app app-shell-root min-h-dvh bg-[#F6F8FB] text-[#0B172A]"
        data-app-shell="unified"
        data-space={persona}
      >
        {impersonation?.active ? (
          <aside
            className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-3 border-b border-[#FDE68A] bg-[#FEF3C7] px-4 py-2.5 text-xs text-[#92400E] shadow-xs"
            role="alert"
            aria-label={ar ? "تنبيه وضع المعاينة" : "Alerte mode prévisualisation"}
          >
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#92400E]" aria-hidden="true" />
              <span>
                {ar
                  ? `أنت في وضع معاينة الدعم (للقراءة فقط): تتصفح حساب ${user.name} (${user.email}). الإجراءات الحساسة معطلة.`
                  : `Mode Prévisualisation Support (Lecture seule) : Vous naviguez sur le compte de ${user.name} (${user.email}). Actions sensibles bloquées.`}
              </span>
            </div>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- API route redirect must not use Next Link prefetching */}
            <a
              href="/api/admin/impersonate/exit"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-[#78350F] px-3 py-1 font-semibold text-white transition-opacity hover:opacity-90"
            >
              <span>{ar ? "إنهاء المعاينة والعودة للإدارة" : "Quitter la session support"}</span>
              <Icon name="arrow" directional size={14} />
            </a>
          </aside>
        ) : null}

        {showWebinarBanner ? <GlobalWebinarBanner locale={locale} /> : null}

        <div className="lg:flex">
          {/* Laptop Sidebar (>= 1024px) */}
          <aside
            data-shell-chrome="sidebar"
            aria-label={roleLabel}
            data-collapsed={collapsed ? "true" : "false"}
            className={`hidden lg:fixed lg:inset-y-0 lg:start-0 lg:z-30 lg:flex lg:flex-col border-e border-[#DFE5EE] bg-white transition-[width] duration-200 ease-out motion-reduce:transition-none ${
              collapsed ? "lg:w-[76px]" : "lg:w-64"
            }`}
          >
            {/* Brand + Collapse Toggle */}
            <div
              className={`flex h-16 shrink-0 items-center border-b border-[#E2E8F0] ${
                collapsed ? "justify-center px-2" : "justify-between gap-2 px-4"
              }`}
            >
              {!collapsed ? (
                <Link
                  href={base}
                  className="flex min-w-0 items-center gap-2.5 rounded-lg py-1 transition-opacity hover:opacity-90"
                  aria-label={`ANEI, ${roleLabel}`}
                >
                  <AneiLogo locale={locale} variant="mark" height={30} priority />
                  <div className="flex min-w-0 flex-col leading-tight">
                    <strong className="text-base font-bold tracking-tight text-[#0B172A]">
                      ANEI
                    </strong>
                    <span className="truncate text-[11px] font-semibold text-[var(--brand-gold-text,#855718)]">
                      {roleLabel}
                    </span>
                  </div>
                </Link>
              ) : (
                <Link
                  href={base}
                  className="grid h-10 w-10 place-items-center rounded-lg transition-opacity hover:opacity-90"
                  aria-label={`ANEI, ${roleLabel}`}
                  title={`ANEI · ${roleLabel}`}
                >
                  <AneiLogo locale={locale} variant="mark" height={26} priority />
                </Link>
              )}

              {!collapsed ? (
                <button
                  type="button"
                  onClick={toggleCollapsed}
                  aria-expanded={!collapsed}
                  aria-label={
                    ar
                      ? "طي القائمة الجانبية"
                      : en
                        ? "Collapse sidebar"
                        : "Réduire la barre latérale"
                  }
                  title={
                    ar
                      ? "طي القائمة الجانبية"
                      : en
                        ? "Collapse sidebar"
                        : "Réduire la barre latérale"
                  }
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-[#68758A] transition-[background-color,color,transform] duration-150 hover:bg-[#F1F4F8] hover:text-[#0B172A] active:scale-[0.95] motion-reduce:transition-none"
                >
                  <PanelLeftClose size={18} strokeWidth={1.75} className="rtl:-scale-x-100" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            {collapsed ? (
              <div className="flex justify-center border-b border-[#F1F5F9] py-2">
                <button
                  type="button"
                  onClick={toggleCollapsed}
                  aria-expanded={!collapsed}
                  aria-label={
                    ar
                      ? "توسيع القائمة الجانبية"
                      : en
                        ? "Expand sidebar"
                        : "Développer la barre latérale"
                  }
                  title={
                    ar
                      ? "توسيع القائمة الجانبية"
                      : en
                        ? "Expand sidebar"
                        : "Développer la barre latérale"
                  }
                  className="grid h-11 w-11 place-items-center rounded-lg text-[#475569] transition-[background-color,color,transform] duration-150 hover:bg-[#F1F4F8] hover:text-[var(--brand-primary,#082D55)] active:scale-[0.95] motion-reduce:transition-none"
                >
                  <PanelLeftOpen size={18} strokeWidth={1.75} className="rtl:-scale-x-100" aria-hidden="true" />
                </button>
              </div>
            ) : null}

            {/* Space Switcher at top of sidebar */}
            {!collapsed && availableSpaces.length > 1 ? (
              <div className="border-b border-[#F1F5F9] px-3 pt-3 pb-1">
                <PersonaSpaceSwitcher locale={locale} spaces={availableSpaces} variant="sidebar" />
              </div>
            ) : null}

            {/* Primary Navigation */}
            <div className="flex-1 overflow-y-auto overscroll-contain px-2.5 py-3">
              <nav className="flex flex-col gap-1" aria-label={navAriaLabel}>
                {items.map((item) => {
                  const active = isNavItemActive(pathname, item.href, base, item.matchExact);
                  const label = ar ? item.ar : en ? item.en : item.fr;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      aria-label={collapsed ? label : undefined}
                      title={collapsed ? label : undefined}
                      className={`flex min-h-[44px] items-center rounded-lg border-s-[3px] transition-[background-color,color,border-color,transform] duration-150 ease-out active:scale-[0.99] motion-reduce:transition-none ${
                        collapsed ? "justify-center px-0" : "gap-3 px-3"
                      } ${
                        active
                          ? "border-[var(--brand-gold,#C9913F)] bg-[var(--brand-gold-soft,#FAF4EA)] font-semibold text-[var(--brand-primary,#082D55)]"
                          : "border-transparent font-medium text-[#475569] hover:bg-[#F6F8FB] hover:text-[#0B172A]"
                      } text-sm`}
                    >
                      <SpaceNavIcon
                        name={item.icon}
                        size={19}
                        strokeWidth={active ? 2.1 : 1.75}
                        className={active ? "shrink-0 text-[var(--brand-gold-text,#855718)]" : "shrink-0 text-[#68758A]"}
                      />
                      {!collapsed ? <span className="truncate">{label}</span> : null}
                    </Link>
                  );
                })}
              </nav>
            </div>

            {/* Bottom: Public link + User Card + Log out */}
            <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
              {!collapsed ? (
                <Link
                  href={`/${locale}`}
                  className="mb-1.5 flex min-h-[38px] items-center gap-2.5 rounded-lg px-3 text-xs font-semibold text-[#475569] transition-colors hover:bg-white hover:text-[var(--brand-primary,#082D55)]"
                >
                  <Globe size={15} strokeWidth={1.75} className="shrink-0 text-[#68758A]" aria-hidden="true" />
                  <span className="truncate">
                    {ar ? "موقع ANEI العام" : en ? "Public site" : "Site public ANEI"}
                  </span>
                </Link>
              ) : null}

              {profileHref ? (
                <Link
                  href={profileHref}
                  title={collapsed ? `${user.name} · ${roleLabel}` : undefined}
                  aria-label={collapsed ? `${user.name}, ${ar ? "الملف الشخصي" : "Profil"}` : undefined}
                  className={`group flex items-center rounded-lg p-2 transition-colors hover:bg-white hover:shadow-xs ${
                    collapsed ? "justify-center" : "gap-3"
                  }`}
                >
                  <span
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--brand-primary,#082D55)] text-sm font-bold text-white shadow-xs"
                    aria-hidden="true"
                  >
                    {initial}
                  </span>
                  {!collapsed ? (
                    <span className="flex min-w-0 flex-col leading-tight">
                      <strong className="truncate text-xs font-semibold text-[#0B172A] group-hover:text-[var(--brand-primary,#082D55)]">
                        {user.name}
                      </strong>
                      <small className="truncate text-[11px] font-medium text-[#68758A]">
                        {roleLabel}
                      </small>
                    </span>
                  ) : null}
                </Link>
              ) : (
                <div
                  title={collapsed ? `${user.name} · ${roleLabel}` : undefined}
                  className={`flex items-center rounded-lg p-2 ${
                    collapsed ? "justify-center" : "gap-3"
                  }`}
                >
                  <span
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--brand-primary,#082D55)] text-sm font-bold text-white shadow-xs"
                    aria-hidden="true"
                  >
                    {initial}
                  </span>
                  {!collapsed ? (
                    <span className="flex min-w-0 flex-col leading-tight">
                      <strong className="truncate text-xs font-semibold text-[#0B172A]">
                        {user.name}
                      </strong>
                      <small className="truncate text-[11px] font-medium text-[#68758A]">
                        {roleLabel}
                      </small>
                    </span>
                  ) : null}
                </div>
              )}

              <div className="mt-1">
                <StudentSignOutButton locale={locale} collapsed={collapsed} />
              </div>
            </div>
          </aside>

          {/* Main Workspace Column */}
          <div
            data-shell-content=""
            className={`flex min-h-dvh min-w-0 flex-1 flex-col transition-[padding] duration-200 ease-out motion-reduce:transition-none ${
              collapsed ? "lg:ps-[76px]" : "lg:ps-64"
            }`}
          >
            {/* Unified Top Bar (Phone compact + Laptop full) */}
            <header
              data-shell-chrome="topbar"
              className="student-topbar-shell sticky top-0 z-20 flex h-14 sm:h-16 shrink-0 items-center justify-between gap-2 sm:gap-4 border-b border-[#DFE5EE] bg-white/95 px-3 sm:px-6 lg:px-8 backdrop-blur-md"
            >
              {/* Start: Mobile mark + Page Title / Breadcrumbs */}
              <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
                <Link
                  href={base}
                  aria-label={`ANEI, ${roleLabel}`}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-lg lg:hidden"
                >
                  <AneiLogo locale={locale} variant="mark" height={28} />
                </Link>

                <AppBreadcrumbs
                  locale={locale}
                  persona={persona}
                  roleLabel={roleLabel}
                  base={base}
                  items={items}
                />
              </div>

              {/* End: Search (laptop), Notifications, Language (laptop), Avatar */}
              <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
                <form
                  onSubmit={handleSearchSubmit}
                  role="search"
                  className="hidden lg:flex items-center rounded-full border border-[#DFE5EE] bg-[#F6F8FB] ps-3 pe-1.5 transition-[border-color,background-color] duration-150 focus-within:border-[var(--brand-primary,#082D55)] focus-within:bg-white"
                >
                  <Search size={15} strokeWidth={2} className="shrink-0 text-[#68758A]" aria-hidden="true" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      ar
                        ? "بحث في المنصة..."
                        : en
                          ? "Search platform..."
                          : "Rechercher..."
                    }
                    aria-label={
                      ar
                        ? "البحث في المنصة"
                        : en
                          ? "Search the platform"
                          : "Rechercher sur la plateforme"
                    }
                    className="h-9 w-40 xl:w-56 !border-0 !bg-transparent !shadow-none !ring-0 px-2 text-xs font-medium text-[#0B172A] placeholder:text-[#68758A] focus:outline-none"
                  />
                </form>

                <CareNotificationCenter
                  locale={locale}
                  preferencesHref={profileHref ?? notificationsHref}
                  initialUnreadCount={notificationCount}
                  variant="light"
                />

                <div className="hidden lg:block">
                  <LanguageSwitch locale={locale} variant="pill" />
                </div>

                {profileHref ? (
                  <Link
                    href={profileHref}
                    aria-label={
                      ar
                        ? `الملف الشخصي، ${firstName}`
                        : en
                          ? `${firstName}, profile`
                          : `${firstName}, mon profil`
                    }
                    className="flex h-10 w-10 sm:w-auto sm:gap-2 sm:p-1 sm:pe-3 shrink-0 items-center justify-center rounded-full sm:border sm:border-[#DFE5EE] sm:bg-[#F6F8FB] transition-[transform,box-shadow,border-color] duration-150 ease-out hover:border-[var(--brand-primary,#082D55)] active:scale-[0.95] motion-reduce:transition-none"
                  >
                    <span
                      aria-hidden="true"
                      className="grid h-10 w-10 sm:h-8 sm:w-8 shrink-0 place-items-center rounded-full bg-[var(--brand-primary,#082D55)] text-sm font-bold text-white ring-2 ring-white sm:ring-0"
                    >
                      {initial}
                    </span>
                    <span
                      aria-hidden="true"
                      className="hidden sm:inline max-w-[96px] truncate text-xs font-semibold text-[#0B172A]"
                    >
                      {firstName}
                    </span>
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => setMoreOpen(true)}
                    aria-haspopup="dialog"
                    aria-expanded={moreOpen}
                    aria-controls="app-more-sheet"
                    aria-label={
                      ar
                        ? `حساب ${firstName}`
                        : en
                          ? `${firstName} menu`
                          : `Menu de ${firstName}`
                    }
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--brand-primary,#082D55)] text-sm font-bold text-white ring-2 ring-white transition-[transform,box-shadow] duration-150 ease-out hover:ring-[var(--brand-primary-hover,#061F3D)] active:scale-[0.95] motion-reduce:transition-none lg:hidden"
                  >
                    <span aria-hidden="true">{initial}</span>
                  </button>
                )}
              </div>
            </header>

            {/* Main Content */}
            <main
              id="main-content"
              tabIndex={-1}
              className={`min-w-0 flex-1 px-4 pt-5 sm:px-6 lg:px-8 lg:py-8 ${
                isCourseRoom ? "pb-8" : "pb-[calc(5.25rem+env(safe-area-inset-bottom))] lg:pb-8"
              }`}
            >
              <div className="mx-auto w-full max-w-[1260px]">{children}</div>
            </main>
          </div>
        </div>

        {/* Phone / Tablet Bottom Tab Bar (4 tabs + More) */}
        {!isCourseRoom ? (
          <nav
            data-shell-chrome="bottom-nav"
            aria-label={ar ? "التنقل السريع" : en ? "Quick navigation" : "Navigation rapide"}
            aria-hidden={hideBottomNavVisual ? "true" : undefined}
            inert={hideBottomNavVisual ? true : undefined}
            data-testid="app-bottom-nav"
            className={
              hideBottomNavVisual
                ? "hidden"
                : "student-mobile-nav fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 items-stretch border-t border-[#DFE5EE] bg-white/98 px-1 pt-1 pb-[max(0.375rem,env(safe-area-inset-bottom))] shadow-[0_-4px_20px_rgba(11,23,42,0.06)] backdrop-blur-md lg:hidden"
            }
          >
            {bottomTabs.map((item) => {
              const active = isNavItemActive(pathname, item.href, base, item.matchExact);
              const shortLabel = ar ? item.shortAr : en ? item.shortEn : item.shortFr;
              const fullLabel = ar ? item.ar : en ? item.en : item.fr;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  aria-label={fullLabel}
                  className={`flex min-h-[54px] min-w-0 flex-col items-center justify-center gap-1 rounded-xl border-t-2 px-1 py-1.5 text-[11px] leading-tight transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.96] motion-reduce:transition-none ${
                    active
                      ? "border-[var(--brand-gold,#C9913F)] bg-[var(--brand-gold-soft,#FAF4EA)] font-bold text-[var(--brand-primary,#082D55)]"
                      : "border-transparent font-medium text-[#4A5468] hover:text-[#0B172A]"
                  }`}
                >
                  <SpaceNavIcon
                    name={item.icon}
                    size={20}
                    strokeWidth={active ? 2.2 : 1.75}
                    className={active ? "shrink-0 text-[var(--brand-gold-text,#855718)]" : "shrink-0 text-[#68758A]"}
                  />
                  <span className="w-full truncate text-center">{shortLabel}</span>
                </Link>
              );
            })}

            <button
              ref={moreTriggerRef}
              type="button"
              onClick={() => setMoreOpen(true)}
              aria-expanded={moreOpen}
              aria-controls="app-more-sheet"
              aria-haspopup="dialog"
              className={`flex min-h-[54px] min-w-0 flex-col items-center justify-center gap-1 rounded-xl border-t-2 px-1 py-1.5 text-[11px] leading-tight transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.96] motion-reduce:transition-none ${
                moreOpen || moreIsActive
                  ? "border-[var(--brand-gold,#C9913F)] bg-[var(--brand-gold-soft,#FAF4EA)] font-bold text-[var(--brand-primary,#082D55)]"
                  : "border-transparent font-medium text-[#4A5468] hover:text-[#0B172A]"
              }`}
            >
              <Menu
                size={20}
                strokeWidth={moreOpen || moreIsActive ? 2.2 : 1.75}
                aria-hidden="true"
                className={moreOpen || moreIsActive ? "shrink-0 text-[var(--brand-gold-text,#855718)]" : "shrink-0 text-[#68758A]"}
              />
              <span className="w-full truncate text-center">
                {ar ? "المزيد" : en ? "More" : "Plus"}
              </span>
            </button>
          </nav>
        ) : null}

        <AppMoreSheet
          open={moreOpen}
          onClose={() => setMoreOpen(false)}
          triggerRef={moreTriggerRef}
          locale={locale}
          roleLabel={roleLabel}
          user={user}
          base={base}
          allItems={items}
          moreItems={moreItems}
          profileHref={profileHref}
          availableSpaces={availableSpaces}
          pathname={pathname}
        />
      </div>
    </ShellBreadcrumbProvider>
  );
}
