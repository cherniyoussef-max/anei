import Link from "next/link";
import type { Locale } from "@/types";

export type PageHeaderLinkAction = {
  href: string;
  label: string;
  icon?: React.ReactNode;
  target?: string;
};

function isLinkAction(
  action: PageHeaderLinkAction | React.ReactNode,
): action is PageHeaderLinkAction {
  return (
    typeof action === "object" &&
    action !== null &&
    "href" in action &&
    "label" in action &&
    typeof (action as PageHeaderLinkAction).href === "string"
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
  primaryAction?: PageHeaderLinkAction | React.ReactNode;
  secondaryAction?: PageHeaderLinkAction | React.ReactNode;
  className?: string;
}) {
  const isRtl = locale === "ar";

  return (
    <header
      className={`flex flex-col gap-4 border-b border-[#E2E8F0] pb-5 sm:flex-row sm:items-end sm:justify-between ${className}`}
    >
      <div className="min-w-0 flex-1">
        {(eyebrow || badge) && (
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            {eyebrow ? (
              <span
                className={`text-xs font-bold text-[#0056D2] ${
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
                    target={secondaryAction.target}
                    rel={secondaryAction.target === "_blank" ? "noopener noreferrer" : undefined}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#C9D2DF] bg-white px-4 py-2 text-sm font-semibold text-[#0B172A] transition-[border-color,color,background-color,transform] duration-150 ease-out hover:border-[#2559D6] hover:bg-[#F8FAFC] hover:text-[#2559D6] active:scale-[0.98] motion-reduce:transition-none"
                  >
                    {secondaryAction.icon}
                    <span>{secondaryAction.label}</span>
                  </Link>
                )
              : secondaryAction
            : null}

          {primaryAction
            ? isLinkAction(primaryAction)
              ? (
                  <Link
                    href={primaryAction.href}
                    target={primaryAction.target}
                    rel={primaryAction.target === "_blank" ? "noopener noreferrer" : undefined}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#2559D6] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-[background-color,transform] duration-150 ease-out hover:bg-[#1745B8] active:scale-[0.98] motion-reduce:transition-none"
                  >
                    {primaryAction.icon}
                    <span>{primaryAction.label}</span>
                  </Link>
                )
              : primaryAction
            : null}
        </div>
      )}
    </header>
  );
}
