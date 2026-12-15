"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { Building2, Phone, Search } from "lucide-react";
import type { Locale } from "@/types";
import { t } from "@/lib/i18n";
import { INSTITUTION } from "@/lib/config/institution";
import { Icon } from "@/components/ui/Icon";
import { authClient, useSession } from "@/lib/auth-client";
import Image from "next/image";

const emptySubscribe = () => () => {};

export function MobileMenu({ locale }: { locale: Locale }) {
  const [open, setOpen] = useState(false);
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const c = t(locale);
  const { data } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const ar = locale === "ar";
  const en = locale === "en";

  const links: Array<[string, string]> = [
    ["formations", c.nav.courses],
    ["bibliotheque", c.nav.library],
    ["avs", c.nav.avs],
    ["specialistes", c.nav.specialists],
    ["webinaires", c.nav.webinars],
    ["actualites", c.nav.news],
    ["about", c.nav.about],
    ["contact", c.nav.contact],
  ];

  const currentSegments = pathname.split("/");
  const arSegments = [...currentSegments];
  arSegments[1] = "ar";
  const arTarget = arSegments.join("/") || "/ar";

  const frSegments = [...currentSegments];
  frSegments[1] = "fr";
  const frTarget = frSegments.join("/") || "/fr";

  function closeMenu() {
    setOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.querySelector<HTMLElement>("[data-mobile-menu-close]")?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeMenu();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const focusable = [
        ...panelRef.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled])"),
      ];
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  async function logout() {
    await authClient.signOut();
    setOpen(false);
    router.push(`/${locale}`);
    router.refresh();
  }

  const isAdmin = ["ADMIN", "SUPER_ADMIN"].includes(String(data?.user?.role));
  const userProfileType = (data?.user as { profileType?: string } | undefined)?.profileType;
  const portalPath = isAdmin
    ? `/${locale}/admin`
    : userProfileType === "parent"
      ? `/${locale}/parent`
      : userProfileType === "teacher"
        ? `/${locale}/teacher`
        : userProfileType === "avs"
          ? `/${locale}/avs/espace`
          : userProfileType === "specialist"
            ? `/${locale}/specialist`
            : userProfileType === "institution"
              ? `/${locale}/organization`
              : `/${locale}/dashboard`;

  const portalLabel = isAdmin
    ? (ar ? "لوحة الإدارة" : en ? "Admin Console" : "Console d’administration")
    : userProfileType === "parent"
      ? (ar ? "مساحة الولي" : en ? "Parent space" : "Espace parent")
      : userProfileType === "teacher"
        ? (ar ? "مساحة المكوّن" : en ? "Teacher space" : "Espace formateur")
        : userProfileType === "avs"
          ? (ar ? "مساحة المرافق" : en ? "AVS space" : "Espace AVS")
          : c.actions.dashboard;

  return (
    <div className="mobile-menu-wrap">
      <button
        ref={triggerRef}
        disabled={!mounted}
        className="inline-flex items-center justify-center w-11 h-11 rounded-[10px] border border-[#DFE5EE] bg-white text-[#0B172A] hover:bg-[#F1F4F8] motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls="public-mobile-menu"
        aria-label={open ? (ar ? "إغلاق القائمة" : en ? "Close menu" : "Fermer le menu") : (ar ? "فتح القائمة" : en ? "Open menu" : "Ouvrir le menu")}
      >
        <Icon name={open ? "close" : "menu"} size={21} />
      </button>

      {open && mounted
        ? createPortal(
            <>
              <div
                className="fixed inset-0 bg-[#0B172A]/45 z-[9998] motion-safe:transition-opacity"
                onClick={closeMenu}
                aria-hidden="true"
              />
              <div
                ref={panelRef}
                id="public-mobile-menu"
                dir={ar ? "rtl" : "ltr"}
                className="fixed inset-y-0 end-0 z-[9999] w-full max-w-[350px] h-[100dvh] bg-white border-s border-[#DFE5EE] flex flex-col p-5 overflow-y-auto"
                role="dialog"
                aria-modal="true"
                aria-label={ar ? "قائمة التنقل" : en ? "Navigation menu" : "Menu de navigation"}
              >
                <div className="flex items-center justify-between pb-4 border-b border-[#DFE5EE] mb-4 shrink-0 gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Image
                      src="/brand/anei-mark-trimmed-2x.webp"
                      alt="ANEI"
                      width={2120}
                      height={1117}
                      unoptimized
                      className="h-[30px] w-auto object-contain shrink-0"
                    />
                    <span className="h-6 w-px bg-[#DFE5EE] shrink-0" aria-hidden="true" />
                    <span className="flex flex-col leading-tight min-w-0">
                      <span className="text-[13px] font-bold text-[#0B172A] truncate">
                        {ar ? "الأكاديمية الوطنية" : en ? "National Academy" : "Académie Nationale"}
                      </span>
                      <span className="text-[11px] font-medium text-[#4A5468] truncate">
                        {ar ? "للتربية الدامجة" : en ? "of Inclusive Education" : "de l’Éducation Inclusive"}
                      </span>
                    </span>
                  </div>
                  <button
                    data-mobile-menu-close="true"
                    autoFocus
                    type="button"
                    onClick={closeMenu}
                    className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] -me-1.5 rounded-full text-[#4A5468] hover:text-[#0B172A] hover:bg-[#F1F4F8] motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
                    aria-label={ar ? "إغلاق القائمة" : en ? "Close menu" : "Fermer le menu"}
                  >
                    <Icon name="close" size={20} />
                  </button>
                </div>

                {/* Search inside mobile drawer */}
                <form
                  action={`/${locale}/formations`}
                  method="get"
                  role="search"
                  onSubmit={() => setOpen(false)}
                  className="mb-4 shrink-0"
                >
                  <label htmlFor="mobile-drawer-search" className="sr-only">
                    {ar ? "البحث في دورات وموارد ANEI" : en ? "Search ANEI" : "Rechercher sur ANEI"}
                  </label>
                  <div className="flex items-center rounded-full border border-[#C9D2DF] bg-[#F8FAFC] focus-within:border-[#2559D6] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#2559D6]/20 min-h-[44px] px-3.5 gap-2">
                    <Search size={16} className="text-[#68758A] shrink-0" aria-hidden="true" />
                    <input
                      id="mobile-drawer-search"
                      type="search"
                      name="q"
                      maxLength={100}
                      placeholder={ar ? "ابحث عن تكوين، دليل، مرافق…" : en ? "Search courses, guides, AVS…" : "Rechercher une formation, un guide…"}
                      className="w-full bg-transparent text-[13.5px] text-[#0B172A] placeholder:text-[#68758A] focus:outline-none min-w-0"
                    />
                  </div>
                </form>

                <nav className="flex flex-col gap-1 overflow-y-auto" aria-label={ar ? "التنقل الرئيسي" : en ? "Primary navigation" : "Navigation principale"}>
                  {links.map(([href, label]) => {
                    const target = `/${locale}/${href}`;
                    const current = pathname === target || pathname.startsWith(`${target}/`);
                    return (
                      <Link
                        key={href}
                        href={target}
                        prefetch={true}
                        onClick={closeMenu}
                        aria-current={current ? "page" : undefined}
                        className={`flex items-center min-h-[44px] px-3.5 py-2 rounded-[10px] text-[14.5px] motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6] ${
                          current
                            ? "bg-[#EEF4FC] text-[#0B172A] font-bold border-s-4 border-[#A66F24]"
                            : "text-[#2D3A4F] hover:bg-[#F6F8FB] hover:text-[#0B172A] font-medium"
                        }`}
                      >
                        {label}
                      </Link>
                    );
                  })}
                </nav>

                {/* Institutional & contact links */}
                <div className="mt-4 pt-4 border-t border-[#DFE5EE] flex flex-col gap-2 shrink-0">
                  <Link
                    href={`/${locale}/contact?type=school`}
                    onClick={closeMenu}
                    className="flex items-center gap-2.5 min-h-[44px] px-3 rounded-[10px] text-[13.5px] font-medium text-[#2D3A4F] hover:bg-[#F6F8FB] hover:text-[#0B172A]"
                  >
                    <Building2 size={16} className="text-[#A66F24] shrink-0" aria-hidden="true" />
                    <span>{ar ? "المؤسسات التعليمية" : en ? "Partner institutions" : "Établissements"}</span>
                  </Link>
                  <a
                    href={`tel:${INSTITUTION.phones.national.replaceAll(" ", "")}`}
                    className="flex items-center gap-2.5 min-h-[44px] px-3 rounded-[10px] text-[13.5px] font-medium text-[#2D3A4F] hover:bg-[#F6F8FB] hover:text-[#0B172A]"
                  >
                    <Phone size={16} className="text-[#A66F24] shrink-0" aria-hidden="true" />
                    <bdi dir="ltr">{INSTITUTION.phones.national}</bdi>
                  </a>
                </div>

                {/* Language Switch */}
                <div className="mt-3 pt-3 border-t border-[#DFE5EE] shrink-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#68758A]">
                      {ar ? "اللغة" : en ? "Language" : "Langue"}
                    </span>
                    <div
                      className="flex items-center p-1 rounded-full bg-[#F6F8FB] border border-[#DFE5EE]"
                      role="group"
                      aria-label={ar ? "تغيير اللغة" : en ? "Switch language" : "Changer de langue"}
                      dir="ltr"
                    >
                      <a
                        href={arTarget}
                        onClick={() => setOpen(false)}
                        lang="ar"
                        hrefLang="ar"
                        aria-current={locale === "ar" ? "true" : undefined}
                        className={`inline-flex items-center justify-center min-h-[36px] min-w-[44px] px-3 rounded-full text-xs font-semibold ${
                          locale === "ar" ? "bg-[#0B172A] text-white" : "text-[#4A5468] hover:text-[#0B172A]"
                        }`}
                      >
                        عربي
                      </a>
                      <a
                        href={frTarget}
                        onClick={() => setOpen(false)}
                        lang="fr"
                        hrefLang="fr"
                        aria-current={locale === "fr" ? "true" : undefined}
                        className={`inline-flex items-center justify-center min-h-[36px] min-w-[44px] px-3 rounded-full text-xs font-semibold ${
                          locale === "fr" ? "bg-[#0B172A] text-white" : "text-[#4A5468] hover:text-[#0B172A]"
                        }`}
                      >
                        FR
                      </a>
                    </div>
                  </div>
                </div>

                <div className="mt-auto pt-4 border-t border-[#DFE5EE] flex flex-col gap-2.5 shrink-0">
                  {data?.user ? (
                    <>
                      <Link
                        href={portalPath}
                        onClick={closeMenu}
                        className="w-full inline-flex items-center justify-center min-h-[44px] rounded-full bg-[#0B172A] text-white font-semibold text-sm hover:bg-[#142D66] motion-safe:transition-colors"
                      >
                        {portalLabel}
                      </Link>
                      <button
                        type="button"
                        onClick={logout}
                        className="w-full inline-flex items-center justify-center min-h-[44px] rounded-full border border-[#C9D2DF] text-[#2D3A4F] font-semibold text-sm hover:bg-[#F6F8FB] motion-safe:transition-colors"
                      >
                        {ar ? "تسجيل الخروج" : en ? "Sign out" : "Se déconnecter"}
                      </button>
                    </>
                  ) : (
                    <>
                      <Link
                        href={`/${locale}/connexion`}
                        onClick={closeMenu}
                        className="w-full inline-flex items-center justify-center min-h-[44px] rounded-full border border-[#C9D2DF] text-[#0B172A] font-semibold text-sm hover:bg-[#F6F8FB] motion-safe:transition-colors"
                      >
                        {ar ? "تسجيل الدخول" : en ? "Sign in" : "Connexion"}
                      </Link>
                      <Link
                        href={`/${locale}/inscription`}
                        onClick={closeMenu}
                        className="w-full inline-flex items-center justify-center min-h-[44px] rounded-full bg-[#0B172A] text-white font-semibold text-sm hover:bg-[#142D66] motion-safe:transition-colors"
                      >
                        {ar ? "إنشاء حساب مجاني" : en ? "Sign up free" : "S’inscrire gratuitement"}
                      </Link>
                    </>
                  )}
                </div>
              </div>
            </>,
            document.body,
          )
        : null}
    </div>
  );
}
