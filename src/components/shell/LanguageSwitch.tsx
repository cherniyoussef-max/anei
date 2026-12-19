"use client";

import { usePathname } from "next/navigation";
import { languageHref } from "@/lib/navigation";
import { Languages } from "lucide-react";
import type { Locale } from "@/types";

export function LanguageSwitch({
  locale,
  variant = "pill",
  className = "",
}: {
  locale: Locale;
  variant?: "pill" | "row" | "compact";
  className?: string;
}) {
  const pathname = usePathname() ?? `/${locale}`;
  const nextLocale: Locale = locale === "ar" ? "fr" : "ar";
  const targetPath = languageHref(pathname, "", nextLocale) || `/${nextLocale}`;

  const label = locale === "ar" ? "Français" : "عربي";
  const ariaLabel =
    locale === "ar"
      ? "التبديل إلى الواجهة الفرنسية"
      : "Passer l’interface en arabe";

  function handleClick(event: React.MouseEvent<HTMLAnchorElement>) {
    if (typeof window === "undefined") return;
    // A full document load lets the root layout re-read lang/dir for the new locale.
    event.currentTarget.href = languageHref(pathname, window.location.search.slice(1), nextLocale) || targetPath;
  }

  if (variant === "row") {
    return (
      <a
        href={targetPath}
        hrefLang={nextLocale}
        lang={nextLocale}
        aria-label={ariaLabel}
        data-testid="language-switch"
        onClick={handleClick}
        className={`flex min-h-[44px] items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm font-semibold text-[#334155] transition-[background-color,color,transform] duration-200 ease-out hover:bg-[#F1F5F9] hover:text-[var(--brand-primary)] active:scale-[0.98] motion-reduce:transition-none ${className}`}
      >
        <span className="flex items-center gap-2.5">
          <Languages size={17} strokeWidth={1.8} aria-hidden="true" className="text-[var(--brand-primary)]" />
          <span>{locale === "ar" ? "اللغة" : "Langue"}</span>
        </span>
        <span className="rounded-md border border-[#DFE5EE] bg-[#F8FAFC] px-2.5 py-0.5 text-xs font-bold text-[#0F172A]">
          {label}
        </span>
      </a>
    );
  }

  if (variant === "compact") {
    return (
      <a
        href={targetPath}
        hrefLang={nextLocale}
        lang={nextLocale}
        aria-label={ariaLabel}
        data-testid="language-switch"
        onClick={handleClick}
        className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-bold text-[#0F172A] transition-[border-color,color,background-color,transform] duration-200 ease-out hover:border-[var(--brand-primary)] hover:bg-white hover:text-[var(--brand-primary)] active:scale-[0.97] motion-reduce:transition-none ${className}`}
      >
        <Languages size={15} strokeWidth={1.85} aria-hidden="true" className="text-[var(--brand-primary)]" />
        <span className="!inline whitespace-nowrap">{label}</span>
      </a>
    );
  }

  return (
    <a
      href={targetPath}
      hrefLang={nextLocale}
      lang={nextLocale}
      aria-label={ariaLabel}
      data-testid="language-switch"
      onClick={handleClick}
      className={`locale-switcher inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full border border-[#DFE5EE] bg-[#F8FAFC] px-3.5 text-xs font-bold text-[#0B172A] transition-[border-color,color,background-color,transform] duration-200 ease-out hover:border-[#2559D6] hover:bg-white hover:text-[#2559D6] active:scale-[0.97] motion-reduce:transition-none ${className}`}
    >
      <Languages size={15} strokeWidth={1.85} aria-hidden="true" className="text-[#2559D6]" />
      <span className="!inline whitespace-nowrap">{label}</span>
    </a>
  );
}
