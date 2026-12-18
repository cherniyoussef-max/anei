"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Locale } from "@/types";
import { getFirstName } from "@/lib/formatters";
import { authClient, useSession } from "@/lib/auth-client";
import { Icon } from "@/components/ui/Icon";

export type InitialAccountUser = {
  name: string;
  email: string;
  role: string;
  primaryPersona?: string | null;
  profileType?: string | null;
  portalHref: string;
} | null;

export function AccountActions({
  locale,
  initialUser = null,
  publicStyle,
}: {
  locale: Locale;
  initialUser?: InitialAccountUser;
  publicStyle?: "home" | "editorial";
}) {
  const { data, isPending } = useSession();
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const ar = locale === "ar";
  const en = locale === "en";
  const [menuState, setMenuState] = useState<{ open: boolean; pathname: string }>({
    open: false,
    pathname,
  });
  const open = menuState.open && menuState.pathname === pathname;
  const setOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setMenuState((prev) => {
        const currentOpen = prev.open && prev.pathname === pathname;
        const resolved = typeof next === "function" ? next(currentOpen) : next;
        return { open: resolved, pathname };
      });
    },
    [pathname],
  );
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);
  const [position, setPosition] = useState<{
    alignEdge: "end" | "start";
    offsetPx: number;
  }>({ alignEdge: "end", offsetPx: 0 });
  const alignEdge = open ? position.alignEdge : "end";
  const offsetPx = open ? position.offsetPx : 0;

  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const hasSessionCookie =
    typeof document !== "undefined" && document.cookie.includes("session_token");

  // Close on outside tap/click or Escape, returning focus to trigger
  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        requestAnimationFrame(() => triggerRef.current?.focus());
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, setOpen]);

  // Collision detection on tablet/desktop popover so it never extends past viewport edges in LTR or RTL
  useLayoutEffect(() => {
    if (!open) return;

    function adjustPosition() {
      const panel = panelRef.current;
      const trigger = triggerRef.current;
      if (!panel || !trigger) return;
      if (window.innerWidth < 640) {
        setPosition({ alignEdge: "end", offsetPx: 0 });
        return;
      }

      const vw = window.innerWidth;
      const triggerRect = trigger.getBoundingClientRect();
      const panelWidth = panel.offsetWidth || 232;
      const isRtl = document.documentElement.dir === "rtl";

      // Default is end-aligned (right in LTR, left in RTL)
      const endAlignedLeft = isRtl ? triggerRect.left : triggerRect.right - panelWidth;
      const endAlignedRight = endAlignedLeft + panelWidth;
      const startAlignedLeft = isRtl ? triggerRect.right - panelWidth : triggerRect.left;
      const startAlignedRight = startAlignedLeft + panelWidth;

      let chosenAlign: "end" | "start" = "end";
      let left = endAlignedLeft;
      let right = endAlignedRight;

      if (left < 8 || right > vw - 8) {
        if (startAlignedLeft >= 8 && startAlignedRight <= vw - 8) {
          chosenAlign = "start";
          left = startAlignedLeft;
          right = startAlignedRight;
        }
      }

      let shift = 0;
      if (left < 8) {
        shift = 8 - left;
      } else if (right > vw - 8) {
        shift = vw - 8 - right;
      }
      setPosition({ alignEdge: chosenAlign, offsetPx: shift });
    }

    const rafId = requestAnimationFrame(adjustPosition);
    window.addEventListener("resize", adjustPosition);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", adjustPosition);
    };
  }, [open]);

  // If initialUser is provided by SSR, use it to ensure 100% hydration matching with 0 layout shift
  const user =
    data?.user ??
    (initialUser
      ? {
          name: initialUser.name,
          email: initialUser.email,
          role: initialUser.role,
          profileType: initialUser.profileType ?? undefined,
        }
      : null);

  if (!user) {
    if (isPending && hasSessionCookie) {
      return (
        <div
          className="account-chip-skeleton animate-pulse w-11 sm:w-24"
          style={{
            display: "inline-flex",
            alignItems: "center",
            height: 44,
            borderRadius: 9999,
            background: "rgba(15, 23, 42, 0.06)",
          }}
          aria-hidden="true"
        />
      );
    }

    if (publicStyle) {
      const loginLabel = ar ? "تسجيل الدخول" : en ? "Sign in" : "Connexion";
      const registerLabel = ar ? "إنشاء حساب مجاني" : en ? "Sign up free" : "S’inscrire gratuitement";
      return (
        <div
          className={`prototype-header-account prototype-account-${publicStyle} hidden sm:flex sm:w-auto justify-end`}
        >
          <Link
            className="prototype-header-login inline-flex items-center justify-center min-h-[44px] px-2.5 lg:px-3.5 text-[13px] lg:text-[13.5px] font-semibold text-[#0B172A] hover:bg-[#F1F4F8] rounded-[12px] whitespace-nowrap motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
            href={`/${locale}/connexion`}
          >
            {loginLabel}
          </Link>
          <Link
            className="prototype-header-register inline-flex items-center justify-center min-h-[44px] px-3.5 lg:px-5 text-[13px] lg:text-[13.5px] font-semibold bg-[#0B172A] text-white hover:bg-[#142D66] rounded-[12px] whitespace-nowrap motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
            href={`/${locale}/inscription`}
          >
            {registerLabel}
          </Link>
        </div>
      );
    }

    return (
      <Link
        className="inline-flex items-center justify-center gap-1.5 min-h-11 min-w-11 px-3.5 sm:px-4.5 rounded-[12px] font-semibold text-[13px] bg-[#0b1f4b] text-white hover:bg-[#1b3a7a] transition-all shadow-xs hover:shadow-sm"
        href={`/${locale}/connexion`}
        aria-label={ar ? "تسجيل الدخول / حسابي" : en ? "Sign in / My account" : "Se connecter / Mon compte"}
      >
        <Icon name="user" size={16} />
        <span className="hidden sm:inline">
          {ar ? "تسجيل الدخول" : en ? "Sign In" : "Connexion"}
        </span>
      </Link>
    );
  }

  const firstName = getFirstName(
    user.name,
    ar ? "حسابي" : en ? "Account" : "Compte",
  );
  const initial = firstName.charAt(0).toLocaleUpperCase(locale);
  const isAdmin = ["ADMIN", "SUPER_ADMIN"].includes(String(user.role));
  const resolvedPortal = initialUser?.portalHref;
  const portalPath = isAdmin ? `/${locale}/admin` : resolvedPortal || `/${locale}/portal`;
  const profilePath =
    resolvedPortal &&
    !resolvedPortal.endsWith("/pending-review") &&
    !resolvedPortal.endsWith("/admin")
      ? `${resolvedPortal}/profil`
      : `/${locale}/dashboard/profil`;
  const portalLabel = isAdmin
    ? ar
      ? "لوحة الإدارة"
      : en
        ? "Admin Console"
        : "Console d’administration"
    : ar
      ? "مساحتي"
      : en
        ? "My space"
        : "Mon espace";

  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutFailed(false);
    const result = await authClient.signOut();
    if (result.error) {
      setLogoutFailed(true);
      setLoggingOut(false);
      return;
    }
    setOpen(false);
    router.push(`/${locale}`);
    router.refresh();
  }

  const menuId = "public-account-menu-panel";

  return (
    <div ref={wrapRef} className="account-actions account-menu relative" data-open={open ? "true" : "false"}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={menuId}
        aria-label={
          ar
            ? `قائمة حساب ${firstName}`
            : en
              ? `${firstName} account menu`
              : `Menu du compte de ${firstName}`
        }
        className="account-chip min-h-[44px] min-w-[44px] inline-flex items-center justify-center sm:justify-start gap-2 rounded-full border border-[#DFE5EE] bg-white p-0.5 sm:px-2 sm:pe-3 text-[13px] font-semibold text-[#0B172A] transition-[border-color,background-color,transform] duration-150 ease-out hover:border-[var(--brand-primary,#082D55)] hover:bg-[#F8FAFC] active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary,#082D55)]"
      >
        <span
          className="grid h-9 w-9 sm:h-8 sm:w-8 shrink-0 place-items-center rounded-full bg-[#0B172A] text-xs font-bold text-white"
          aria-hidden="true"
        >
          {initial}
        </span>
        <span className="hidden sm:inline max-w-[96px] truncate">{firstName}</span>
        <Icon
          name="chevron"
          directional
          size={15}
          className={`hidden sm:inline text-[#68758A] transition-transform duration-150 motion-reduce:transition-none ${
            open ? "rotate-90 rtl:-rotate-90" : ""
          }`}
        />
      </button>

      {open ? (
        <>
          {/* Mobile backdrop */}
          <div
            className="fixed inset-0 z-[60] bg-[#0B172A]/45 sm:hidden"
            aria-hidden="true"
            onClick={() => {
              setOpen(false);
              requestAnimationFrame(() => triggerRef.current?.focus());
            }}
          />

          <div
            ref={panelRef}
            id={menuId}
            role="menu"
            data-account-menu="true"
            aria-label={ar ? "قائمة الحساب" : en ? "Account menu" : "Menu du compte"}
            style={offsetPx !== 0 ? { transform: `translateX(${offsetPx}px)` } : undefined}
            className={`account-menu-panel fixed inset-x-0 bottom-0 z-[70] grid gap-1 rounded-t-2xl border-t border-[#DFE5EE] bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:absolute sm:inset-x-auto sm:bottom-auto sm:top-[calc(100%+8px)] sm:z-50 sm:w-60 sm:rounded-xl sm:border sm:p-2 sm:shadow-xl ${
              alignEdge === "start" ? "sm:start-0 sm:end-auto" : "sm:end-0 sm:start-auto"
            }`}
          >
            {/* Mobile sheet header */}
            <div className="mb-1 flex items-center justify-between border-b border-[#F1F5F9] pb-3 sm:hidden">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#0B172A] text-xs font-bold text-white"
                  aria-hidden="true"
                >
                  {initial}
                </span>
                <div className="min-w-0">
                  <strong className="block truncate text-sm font-bold text-[#0B172A]">
                    {user.name}
                  </strong>
                  <span className="block truncate text-xs text-[#68758A]" dir="ltr">
                    {user.email}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  requestAnimationFrame(() => triggerRef.current?.focus());
                }}
                aria-label={ar ? "إغلاق القائمة" : en ? "Close menu" : "Fermer le menu"}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[#DFE5EE] bg-[#F8FAFC] text-[#0B172A]"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            {isAdmin ? (
              <Link
                role="menuitem"
                href={`/${locale}/admin`}
                onClick={() => setOpen(false)}
                className="flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-semibold text-[#2D3A4F] transition-colors hover:bg-[#F6F8FB] hover:text-[#2559D6]"
              >
                <Icon name="shield" size={17} />
                <span>{ar ? "لوحة الإدارة" : en ? "Admin Console" : "Console d’administration"}</span>
              </Link>
            ) : (
              <>
                <Link
                  role="menuitem"
                  href={portalPath}
                  onClick={() => setOpen(false)}
                  className="flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-semibold text-[#2D3A4F] transition-colors hover:bg-[#F6F8FB] hover:text-[#2559D6]"
                >
                  <Icon name="graduation" size={17} />
                  <span>{portalLabel}</span>
                </Link>
                <Link
                  role="menuitem"
                  href={profilePath}
                  onClick={() => setOpen(false)}
                  className="flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-semibold text-[#2D3A4F] transition-colors hover:bg-[#F6F8FB] hover:text-[#2559D6]"
                >
                  <Icon name="user" size={17} />
                  <span>{ar ? "ملفي الشخصي" : en ? "My profile" : "Mon profil"}</span>
                </Link>
                <Link
                  role="menuitem"
                  href={`/${locale}/dashboard/notifications`}
                  onClick={() => setOpen(false)}
                  className="flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-semibold text-[#2D3A4F] transition-colors hover:bg-[#F6F8FB] hover:text-[#2559D6]"
                >
                  <Icon name="bell" size={17} />
                  <span>{ar ? "الإشعارات" : en ? "Notifications" : "Notifications"}</span>
                </Link>
              </>
            )}

            <button
              role="menuitem"
              className="account-menu-signout mt-1 flex min-h-[44px] items-center gap-2.5 border-t border-[#E2E8F0] px-3 pt-3 pb-2 text-start text-sm font-semibold text-[#B91C1C] transition-colors hover:bg-[#FEF2F2] rounded-b-lg"
              type="button"
              onClick={logout}
              disabled={loggingOut}
              aria-busy={loggingOut}
            >
              <Icon name="arrow" directional size={16} />
              <span>
                {loggingOut
                  ? ar
                    ? "جارٍ الخروج..."
                    : en
                      ? "Signing out..."
                      : "Déconnexion..."
                  : ar
                    ? "تسجيل الخروج"
                    : en
                      ? "Sign out"
                      : "Se déconnecter"}
              </span>
            </button>

            {logoutFailed ? (
              <span className="px-3 text-xs font-medium text-[#B91C1C]" role="alert">
                {ar
                  ? "تعذر تسجيل الخروج."
                  : en
                    ? "Unable to sign out."
                    : "Déconnexion impossible."}
              </span>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
