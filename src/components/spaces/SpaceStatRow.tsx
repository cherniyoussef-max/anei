import Link from "next/link";
import { ArrowRight, Info, type LucideIcon } from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";

export type SpaceStatItem = {
  key: string;
  icon: LucideIcon;
  label: string;
  value: number;
  displayValue?: string;
  sub?: string;
  href?: string;
};

export function SpaceStatRow({
  stats,
  emptyHint,
  maxItems = 3,
  heading,
}: {
  stats: SpaceStatItem[];
  emptyHint: {
    text: string;
    actionLabel?: string;
    actionHref?: string;
  };
  maxItems?: 2 | 3;
  heading?: string;
}) {
  const nonZero = stats.filter((s) => s.value > 0).slice(0, maxItems);

  if (nonZero.length === 0) {
    return (
      <div
        data-testid="space-stats-empty-hint"
        className="flex flex-col gap-2 rounded-[10px] border border-[#DFE5EE] bg-white px-4 py-3 text-sm text-[#68758A] sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-2.5 sm:items-center">
          <Info size={16} className="mt-0.5 shrink-0 text-[var(--brand-gold-text)] sm:mt-0" aria-hidden="true" />
          <span>{emptyHint.text}</span>
        </div>
        {emptyHint.actionHref && emptyHint.actionLabel ? (
          <Link
            href={emptyHint.actionHref}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 text-xs font-semibold text-[var(--brand-link)] hover:underline self-start sm:self-auto"
          >
            <span>{emptyHint.actionLabel}</span>
            <DirectionalIcon icon={ArrowRight} size={13} />
          </Link>
        ) : null}
      </div>
    );
  }

  const gridCols =
    nonZero.length === 1
      ? "grid-cols-1"
      : nonZero.length === 2
        ? "grid-cols-2"
        : "grid-cols-3";

  return (
    <section aria-label={heading} data-testid="space-stat-row">
      {heading ? (
        <h2 className="mb-2.5 text-sm font-bold text-[#0B172A]">{heading}</h2>
      ) : null}
      <div className={`grid gap-2 sm:gap-3 ${gridCols}`}>
        {nonZero.map((stat) => {
          const StatIcon = stat.icon;
          const body = (
            <div className="flex h-full items-center gap-2 sm:gap-3.5 rounded-[12px] border border-[#DFE5EE] bg-white p-2.5 sm:p-4 transition-[border-color,transform] duration-150 ease-out hover:border-[#C9D2DF]">
              <span
                className="hidden sm:grid h-10 w-10 flex-none place-items-center rounded-[10px] border border-[var(--brand-gold)]/35 bg-[var(--brand-gold-soft)] text-[var(--brand-primary)]"
                aria-hidden="true"
              >
                <StatIcon size={18} strokeWidth={1.9} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] sm:text-xs font-semibold text-[#68758A] leading-tight line-clamp-2 sm:truncate">
                  {stat.label}
                </p>
                <p
                  className="mt-1 sm:mt-0.5 text-lg sm:text-xl font-bold tracking-tight text-[#0B172A] tabular-nums"
                  dir="ltr"
                >
                  {stat.displayValue ?? stat.value}
                </p>
                {stat.sub ? (
                  <p className="mt-0.5 truncate text-[11px] sm:text-xs text-[#68758A]">{stat.sub}</p>
                ) : null}
              </div>
              {stat.href ? (
                <DirectionalIcon icon={ArrowRight} size={14} className="hidden sm:block shrink-0 text-[#68758A]" />
              ) : null}
            </div>
          );

          if (stat.href) {
            return (
              <Link
                key={stat.key}
                href={stat.href}
                className="block min-h-[44px] h-full rounded-[12px] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary)]"
              >
                {body}
              </Link>
            );
          }

          return <div key={stat.key} className="h-full">{body}</div>;
        })}
      </div>
    </section>
  );
}
