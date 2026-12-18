import Link from "next/link";
import type { Locale } from "@/types";

export type PageHeaderLinkAction = {
  href: string;
  label: string;
  icon?: React.ReactNode;
  target?: string;
  external?: boolean;
};

export type PageHeaderButtonAction = {
  label: string;
  onClick: () => void;
  icon?: React.ReactNode;
};

function isLinkAction(
  action: PageHeaderLinkAction | PageHeaderButtonAction | React.ReactNode,
): action is PageHeaderLinkAction {
  return (
    typeof action === "object" &&
    action !== null &&
    "href" in action &&
    "label" in action &&
    typeof (action as PageHeaderLinkAction).href === "string"
  );
}

function isButtonAction(
  action: PageHeaderLinkAction | PageHeaderButtonAction | React.ReactNode,
): action is PageHeaderButtonAction {
  return (
    typeof action === "object" &&
    action !== null &&
    "onClick" in action &&
    "label" in action &&
    typeof (action as PageHeaderButtonAction).onClick === "function"
  );
}

export function PageHeader({
  locale,
  eyebrow,
  title,
  description,
  badge,
  primaryAction,
  secondaryAction,
  className = "",
}: {
  locale?: Locale;
  eyebrow?: string;
  title: string;
  description?: React.ReactNode;
  badge?: React.ReactNode;
  primaryAction?: PageHeaderLinkAction | PageHeaderButtonAction | React.ReactNode;
  secondaryAction?: PageHeaderLinkAction | PageHeaderButtonAction | React.ReactNode;
  className?: string;
}) {
  const isRtl = locale === "ar";
  const secondaryCls =
    "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#C9D2DF] bg-white px-4 py-2 text-sm font-semibold text-[#0B172A] transition-[border-color,color,background-color,transform] duration-150 ease-out hover:border-[var(--brand-primary,#082D55)] hover:bg-[#F8FAFC] hover:text-[var(--brand-primary,#082D55)] active:scale-[0.98] motion-reduce:transition-none";
  const primaryCls =
    "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[var(--brand-primary,#082D55)] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-[background-color,transform] duration-150 ease-out hover:bg-[var(--brand-primary-hover,#061F3D)] active:scale-[0.98] motion-reduce:transition-none";

  return (
    <header
      className={`flex flex-col gap-4 border-b border-[#E2E8F0] pb-5 sm:flex-row sm:items-end sm:justify-between ${className}`}
    >
      <div className="min-w-0 flex-1">
        {(eyebrow || badge) && (
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            {eyebrow ? (
              <span
                className={`text-xs font-bold text-[var(--brand-gold-text,#855718)] ${
                  isRtl ? "" : "uppercase tracking-wider"
                }`}
              >
                {eyebrow}
              </span>
            ) : null}
            {badge}
          </div>
        )}
        <h1 className="text-2xl font-bold tracking-tight text-[#0B172A] sm:text-3xl leading-tight">
          {title}
        </h1>
        {description ? (
          <p className="mt-1.5 max-w-2xl text-sm text-[#475569] leading-relaxed">
            {description}
          </p>
        ) : null}
      </div>

      {(primaryAction || secondaryAction) && (
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {secondaryAction
            ? isLinkAction(secondaryAction)
              ? (
                  <Link
                    href={secondaryAction.href}
                    target={secondaryAction.target ?? (secondaryAction.external ? "_blank" : undefined)}
                    rel={(secondaryAction.target ?? (secondaryAction.external ? "_blank" : undefined)) === "_blank" ? "noopener noreferrer" : undefined}
                    className={secondaryCls}
                  >
                    {secondaryAction.icon}
                    <span>{secondaryAction.label}</span>
                  </Link>
                )
              : isButtonAction(secondaryAction)
                ? (
                    <button
                      type="button"
                      onClick={secondaryAction.onClick}
                      className={secondaryCls}
                    >
                      {secondaryAction.icon}
                      <span>{secondaryAction.label}</span>
                    </button>
                  )
                : secondaryAction
            : null}

          {primaryAction
            ? isLinkAction(primaryAction)
              ? (
                  <Link
                    href={primaryAction.href}
                    target={primaryAction.target ?? (primaryAction.external ? "_blank" : undefined)}
                    rel={(primaryAction.target ?? (primaryAction.external ? "_blank" : undefined)) === "_blank" ? "noopener noreferrer" : undefined}
                    className={primaryCls}
                  >
                    {primaryAction.icon}
                    <span>{primaryAction.label}</span>
                  </Link>
                )
              : isButtonAction(primaryAction)
                ? (
                    <button
                      type="button"
                      onClick={primaryAction.onClick}
                      className={primaryCls}
                    >
                      {primaryAction.icon}
                      <span>{primaryAction.label}</span>
                    </button>
                  )
                : primaryAction
            : null}
        </div>
      )}
    </header>
  );
}
