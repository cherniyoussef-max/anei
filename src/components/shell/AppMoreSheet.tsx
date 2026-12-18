"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { Bell, ChevronRight, Globe, HelpCircle, UserCheck, X } from "lucide-react";
import type { Locale } from "@/types";
import type { PersonaSpaceOption } from "@/modules/personas/domain/permissions";
import type { SpaceNavItem } from "@/modules/personas/domain/navigation";
import { PersonaSpaceSwitcher } from "@/modules/personas/components/PersonaSpaceSwitcher";
import { StudentSignOutButton } from "@/components/student/StudentSignOutButton";
import { LanguageSwitch } from "@/components/shell/LanguageSwitch";
import { SpaceNavIcon } from "@/components/shell/AppIcon";
import { DirectionalIcon } from "@/components/ui/Icon";

function isItemActive(pathname: string, href: string, base: string, matchExact?: boolean): boolean {
  const cleanHref = href.split("#")[0]?.split("?")[0] ?? href;
  if (href.includes("#") || href.includes("?")) return false;
  if (cleanHref === base || matchExact) return pathname === cleanHref;
  const within = cleanHref.startsWith(`${base}/`);
  return pathname === cleanHref || (within && pathname.startsWith(`${cleanHref}/`));
}

export function AppMoreSheet({
  open,
  onClose,
  triggerRef,
  locale,
  roleLabel,
  user,
  base,
  allItems,
  moreItems,
  profileHref,
  availableSpaces,
  pathname,
}: {
  open: boolean;
  onClose: () => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  locale: Locale;
  roleLabel: string;
  user: { name: string; email: string };
  base: string;
  allItems: SpaceNavItem[];
  moreItems: SpaceNavItem[];
  profileHref?: string;
  availableSpaces: PersonaSpaceOption[];
  pathname: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const ar = locale === "ar";
  const en = locale === "en";
  const initial = user.name.trim().charAt(0).toLocaleUpperCase(locale) || "A";

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
      requestAnimationFrame(() => {
        closeBtnRef.current?.focus();
      });
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  function handleDialogClose() {
    onClose();
    requestAnimationFrame(() => {
      triggerRef.current?.focus();
    });
  }

  // Show remaining items first; if all items fit in the 4 bottom tabs, still show profile/help/lang/signout clearly
  const displayItems = moreItems.length > 0 ? moreItems : allItems;
  const profileInDisplay = profileHref
    ? displayItems.some((item) => item.href === profileHref)
    : false;

  return (
    <dialog
      id="app-more-sheet"
      ref={dialogRef}
      aria-labelledby="app-more-sheet-title"
      onClose={handleDialogClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          event.currentTarget.close();
        }
      }}
      className="app-more-sheet fixed inset-x-0 bottom-0 top-auto z-50 m-0 w-full max-w-none rounded-t-2xl border-t border-[#DFE5EE] bg-white p-0 text-[#0B172A] shadow-2xl backdrop:bg-[#0B172A]/45 lg:hidden"
    >
      <div className="flex max-h-[85dvh] flex-col">
        {/* Grab handle & header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--brand-primary,#082D55)] text-sm font-bold text-white"
              aria-hidden="true"
            >
              {initial}
            </span>
            <div className="min-w-0">
              <h2
                id="app-more-sheet-title"
                className="truncate text-sm font-bold text-[#0B172A]"
              >
                {user.name}
              </h2>
              <p className="truncate text-xs font-semibold text-[var(--brand-gold-text,#855718)]">
                {roleLabel}
              </p>
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label={ar ? "إغلاق القائمة" : en ? "Close menu" : "Fermer le menu"}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[#DFE5EE] bg-[#F8FAFC] text-[#0B172A] transition-[background-color,transform] duration-150 ease-out hover:bg-[#F1F5F9] active:scale-[0.96] motion-reduce:transition-none"
          >
            <X size={20} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable sheet body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {availableSpaces.length > 1 ? (
            <div className="mb-3">
              <PersonaSpaceSwitcher locale={locale} spaces={availableSpaces} variant="drawer" />
            </div>
          ) : null}

          <nav
            aria-label={ar ? "المزيد من الصفحات" : en ? "More sections" : "Autres rubriques"}
            className="flex flex-col gap-1"
          >
            {displayItems.map((item) => {
              const active = isItemActive(pathname, item.href, base, item.matchExact);
              const label = ar ? item.ar : en ? item.en : item.fr;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => dialogRef.current?.close()}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-[48px] items-center justify-between gap-3 rounded-xl border-s-[3px] px-3 py-2.5 text-sm font-semibold transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.98] motion-reduce:transition-none ${
                    active
                      ? "border-[var(--brand-gold,#C9913F)] bg-[var(--brand-gold-soft,#FAF4EA)] text-[var(--brand-primary,#082D55)]"
                      : "border-transparent text-[#2D3A4F] hover:bg-[#F6F8FB] hover:text-[#0B172A]"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <SpaceNavIcon
                      name={item.icon}
                      size={19}
                      strokeWidth={active ? 2.1 : 1.75}
                      className={active ? "shrink-0 text-[var(--brand-gold-text,#855718)]" : "shrink-0 text-[#68758A]"}
                    />
                    <span className="truncate">{label}</span>
                  </span>
                  <DirectionalIcon
                    icon={ChevronRight}
                    size={16}
                    strokeWidth={1.75}
                    className="shrink-0 text-[#94A3B8]"
                  />
                </Link>
              );
            })}

            {profileHref && !profileInDisplay ? (
              <Link
                href={profileHref}
                onClick={() => dialogRef.current?.close()}
                aria-current={pathname === profileHref ? "page" : undefined}
                className={`flex min-h-[48px] items-center justify-between gap-3 rounded-xl border-s-[3px] px-3 py-2.5 text-sm font-semibold transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.98] motion-reduce:transition-none ${
                  pathname === profileHref
                    ? "border-[var(--brand-gold,#C9913F)] bg-[var(--brand-gold-soft,#FAF4EA)] text-[var(--brand-primary,#082D55)]"
                    : "border-transparent text-[#2D3A4F] hover:bg-[#F6F8FB] hover:text-[#0B172A]"
                }`}
              >
                <span className="flex min-w-0 items-center gap-3">
                  <UserCheck size={19} strokeWidth={1.75} className="shrink-0 text-[#68758A]" aria-hidden="true" />
                  <span className="truncate">{ar ? "الملف الشخصي" : en ? "Profile" : "Mon profil"}</span>
                </span>
                <DirectionalIcon icon={ChevronRight} size={16} strokeWidth={1.75} className="shrink-0 text-[#94A3B8]" />
              </Link>
            ) : null}

            <Link
              href={`/${locale}/dashboard/notifications`}
              onClick={() => dialogRef.current?.close()}
              aria-current={pathname === `/${locale}/dashboard/notifications` ? "page" : undefined}
              className="flex min-h-[48px] items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-[#2D3A4F] transition-[background-color,color,transform] duration-150 ease-out hover:bg-[#F6F8FB] hover:text-[#0B172A] active:scale-[0.98] motion-reduce:transition-none"
            >
              <span className="flex min-w-0 items-center gap-3">
                <Bell size={19} strokeWidth={1.75} className="shrink-0 text-[#68758A]" aria-hidden="true" />
                <span className="truncate">{ar ? "الإشعارات" : en ? "Notifications" : "Notifications"}</span>
              </span>
              <DirectionalIcon icon={ChevronRight} size={16} strokeWidth={1.75} className="shrink-0 text-[#94A3B8]" />
            </Link>
          </nav>

          {/* Utilities: Language, Help, Public site, Sign out */}
          <div className="mt-3 flex flex-col gap-1 border-t border-[#E2E8F0] pt-3">
            <LanguageSwitch locale={locale} variant="row" />

            <Link
              href={`/${locale}/contact`}
              onClick={() => dialogRef.current?.close()}
              className="flex min-h-[44px] items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm font-semibold text-[#2D3A4F] transition-[background-color,color] duration-150 hover:bg-[#F6F8FB] hover:text-[#0B172A]"
            >
              <span className="flex items-center gap-3">
                <HelpCircle size={18} strokeWidth={1.75} className="shrink-0 text-[#68758A]" aria-hidden="true" />
                <span>{ar ? "المساعدة والدعم" : en ? "Help & support" : "Aide & contact"}</span>
              </span>
              <DirectionalIcon icon={ChevronRight} size={16} strokeWidth={1.75} className="shrink-0 text-[#94A3B8]" />
            </Link>

            <Link
              href={`/${locale}`}
              onClick={() => dialogRef.current?.close()}
              className="flex min-h-[44px] items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm font-semibold text-[#2D3A4F] transition-[background-color,color] duration-150 hover:bg-[#F6F8FB] hover:text-[#0B172A]"
            >
              <span className="flex items-center gap-3">
                <Globe size={18} strokeWidth={1.75} className="shrink-0 text-[#68758A]" aria-hidden="true" />
                <span>{ar ? "موقع ANEI العام" : en ? "ANEI public site" : "Site public ANEI"}</span>
              </span>
              <DirectionalIcon icon={ChevronRight} size={16} strokeWidth={1.75} className="shrink-0 text-[#94A3B8]" />
            </Link>

            <div className="mt-1 border-t border-[#F1F5F9] pt-2">
              <StudentSignOutButton locale={locale} variant="sheet" />
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
