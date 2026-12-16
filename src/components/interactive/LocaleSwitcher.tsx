"use client";

import type { Locale } from "@/types";
import { LanguageSwitch } from "@/components/shell/LanguageSwitch";

export function LocaleSwitcher({ locale }: { locale: Locale }) {
  return <LanguageSwitch locale={locale} variant="pill" />;
}
