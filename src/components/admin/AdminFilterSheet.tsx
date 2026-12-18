"use client";

import type { ReactNode } from "react";
import type { Locale } from "@/types";
import { FilterBottomSheet } from "@/components/ui/FilterBottomSheet";

export function AdminFilterSheet({
  locale,
  activeCount = 0,
  resetHref,
  title,
  triggerLabel,
  children,
}: {
  locale: Locale;
  activeCount?: number;
  resetHref?: string;
  title?: string;
  triggerLabel?: string;
  children: ReactNode;
}) {
  return (
    <>
      <div className="sm:hidden">
        <FilterBottomSheet
          locale={locale}
          activeCount={activeCount}
          resetHref={resetHref}
          title={title}
          triggerLabel={triggerLabel}
        >
          {children}
        </FilterBottomSheet>
      </div>
      <div className="hidden sm:block">{children}</div>
    </>
  );
}
