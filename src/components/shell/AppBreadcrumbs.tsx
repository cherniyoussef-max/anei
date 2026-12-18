"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";
import type { Locale } from "@/types";
import type { Persona } from "@/modules/personas/domain/permissions";
import type { SpaceNavItem } from "@/modules/personas/domain/navigation";
import { buildRouteBreadcrumbs, type BreadcrumbSegment } from "@/modules/personas/domain/breadcrumbs";

export { buildRouteBreadcrumbs, type BreadcrumbSegment };

type BreadcrumbTitleContextValue = {
  tailTitle: string | null;
  setTailTitle: (title: string | null) => void;
};

const BreadcrumbTitleContext = createContext<BreadcrumbTitleContextValue>({
  tailTitle: null,
  setTailTitle: () => {},
});

export function ShellBreadcrumbProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const currentPath = pathname ?? "";
  const [state, setState] = useState<{ path: string; title: string | null }>({
    path: currentPath,
    title: null,
  });

  const setTailTitle = useCallback(
    (title: string | null) => {
      setState((prev) => {
        if (prev.path === currentPath && prev.title === title) return prev;
        return { path: currentPath, title };
      });
    },
    [currentPath],
  );

  const value = useMemo<BreadcrumbTitleContextValue>(
    () => ({
      tailTitle: state.path === currentPath ? state.title : null,
      setTailTitle,
    }),
    [currentPath, state, setTailTitle],
  );

  return (
    <BreadcrumbTitleContext.Provider value={value}>
      {children}
    </BreadcrumbTitleContext.Provider>
  );
}

export function ShellBreadcrumbTitle({ title }: { title: string }) {
  const { setTailTitle } = useContext(BreadcrumbTitleContext);
  useEffect(() => {
    setTailTitle(title);
    return () => setTailTitle(null);
  }, [title, setTailTitle]);
  return null;
}

export function AppBreadcrumbs({
  locale,
  persona,
  roleLabel,
  base,
  items,
}: {
  locale: Locale;
  persona: Persona;
  roleLabel: string;
  base: string;
  items: SpaceNavItem[];
}) {
  const pathname = usePathname() ?? base;
  const { tailTitle } = useContext(BreadcrumbTitleContext);
  const ar = locale === "ar";
  const en = locale === "en";

  const crumbs = useMemo(
    () =>
      buildRouteBreadcrumbs({
        pathname,
        locale,
        persona,
        roleLabel,
        base,
        items,
        tailTitle,
      }),
    [pathname, locale, persona, roleLabel, base, items, tailTitle],
  );

  const lastCrumb = crumbs[crumbs.length - 1];
  const hasMiddleCollapse = crumbs.length > 2;

  return (
    <nav
      aria-label={ar ? "مسار التنقل" : en ? "Breadcrumb" : "Fil d’Ariane"}
      className="flex min-w-0 items-center gap-1.5 text-sm"
    >
      {/* Phone (<640px): show page title only (bottom tabs already indicate the section) */}
      {lastCrumb ? (
        <span
          aria-current="page"
          className="truncate text-[15px] font-bold text-[#0B172A] sm:hidden"
          title={lastCrumb.label}
        >
          {lastCrumb.label}
        </span>
      ) : null}

      {/* Tablet & Laptop (>=640px): full breadcrumb trail */}
      <ol className="hidden sm:flex min-w-0 items-center gap-1.5">
        {crumbs.map((crumb, index) => {
          const isFirst = index === 0;
          const isLast = index === crumbs.length - 1;
          const isMiddle = !isFirst && !isLast;

          return (
            <li
              key={`${crumb.label}-${index}`}
              className={`flex min-w-0 items-center gap-1.5 ${
                isMiddle ? "hidden sm:flex" : "flex"
              }`}
            >
              {index > 0 && (
                <>
                  {hasMiddleCollapse && isLast && (
                    <>
                      <DirectionalIcon
                        icon={ChevronRight}
                        size={14}
                        strokeWidth={1.75}
                        className="shrink-0 text-[#94A3B8] sm:hidden"
                      />
                      <span
                        className="text-xs font-medium text-[#64748B] sm:hidden"
                        aria-hidden="true"
                      >
                        …
                      </span>
                    </>
                  )}
                  <DirectionalIcon
                    icon={ChevronRight}
                    size={14}
                    strokeWidth={1.75}
                    className="shrink-0 text-[#94A3B8]"
                  />
                </>
              )}

              {isLast || !crumb.href ? (
                <span
                  aria-current={isLast ? "page" : undefined}
                  className="truncate font-semibold text-[#0B172A] max-w-[280px] lg:max-w-[420px]"
                  title={crumb.label}
                >
                  {crumb.label}
                </span>
              ) : (
                <Link
                  href={crumb.href}
                  className={`truncate font-medium text-[#475569] transition-colors hover:text-[var(--brand-primary,#082D55)] ${
                    isFirst ? "max-w-[200px]" : "max-w-[160px]"
                  }`}
                  title={crumb.label}
                >
                  {crumb.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
