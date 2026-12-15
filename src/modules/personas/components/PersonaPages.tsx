import Link from "next/link";
import { ArrowRight, type LucideIcon } from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";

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
    <div className="flex items-center gap-4 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs transition-shadow hover:shadow-sm">
      <span
        className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-[#F0F6FF] text-[#0056D2] border border-[#BFDBFE]"
        aria-hidden="true"
      >
        <MetricIcon size={20} strokeWidth={2} />
      </span>
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">{label}</p>
        <p className="mt-0.5 text-2xl font-bold tracking-tight text-[#0F172A] tabular-nums" dir="ltr">
          {value}
        </p>
        {sub ? <p className="mt-0.5 truncate text-xs text-[#64748B]">{sub}</p> : null}
      </div>
    </div>
  );
}

export function PersonaPrimaryActionCard({
  icon: CardIcon,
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
    <section
      aria-label={eyebrow}
      className="flex flex-col justify-between gap-4 rounded-2xl border border-[#BFDBFE] bg-gradient-to-br from-white via-[#F8FAFC] to-[#F0F6FF] p-5 shadow-xs sm:flex-row sm:items-center sm:p-6"
    >
      <div className="flex min-w-0 items-start gap-4">
        <span
          className="grid h-12 w-12 flex-none place-items-center rounded-xl bg-[#0056D2] text-white shadow-xs"
          aria-hidden="true"
        >
          <CardIcon size={22} strokeWidth={1.9} />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#0056D2]">{eyebrow}</p>
          <h2 className="mt-1 text-lg font-bold tracking-tight text-[#0F172A]">{title}</h2>
          <p className="mt-1 max-w-2xl text-sm text-[#475569] leading-relaxed">{description}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
        {primaryNode}
        {primaryAction ? (
          <Link
            href={primaryAction.href}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#0056D2] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-[background-color,transform] duration-150 ease-out hover:bg-[#00419E] active:scale-[0.98]"
          >
            <span>{primaryAction.label}</span>
            <DirectionalIcon icon={ArrowRight} size={15} />
          </Link>
        ) : null}
        {secondaryAction ? (
          <Link
            href={secondaryAction.href}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A] transition-colors hover:border-[#0056D2] hover:text-[#0056D2]"
          >
            <span>{secondaryAction.label}</span>
          </Link>
        ) : null}
      </div>
    </section>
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
    <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 sm:p-6 shadow-xs">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#F1F5F9] pb-3">
        <h2 className="text-base font-bold text-[#0F172A]">{title}</h2>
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
    <li className="flex items-start gap-3 border-t border-[#F1F5F9] py-3.5 first:border-t-0 first:pt-0">
      <span
        className="grid h-10 w-10 flex-none place-items-center rounded-lg bg-[#F0F6FF] text-[#0056D2]"
        aria-hidden="true"
      >
        <RowIcon size={18} strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1">
        <strong className="block truncate text-sm font-semibold text-[#0F172A]">{title}</strong>
        {meta ? <div className="mt-0.5 text-xs text-[#64748B]">{meta}</div> : null}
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
    <div className="space-y-6" aria-busy="true" aria-label="Chargement de l'espace">
      <div className="space-y-2">
        <div className="h-3.5 w-32 rounded bg-[#E2E8F0] animate-pulse" />
        <div className="h-8 w-64 max-w-full rounded-lg bg-[#E2E8F0] animate-pulse" />
        <div className="h-4 w-96 max-w-full rounded bg-[#E2E8F0] animate-pulse" />
      </div>

      <div className="h-28 w-full rounded-2xl border border-[#E2E8F0] bg-white p-6">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 flex-1">
            <div className="h-12 w-12 rounded-xl bg-[#E2E8F0] animate-pulse" />
            <div className="space-y-2 flex-1 max-w-md">
              <div className="h-3 w-28 rounded bg-[#E2E8F0] animate-pulse" />
              <div className="h-5 w-60 max-w-full rounded bg-[#E2E8F0] animate-pulse" />
            </div>
          </div>
          <div className="hidden sm:block h-11 w-44 rounded-lg bg-[#E2E8F0] animate-pulse" />
        </div>
      </div>

      <div className={`grid grid-cols-1 gap-4 ${gridCols}`}>
        {Array.from({ length: metricsCount }).map((_, idx) => (
          <div key={idx} className="h-24 rounded-xl border border-[#E2E8F0] bg-white p-5">
            <div className="flex items-center gap-4">
              <div className="h-11 w-11 rounded-xl bg-[#E2E8F0] animate-pulse" />
              <div className="space-y-2 flex-1">
                <div className="h-3 w-24 rounded bg-[#E2E8F0] animate-pulse" />
                <div className="h-6 w-12 rounded bg-[#E2E8F0] animate-pulse" />
              </div>
            </div>
          </div>
        ))}
      </div>

      {splitColumns ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7 h-64 rounded-xl border border-[#E2E8F0] bg-white p-6 animate-pulse" />
          <div className="lg:col-span-5 h-64 rounded-xl border border-[#E2E8F0] bg-white p-6 animate-pulse" />
        </div>
      ) : (
        <div className="h-64 rounded-xl border border-[#E2E8F0] bg-white p-6 animate-pulse" />
      )}
    </div>
  );
}

