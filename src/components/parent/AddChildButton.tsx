"use client";

import { useState } from "react";
import { UserPlus } from "lucide-react";
import type { Locale } from "@/types";
import { AddChildModal } from "@/components/parent/AddChildModal";

export function AddChildButton({
  locale,
  className = "",
  label,
  variant = "primary",
}: {
  locale: Locale;
  className?: string;
  label?: string;
  variant?: "primary" | "secondary" | "outline";
}) {
  const [isOpen, setIsOpen] = useState(false);
  const ar = locale === "ar";

  const defaultLabel = ar ? "إضافة طفل" : "Ajouter un enfant";

  const variantClasses =
    variant === "primary"
      ? "bg-[#2559D6] text-white hover:bg-[#1745B8]"
      : variant === "secondary"
        ? "bg-[#F6F8FB] border border-[#DFE5EE] text-[#0B172A] hover:bg-[#EEF2F7]"
        : "border border-[#C9D2DF] text-[#2559D6] bg-white hover:bg-[#F6F8FB]";

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] px-4 py-2.5 text-sm font-semibold transition-all duration-150 active:scale-[0.97] cursor-pointer ${variantClasses} ${className}`}
      >
        <UserPlus size={16} strokeWidth={2} aria-hidden="true" />
        <span>{label ?? defaultLabel}</span>
      </button>

      <AddChildModal
        locale={locale}
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
      />
    </>
  );
}
