"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { AneiLogo } from "@/components/brand/AneiLogo";
import { DirectionalIcon } from "@/components/ui/Icon";
import { AdminViewAsMenu } from "@/modules/admin/components/AdminViewAsMenu";
import { ADMIN_STAFF_ROLE_LABELS, type AdminStaffRole } from "@/modules/admin/domain/permissions";
import { LanguageSwitch } from "@/components/shell/LanguageSwitch";
import type { Locale } from "@/types";
import {
  LayoutDashboard,
  TrendingUp,
  Users,
  UserCog,
  MessageSquare,
  Instagram,
  MessageCircle,
  BookOpen,
  FileEdit,
  GraduationCap,
  BarChart3,
  Award,
  Video,
  CalendarDays,
  FolderDown,
  ShoppingBag,
  CreditCard,
  Mail,
  Newspaper,
  ShieldCheck,
  Stethoscope,
  Building2,
  Activity,
  FileText,
  ChevronRight,
  ChevronDown,
  Search,
  PanelLeft,
  Globe,
  Menu,
  X,
  Route,
  ClipboardCheck,
} from "lucide-react";

interface NavItem {
  path: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
  fr: string;
  ar: string;
  en?: string;
  badge?: string;
}

interface NavGroup {
  fr: string;
  ar: string;
  en?: string;
  items: NavItem[];
}

export function AdminShell({
  children,
  locale,
  user,
  allowedPaths,
  canPreviewSpaces,
  canAccessSystem,
}: {
  children: React.ReactNode;
  locale: Locale;
  user: { name: string; email: string; role: string; staffRoles?: AdminStaffRole[] };
  allowedPaths: string[];
  canPreviewSpaces: boolean;
  canAccessSystem: boolean;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const ar = locale === "ar";
  const en = locale === "en";
  const base = `/${locale}/admin`;
  const allowedSet = useMemo(() => new Set(allowedPaths), [allowedPaths]);

  const groups: NavGroup[] = useMemo(() => {
    const rawGroups: NavGroup[] = [
      { fr: "Pilotage", ar: "نظرة عامة", en: "Overview", items: [
          { path: "", href: base, icon: LayoutDashboard, fr: "Vue d’ensemble", ar: "نظرة عامة", en: "Overview" },
          { path: "/analytics", href: `${base}/analytics`, icon: BarChart3, fr: "Analytics", ar: "التحليلات", en: "Analytics" },
      ] },
      { fr: "Formation", ar: "التكوين", en: "Training", items: [
          { path: "/courses", href: `${base}/courses`, icon: BookOpen, fr: "Formations", ar: "الدورات", en: "Courses" },
          { path: "/courses/editor", href: `${base}/courses/editor`, icon: FileEdit, fr: "Éditeur de cours", ar: "محرر الدورات", en: "Course Editor" },
          { path: "/tracks", href: `${base}/tracks`, icon: Route, fr: "Parcours métiers", ar: "المسارات المهنية", en: "Career Tracks" },
          { path: "/assessments", href: `${base}/assessments`, icon: BarChart3, fr: "Évaluations & résultats", ar: "التقييمات والنتائج", en: "Assessments" },
          { path: "/live", href: `${base}/live`, icon: Video, fr: "Directs & Webinaires", ar: "البث المباشر والندوات", en: "Live & Webinars" },
          { path: "/disponibilites", href: `${base}/disponibilites`, icon: CalendarDays, fr: "Disponibilités", ar: "الفتحات المتاحة", en: "Availability" },
          { path: "/resources", href: `${base}/resources`, icon: FolderDown, fr: "Bibliothèque", ar: "المكتبة", en: "Resources" },
      ] },
      { fr: "Apprenants", ar: "المتعلّمون", en: "Learners", items: [
          { path: "/users", href: `${base}/users`, icon: Users, fr: "Utilisateurs", ar: "المستخدمون", en: "Users" },
          { path: "/enrollments", href: `${base}/enrollments`, icon: GraduationCap, fr: "Inscriptions", ar: "التسجيلات", en: "Enrollments" },
          { path: "/certificates", href: `${base}/certificates`, icon: Award, fr: "Certificats", ar: "الشهادات", en: "Certificates" },
          { path: "/institutions", href: `${base}/institutions`, icon: Building2, fr: "Établissements & Demandes", ar: "المؤسسات وطلبات الدعم", en: "Establishments" },
          { path: "/verification", href: `${base}/verification`, icon: ClipboardCheck, fr: "Vérification & Candidatures", ar: "التحقق والترشحات", en: "Verification Pipeline" },
          { path: "/avs", href: `${base}/avs`, icon: ShieldCheck, fr: "Annuaire & RDV AVS", ar: "دليل ومواعيد المرافقين", en: "AVS Directory" },
          { path: "/care", href: `${base}/care`, icon: Stethoscope, fr: "Suivis spécialistes", ar: "متابعات المختصين", en: "Care Follow-ups" },
      ] },
      { fr: "Ventes", ar: "المبيعات", en: "Sales", items: [
          { path: "/orders", href: `${base}/orders`, icon: ShoppingBag, fr: "Commandes", ar: "الطلبات", en: "Orders" },
          { path: "/payments", href: `${base}/payments`, icon: CreditCard, fr: "Paiements", ar: "المدفوعات", en: "Payments" },
      ] },
      { fr: "Communication", ar: "التواصل", en: "Communication", items: [
          { path: "/contacts", href: `${base}/contacts`, icon: Mail, fr: "Messages & Contacts", ar: "الرسائل والتواصل", en: "Contacts" },
          { path: "/marketing", href: `${base}/marketing`, icon: TrendingUp, fr: "Marketing & Audience", ar: "التسويق والجمهور", en: "Marketing & Audience" },
          { path: "/news", href: `${base}/news`, icon: Newspaper, fr: "Actualités", ar: "الأخبار", en: "News" },
          { path: "/crm/whatsapp", href: `${base}/crm/whatsapp`, icon: MessageSquare, fr: "WhatsApp CRM", ar: "واتساب CRM", en: "WhatsApp CRM" },
          { path: "/crm/instagram", href: `${base}/crm/instagram`, icon: Instagram, fr: "Instagram CRM", ar: "إنستغرام CRM", en: "Instagram CRM" },
          { path: "/crm/messenger", href: `${base}/crm/messenger`, icon: MessageCircle, fr: "Messenger CRM", ar: "ماسنجر CRM", en: "Messenger CRM" },
      ] },
      { fr: "Système", ar: "النظام", en: "System", items: [
          { path: "/approvals", href: `${base}/approvals`, icon: ShieldCheck, fr: "Approbations sensibles", ar: "الموافقات الحساسة", en: "Sensitive Approvals" },
          { path: "/team", href: `${base}/team`, icon: UserCog, fr: "Équipe & Rôles", ar: "الفريق والأدوار", en: "Team & Roles" },
          { path: "/system", href: `${base}/system`, icon: Activity, fr: "État du système", ar: "حالة النظام", en: "System Status" },
          { path: "/audit", href: `${base}/audit`, icon: FileText, fr: "Journal d’audit", ar: "سجل العمليات", en: "Audit Log" },
      ] },
    ];

    return rawGroups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => allowedSet.has(item.path)),
      }))
      .filter((group) => group.items.length > 0);
  }, [base, allowedSet]);

  const roleSummary = useMemo(() => {
    if (user.role === "SUPER_ADMIN") {
      return ar ? "مدير عام (SUPER_ADMIN)" : en ? "Super Admin" : "Super Admin";
    }
    if (user.staffRoles && user.staffRoles.length > 0) {
      return user.staffRoles
        .map((r) => (ar ? ADMIN_STAFF_ROLE_LABELS[r].ar : en ? ADMIN_STAFF_ROLE_LABELS[r].en : ADMIN_STAFF_ROLE_LABELS[r].fr))
        .join(" · ");
    }
    return user.role;
  }, [user.role, user.staffRoles, ar, en]);

  // Determine active item based on current pathname
  const activeHref = useMemo(() => {
    return groups
      .flatMap((group) => group.items)
      .filter((item) => (item.href === base ? pathname === base : pathname === item.href || pathname.startsWith(`${item.href}/`)))
      .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  }, [groups, pathname, base]);

  const activeGroup = useMemo(() => {
    return groups.find((group) => group.items.some((item) => item.href === activeHref));
  }, [groups, activeHref]);

  const activeItem = useMemo(() => {
    return activeGroup?.items.find((item) => item.href === activeHref);
  }, [activeGroup, activeHref]);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    function closeOnDesktop(event: MediaQueryListEvent) {
      if (event.matches) drawerRef.current?.close();
    }
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  const [collapsed, setCollapsed] = useState(false);
  const [folded, setFolded] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const desktopSearch = useRef<HTMLInputElement>(null);
  const mobileSearch = useRef<HTMLInputElement>(null);
  const normalize = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const needle = normalize(query.trim());
  const matches = groups.map(group => ({
    ...group,
    items: group.items.filter(item => normalize([group.fr, group.ar, group.en, item.fr, item.ar, item.en].join(" ")).includes(needle)),
  })).filter(group => group.items.length);

  useEffect(() => {
    function search(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k" || event.altKey) return;
      if (document.querySelector("dialog[open]:not(#admin-navigation-drawer)")) return;
      event.preventDefault();
      const desktop = window.matchMedia("(min-width: 1024px)").matches;
      if (desktop) setCollapsed(false);
      else {
        drawerRef.current?.showModal();
        setMobileOpen(true);
      }
      requestAnimationFrame(() => {
        const input = desktop ? desktopSearch.current : mobileSearch.current;
        input?.focus();
        input?.select();
      });
    }
    window.addEventListener("keydown", search);
    return () => window.removeEventListener("keydown", search);
  }, []);

  const sidebarInner = (mobile: boolean) => (
    <div className="h-full flex flex-col min-h-0 bg-[#0c1d39] text-slate-100 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-1 [&_:focus-visible]:outline-blue-300">
      {/* 1. Top Account Switcher */}
      <div className="h-14 px-4 flex items-center justify-between border-b border-white/15 shrink-0">
        <Link href={base} className="flex items-center gap-2.5 min-w-0 flex-1 group">
          <AneiLogo locale={locale} variant="mark" withText={false} height={26} priority />
          <div className="flex flex-col min-w-0 leading-tight">
            <span className="text-[13px] font-semibold text-white truncate group-hover:text-blue-200 transition-colors">
              ANEI Console
            </span>
            <span className="text-xs text-slate-300 truncate">
              <bdi dir="ltr">{user.email}</bdi>
            </span>
          </div>
        </Link>
        {mobile ? (
          <button
            type="button"
            onClick={() => drawerRef.current?.close()}
            className="grid size-11 shrink-0 place-items-center rounded-md text-white hover:bg-white/10"
            aria-label={ar ? "إغلاق القائمة" : en ? "Close menu" : "Fermer le menu"}
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <label className="mx-3 mt-3 flex min-h-11 shrink-0 items-center gap-2 rounded-md border border-white/25 bg-white/5 px-2 focus-within:border-blue-300">
        <Search className="size-4 shrink-0" aria-hidden />
        <input type="search" ref={mobile ? mobileSearch : desktopSearch} value={query}
          className="w-full min-w-0 bg-transparent text-sm text-white placeholder:text-slate-300"
          aria-label={ar ? "بحث في القائمة" : en ? "Search navigation" : "Rechercher dans le menu"}
          placeholder={ar ? "بحث" : en ? "Search" : "Rechercher"}
          aria-keyshortcuts="Control+k Meta+k"
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Escape" && query) { event.preventDefault(); setQuery(""); }
            if (event.key === "Enter" && needle) event.currentTarget.closest("label")?.nextElementSibling?.querySelector("a")?.click();
          }} />
        {!mobile && <kbd className="whitespace-nowrap text-xs text-slate-300" dir="ltr">Ctrl / ⌘ K</kbd>}
      </label>
      <nav className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2.5 py-2" aria-label={ar ? "التنقل الإداري" : en ? "Admin navigation" : "Navigation d’administration"}>
        {!matches.length && <p className="p-2 text-sm">{ar ? "لا نتائج" : en ? "No results" : "Aucun résultat"}</p>}
        {matches.map((group) => (
          <div key={group.fr}>
            <button type="button" className="flex w-full min-h-11 lg:min-h-8 items-center justify-between px-2 text-xs font-semibold text-slate-300 hover:text-white"
              aria-expanded={!!needle || !folded.includes(group.fr)} disabled={!!needle}
              onClick={() => setFolded(prev => prev.includes(group.fr) ? prev.filter(name => name !== group.fr) : [...prev, group.fr])}>
              {ar ? group.ar : en && group.en ? group.en : group.fr}
              {folded.includes(group.fr) && !needle
                ? <DirectionalIcon icon={ChevronRight} className="size-4" />
                : <ChevronDown aria-hidden className="size-4" />}
            </button>
            <div hidden={!needle && folded.includes(group.fr)} className="space-y-0.5">
              {group.items.map((item) => {
                const active = item.href === activeHref;
                const IconComponent = item.icon;
                const label = ar ? item.ar : en && item.en ? item.en : item.fr;

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={false}
                    onClick={() => {
                      setQuery("");
                      setFolded(prev => prev.filter(name => name !== group.fr));
                      if (mobile) drawerRef.current?.close();
                    }}
                    aria-current={active ? "page" : undefined}
                    className={`group flex min-h-11 items-center justify-between rounded-md px-2.5 py-1.5 text-[13px] transition-colors lg:min-h-0 ${
                      active
                        ? "bg-[var(--brand-primary)] text-white font-semibold"
                        : "text-slate-200 font-normal hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <IconComponent
                        className={`h-4 w-4 shrink-0 transition-colors ${
                          active ? "text-white stroke-[1.8]" : "text-slate-300 stroke-[1.6] group-hover:text-white"
                        }`}
                      />
                      <span className="truncate">{label}</span>
                    </div>

                    {item.badge ? (
                      <span className="rounded bg-slate-200/80 px-1.5 py-0.2 text-[10.5px] font-medium text-slate-600 shrink-0">
                        {item.badge}
                      </span>
                    ) : (
                      <DirectionalIcon icon={ChevronRight} className="h-3.5 w-3.5 text-slate-400 group-hover:text-white shrink-0 transition-transform" />
                    )}
                  </Link>
                );
              })}
              {group.fr === "Pilotage" && !needle && canPreviewSpaces ? (
                <AdminViewAsMenu
                  locale={locale}
                  variant="sidebar"
                  onAfterTrigger={mobile ? () => drawerRef.current?.close() : undefined}
                />
              ) : null}
            </div>
          </div>
        ))}
      </nav>

      {/* 4. Bottom Profile Card */}
      <div className="p-3 border-t border-white/15 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-full bg-[#0A192F] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
            {user.name ? user.name.slice(0, 2).toUpperCase() : "AD"}
          </div>
          <div className="flex flex-col min-w-0 leading-tight">
            <span className="text-[12.5px] font-semibold text-white truncate">{user.name}</span>
            <span className="text-xs text-slate-300 font-medium truncate" title={roleSummary}>
              {roleSummary}
            </span>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC]" dir={ar ? "rtl" : "ltr"}>
      {/* Desktop Fixed Sidebar */}
      <aside id="admin-sidebar" className={`hidden ${collapsed ? "" : "lg:flex"} fixed inset-y-0 start-0 z-30 w-64 h-screen flex-col select-none`}>
        {sidebarInner(false)}
      </aside>

      <dialog
        id="admin-navigation-drawer"
        ref={drawerRef}
        onClose={() => setMobileOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        aria-label={ar ? "التنقل الإداري" : en ? "Admin navigation" : "Navigation d’administration"}
        className="fixed inset-y-0 start-0 end-auto m-0 h-dvh max-h-none w-72 max-w-[85vw] border-0 bg-slate-50 p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/40 lg:hidden"
      >
        {sidebarInner(true)}
      </dialog>

      {/* Main Column offset by sidebar width on desktop */}
      <div className={`${collapsed ? "" : "lg:ps-64"} flex flex-col min-h-screen min-w-0`}>
        {/* Top Header Bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 select-none sm:px-6">
          {/* Left: Hamburger (mobile) + Breadcrumbs */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                drawerRef.current?.showModal();
                setMobileOpen(true);
              }}
              className="grid size-11 shrink-0 place-items-center -ms-2 rounded-md text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-controls="admin-navigation-drawer"
              aria-expanded={mobileOpen}
              aria-haspopup="dialog"
              aria-label={ar ? "فتح القائمة" : en ? "Open menu" : "Ouvrir le menu"}
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            <button type="button" aria-expanded={!collapsed} aria-controls="admin-sidebar"
              aria-label={ar ? "تبديل القائمة" : en ? "Toggle sidebar" : "Afficher ou masquer le menu"}
              className="hidden size-11 shrink-0 place-items-center rounded-md hover:bg-slate-100 lg:grid"
              onClick={() => setCollapsed(value => !value)}>
              <PanelLeft className="size-4 rtl:-scale-x-100" aria-hidden />
            </button>
            <nav className="hidden sm:flex items-center gap-1.5 text-[13px] min-w-0" aria-label={ar ? "مسار التنقل" : en ? "Breadcrumb" : "Fil d’Ariane"}>
              <Link href={base} className="inline-flex min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 items-center justify-center text-slate-500 hover:text-[#0A192F] transition-colors shrink-0">
                {ar ? "الإدارة" : en ? "Administration" : "Administration"}
              </Link>
              <DirectionalIcon icon={ChevronRight} className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              {activeGroup && (
                <>
                  <span className="text-slate-500 hidden sm:inline truncate">
                    {ar ? activeGroup.ar : en && activeGroup.en ? activeGroup.en : activeGroup.fr}
                  </span>
                  <DirectionalIcon icon={ChevronRight} className="h-3.5 w-3.5 text-slate-400 shrink-0 hidden sm:inline" />
                </>
              )}
              <span className="font-semibold text-[#0A192F] truncate">
                {activeItem
                  ? (ar ? activeItem.ar : en && activeItem.en ? activeItem.en : activeItem.fr)
                  : (ar ? "لوحة القيادة" : en ? "Dashboard" : "Tableau de bord")}
              </span>
            </nav>
          </div>

          {/* Right: Actions */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* System */}
            {canAccessSystem ? (
              <Link
                href={`${base}/system`}
                aria-label={ar ? "حالة النظام" : en ? "System" : "Système"}
                className="inline-flex min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 items-center justify-center gap-1.5 text-[13px] font-medium text-slate-700 hover:text-[var(--admin-primary)] px-2.5 py-1.5 rounded-md hover:bg-slate-100 transition-colors"
              >
                <Activity className="h-3.5 w-3.5 text-[var(--admin-accent-text)]" aria-hidden="true" />
                <span className="hidden sm:inline">{ar ? "حالة النظام" : en ? "System" : "Système"}</span>
              </Link>
            ) : null}

            {/* Platform Exit */}
            <Link
              href={`/${locale}`}
              className="inline-flex min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 items-center justify-center gap-1.5 text-[13px] font-medium text-slate-600 hover:text-[#0A192F] px-2.5 py-1.5 rounded-md hover:bg-slate-100 transition-colors"
              aria-label={ar ? "العودة إلى المنصة" : en ? "Back to platform" : "Retour à la plateforme"}
            >
              <Globe className="h-3.5 w-3.5" />
              <span className="hidden md:inline">{ar ? "المنصة" : en ? "Platform" : "Plateforme"}</span>
            </Link>

            {/* Language Switcher */}
            <LanguageSwitch locale={locale} variant="compact" />

            {/* Admin Avatar */}
            <div className="flex items-center gap-2 ps-2 border-s border-slate-200">
              <div className="w-7 h-7 rounded-full bg-[#0A192F] text-white text-[11px] font-bold flex items-center justify-center">
                {user.name ? user.name.slice(0, 2).toUpperCase() : "AD"}
              </div>
              <span className="text-[12.5px] font-semibold text-[#0A192F] hidden xl:inline">
                {user.name}
              </span>
            </div>
          </div>
        </header>

        {/* Main Content Area */}
        <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 max-w-7xl w-full mx-auto" id="main-content" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}
