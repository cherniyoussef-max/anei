import { type LucideIcon } from "lucide-react";
import { NextStepCard } from "@/components/spaces/NextStepCard";

export function PersonaMetricCard({
  icon: MetricIcon,
  tone: _tone,
  label,
  value,
  sub,
}: {
  icon: LucideIcon;
  tone?: "navy" | "gold" | "cream" | "blue" | "emerald";
  label: string;
  value: React.ReactNode;
  sub?: string;
}) {
  return (
    <div className="flex items-center gap-3.5 rounded-[12px] border border-[#DFE5EE] bg-white p-4 transition-colors duration-150 hover:border-[#C9D2DF]">
      <span
        className="grid h-10 w-10 flex-none place-items-center rounded-[10px] border border-[var(--brand-gold,#C9913F)]/35 bg-[var(--brand-gold-soft,#FAF4EA)] text-[var(--brand-primary,#082D55)]"
        aria-hidden="true"
      >
        <MetricIcon size={18} strokeWidth={1.9} />
      </span>
      <div className="min-w-0">
        <p className="truncate text-xs font-semibold text-[#68758A]">{label}</p>
        <p
          className="mt-0.5 text-xl font-bold tracking-tight text-[#0B172A] tabular-nums"
          dir="ltr"
        >
          {value}
        </p>
        {sub ? <p className="mt-0.5 truncate text-xs text-[#68758A]">{sub}</p> : null}
      </div>
    </div>
  );
}

export function PersonaPrimaryActionCard({
  icon,
  eyebrow,
  title,
  description,
  primaryAction,
  primaryNode,
  secondaryAction,
}: {
  icon: LucideIcon;
  eyebrow: string;
  title: string;
  description: string;
  primaryAction?: { href: string; label: string };
  primaryNode?: React.ReactNode;
  secondaryAction?: { href: string; label: string };
}) {
  return (
    <NextStepCard
      icon={icon}
      eyebrow={eyebrow}
      title={title}
      description={description}
      primaryAction={primaryAction}
      primaryNode={primaryNode}
      secondaryAction={secondaryAction}
    />
  );
}

export function PersonaPanel({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-[12px] border border-[#DFE5EE] bg-white p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#F1F4F8] pb-3">
        <h2 className="text-base font-bold text-[#0B172A]">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function PersonaRow({
  icon: RowIcon,
  title,
  meta,
  trailing,
}: {
  icon: LucideIcon;
  title: React.ReactNode;
  meta?: React.ReactNode;
  trailing?: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 border-t border-[#F1F4F8] py-3 first:border-t-0 first:pt-0 last:pb-0">
      <span
        className="grid h-10 w-10 flex-none place-items-center rounded-[10px] border border-[var(--brand-gold,#C9913F)]/35 bg-[var(--brand-gold-soft,#FAF4EA)] text-[var(--brand-primary,#082D55)]"
        aria-hidden="true"
      >
        <RowIcon size={18} strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1">
        <strong className="block truncate text-sm font-semibold text-[#0B172A]">{title}</strong>
        {meta ? <div className="mt-0.5 text-xs text-[#68758A]">{meta}</div> : null}
      </div>
      {trailing}
    </li>
  );
}

export function PersonaDashboardSkeleton({
  metricsCount = 3,
  splitColumns = true,
}: {
  metricsCount?: 2 | 3 | 4;
  splitColumns?: boolean;
}) {
  const gridCols =
    metricsCount === 4
      ? "sm:grid-cols-2 lg:grid-cols-4"
      : metricsCount === 2
        ? "sm:grid-cols-2"
        : "sm:grid-cols-3";

  return (
    <div className="space-y-5" aria-busy="true" aria-label="Chargement de l'espace">
      <div className="space-y-2 border-b border-[#DFE5EE] pb-4">
        <div className="h-3.5 w-32 rounded bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
        <div className="h-7 w-64 max-w-full rounded-[8px] bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
        <div className="h-4 w-96 max-w-full rounded bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
      </div>

      <div className="rounded-[12px] border border-[#DFE5EE] bg-white p-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 flex-1">
            <div className="h-11 w-11 rounded-[10px] bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
            <div className="space-y-2 flex-1 max-w-md">
              <div className="h-3 w-28 rounded bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
              <div className="h-5 w-60 max-w-full rounded bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
            </div>
          </div>
          <div className="hidden sm:block h-11 w-44 rounded-[8px] bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
        </div>
      </div>

      <div className={`grid grid-cols-1 gap-3 ${gridCols}`}>
        {Array.from({ length: metricsCount }).map((_, idx) => (
          <div key={idx} className="h-20 rounded-[12px] border border-[#DFE5EE] bg-white p-4">
            <div className="flex items-center gap-3.5">
              <div className="h-10 w-10 rounded-[10px] bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
              <div className="space-y-2 flex-1">
                <div className="h-3 w-24 rounded bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
                <div className="h-5 w-12 rounded bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
              </div>
            </div>
          </div>
        ))}
      </div>

      {splitColumns ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7 h-56 rounded-[12px] border border-[#DFE5EE] bg-white p-5 animate-pulse motion-reduce:animate-none" />
          <div className="lg:col-span-5 h-56 rounded-[12px] border border-[#DFE5EE] bg-white p-5 animate-pulse motion-reduce:animate-none" />
        </div>
      ) : (
        <div className="h-56 rounded-[12px] border border-[#DFE5EE] bg-white p-5 animate-pulse motion-reduce:animate-none" />
      )}
    </div>
  );
}
