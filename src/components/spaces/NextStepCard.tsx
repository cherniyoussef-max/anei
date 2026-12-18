import Link from "next/link";
import { ArrowRight, type LucideIcon } from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";

export type NextStepAction = {
  label: string;
  href?: string;
  onClick?: () => void;
};

export interface NextStepCardProps {
  icon: LucideIcon;
  eyebrow: string;
  title: string;
  description: string;
  primaryAction?: NextStepAction;
  primaryNode?: React.ReactNode;
  secondaryAction?: NextStepAction;
  meta?: React.ReactNode;
  testId?: string;
}

export function NextStepCard({
  icon: CardIcon,
  eyebrow,
  title,
  description,
  primaryAction,
  primaryNode,
  secondaryAction,
  meta,
  testId = "next-step-card",
}: NextStepCardProps) {
  return (
    <section
      data-testid={testId}
      aria-label={eyebrow}
      className="rounded-[12px] border border-[#E2D9C8] bg-gradient-to-br from-white via-[#FCFBF8] to-[#FAF4EA] p-4 sm:p-5"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3.5">
          <span
            className="grid h-11 w-11 flex-none place-items-center rounded-[10px] bg-[var(--brand-primary,#082D55)] text-white"
            aria-hidden="true"
          >
            <CardIcon size={20} strokeWidth={1.9} />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-bold text-[var(--brand-gold-text,#855718)]">{eyebrow}</p>
            <h2 className="mt-0.5 text-base font-bold text-[#0B172A] leading-snug text-balance sm:text-lg">
              {title}
            </h2>
            <p className="mt-1 max-w-2xl text-sm text-[#48546E] leading-relaxed line-clamp-2 sm:line-clamp-none">
              {description}
            </p>
            {meta ? <div className="mt-2">{meta}</div> : null}
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center shrink-0">
          {primaryNode}
          {primaryAction ? (
            primaryAction.href ? (
              <Link
                href={primaryAction.href}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] bg-[var(--brand-primary,#082D55)] px-4 py-2.5 text-sm font-semibold text-white transition-[background-color,transform] duration-150 ease-out hover:bg-[var(--brand-primary-hover,#061F3D)] active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary,#082D55)] sm:w-auto"
              >
                <span>{primaryAction.label}</span>
                <DirectionalIcon icon={ArrowRight} size={15} />
              </Link>
            ) : (
              <button
                type="button"
                onClick={primaryAction.onClick}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] bg-[var(--brand-primary,#082D55)] px-4 py-2.5 text-sm font-semibold text-white transition-[background-color,transform] duration-150 ease-out hover:bg-[var(--brand-primary-hover,#061F3D)] active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary,#082D55)] sm:w-auto"
              >
                <span>{primaryAction.label}</span>
                <DirectionalIcon icon={ArrowRight} size={15} />
              </button>
            )
          ) : null}

          {secondaryAction ? (
            secondaryAction.href ? (
              <Link
                href={secondaryAction.href}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] border border-[#C9D2DF] bg-white px-4 py-2.5 text-sm font-semibold text-[#0B172A] transition-[background-color,border-color,transform] duration-150 ease-out hover:bg-[#F1F4F8] active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary,#082D55)] sm:w-auto"
              >
                <span>{secondaryAction.label}</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={secondaryAction.onClick}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] border border-[#C9D2DF] bg-white px-4 py-2.5 text-sm font-semibold text-[#0B172A] transition-[background-color,border-color,transform] duration-150 ease-out hover:bg-[#F1F4F8] active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary,#082D55)] sm:w-auto"
              >
                <span>{secondaryAction.label}</span>
              </button>
            )
          ) : null}
        </div>
      </div>
    </section>
  );
}
