"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

export type SegmentedFilterItem = {
  key: string;
  label: string;
  count?: number;
  href?: string;
  dotColor?: string;
};

export interface SegmentedFilterProps {
  items: SegmentedFilterItem[];
  activeKey: string;
  onSelect?: (key: string) => void;
  ariaLabel: string;
  mobileMode?: "scroll" | "select";
  desktopWrap?: boolean;
  className?: string;
}

export function SegmentedFilter({
  items,
  activeKey,
  onSelect,
  ariaLabel,
  mobileMode = "scroll",
  desktopWrap = true,
  className = "",
}: SegmentedFilterProps) {
  const router = useRouter();

  const handleSelectChange = (nextKey: string) => {
    const target = items.find((i) => i.key === nextKey);
    if (onSelect) {
      onSelect(nextKey);
      return;
    }
    if (target?.href) {
      router.push(target.href);
    }
  };

  return (
    <div className={`min-w-0 max-w-full ${className}`}>
      {mobileMode === "select" ? (
        <div className="sm:hidden">
          <select
            aria-label={ariaLabel}
            value={activeKey}
            onChange={(e) => handleSelectChange(e.target.value)}
            className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm font-semibold text-[#0B172A] focus:border-[var(--brand-primary,#082D55)] focus:outline-2 focus:outline-offset-1 focus:outline-[var(--brand-primary,#082D55)]"
          >
            {items.map((item) => (
              <option key={item.key} value={item.key}>
                {item.count !== undefined ? `${item.label} (${item.count})` : item.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div
        className={`relative max-w-full ${mobileMode === "select" ? "hidden sm:block" : "block"}`}
      >
        <div
          role={onSelect ? "tablist" : undefined}
          aria-label={ariaLabel}
          className={`flex flex-nowrap items-center gap-1.5 overflow-x-auto rounded-[10px] border border-[#DFE5EE] bg-white p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
            desktopWrap ? "sm:flex-wrap sm:overflow-visible" : ""
          }`}
        >
          {items.map((item) => {
            const active = item.key === activeKey;
            const classes = `inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] px-3 py-1.5 text-xs font-semibold transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--brand-primary,#082D55)] sm:text-sm ${
              active
                ? "bg-[var(--brand-primary,#082D55)] text-white"
                : "text-[#68758A] hover:bg-[#F1F4F8] hover:text-[#0B172A]"
            }`;

            const inner = (
              <>
                {item.dotColor ? (
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: item.dotColor }}
                    aria-hidden="true"
                  />
                ) : null}
                <span>{item.label}</span>
                {item.count !== undefined ? (
                  <span
                    dir="ltr"
                    className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                      active ? "bg-white/20 text-white" : "bg-[#F1F4F8] text-[#48546E]"
                    }`}
                  >
                    {item.count}
                  </span>
                ) : null}
              </>
            );

            if (item.href && !onSelect) {
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={classes}
                >
                  {inner}
                </Link>
              );
            }

            return (
              <button
                key={item.key}
                type="button"
                role={onSelect ? "tab" : undefined}
                aria-selected={onSelect ? active : undefined}
                onClick={() => onSelect?.(item.key)}
                className={classes}
              >
                {inner}
              </button>
            );
          })}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-1 end-0 w-6 rounded-e-[9px] bg-gradient-to-l from-white/90 to-transparent rtl:bg-gradient-to-r sm:hidden"
        />
      </div>
    </div>
  );
}
