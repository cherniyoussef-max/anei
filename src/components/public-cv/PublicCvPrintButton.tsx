"use client";

import { Printer } from "lucide-react";

export function PublicCvPrintButton({ label }: { label: string }) {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="public-cv-no-print inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#C9D2DF] bg-white px-4 py-2 text-sm font-semibold text-[#0B172A] transition-colors hover:bg-[#F1F4F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
    >
      <Printer size={16} strokeWidth={1.75} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
