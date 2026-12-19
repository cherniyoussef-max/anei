"use client";

import dynamic from "next/dynamic";
import { useCallback, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import type { Locale } from "@/types";

const MobileMenuPanel = dynamic(() => import("./MobileMenuPanel").then((mod) => mod.MobileMenuPanel));

export function MobileMenu({ locale }: { locale: Locale }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const ar = locale === "ar";
  const en = locale === "en";
  const closeMenu = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  return (
    <div className="mobile-menu-wrap">
      <button
        ref={triggerRef}
        className="inline-flex items-center justify-center w-11 h-11 rounded-[12px] border border-[#DFE5EE] bg-white text-[#0B172A] hover:bg-[#F1F4F8] motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls="public-mobile-menu"
        aria-label={open ? (ar ? "إغلاق القائمة" : en ? "Close menu" : "Fermer le menu") : (ar ? "فتح القائمة" : en ? "Open menu" : "Ouvrir le menu")}
      >
        <Icon name={open ? "close" : "menu"} size={21} />
      </button>
      {open ? <MobileMenuPanel locale={locale} closeMenu={closeMenu} /> : null}
    </div>
  );
}
