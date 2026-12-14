"use client";

import { usePathname } from "next/navigation";
import { Languages } from "lucide-react";
import type { Locale } from "@/types";

export function PersonaLocaleSwitch({
  locale,
  variant = "sidebar",
}: {
  locale: Locale;
  variant?: "sidebar" | "compact";
}) {
  const pathname = usePathname() ?? `/${locale}`;
  const nextLocale: Locale = locale === "fr" ? "ar" : "fr";
  const targetHref = pathname.replace(/^\/(fr|ar)(?=\/|$)/, `/${nextLocale}`) || `/${nextLocale}`;
  const label = locale === "fr" ? "العربية" : "Français";
  const ariaLabel = locale === "fr" ? "Passer à l'interface en arabe" : "التبديل إلى الواجهة الفرنسية";

  if (variant === "compact") {
    return (
      <a
        href={targetHref}
        hrefLang={nextLocale}
        lang={nextLocale}
        aria-label={ariaLabel}
        className="inline-flex min-h-[40px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs font-semibold text-[#0F172A] transition-colors hover:border-[#0056D2] hover:text-[#0056D2]"
      >
        <Languages size={14} strokeWidth={1.8} aria-hidden="true" className="text-[#0056D2]" />
        <span>{label}</span>
      </a>
    );
  }

  return (
    <a
      href={targetHref}
      hrefLang={nextLocale}
      lang={nextLocale}
      aria-label={ariaLabel}
      className="mt-1 flex min-h-[40px] items-center gap-2 rounded-lg px-2 text-xs font-semibold text-[#475569] transition-colors hover:bg-white hover:text-[#0056D2]"
    >
      <Languages size={15} strokeWidth={1.75} aria-hidden="true" className="text-[#64748B]" />
      <span>{locale === "fr" ? "Langue : العربية" : "اللغة: Français"}</span>
    </a>
  );
}
