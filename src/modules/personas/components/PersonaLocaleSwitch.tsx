"use client";

import type { Locale } from "@/types";
import { LanguageSwitch } from "@/components/shell/LanguageSwitch";

export function PersonaLocaleSwitch({
  locale,
  variant = "sidebar",
}: {
  locale: Locale;
  variant?: "sidebar" | "compact";
}) {
  return (
    <LanguageSwitch
      locale={locale}
      variant={variant === "compact" ? "compact" : "row"}
    />
  );
}
