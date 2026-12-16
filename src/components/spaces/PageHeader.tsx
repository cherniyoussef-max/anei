import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";

export type PageHeaderAction = {
  label: string;
  href?: string;
  onClick?: () => void;
  icon?: React.ReactNode;
  external?: boolean;
};

export interface PageHeaderProps {
  title: string;
  description?: string;
  eyebrow?: string;
  primaryAction?: React.ReactNode | PageHeaderAction;
  secondaryAction?: React.ReactNode | PageHeaderAction;
  className?: string;
}

function isActionConfig(value: React.ReactNode | PageHeaderAction): value is PageHeaderAction {
  return (
    typeof value === "object" &&
    value !== null &&
    "label" in value &&
    typeof (value as PageHeaderAction).label === "string"
  );
}

function HeaderAction({
  action,
  variant,
}: {
  action: React.ReactNode | PageHeaderAction;
  variant: "primary" | "secondary";
}) {
  if (!isActionConfig(action)) {
    return <>{action}</>;
  }

  const classes =
    variant === "primary"
      ? "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] bg-[#2559D6] px-4 py-2 text-sm font-semibold text-white transition-[background-color,transform] duration-150 ease-out hover:bg-[#1745B8] active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
      : "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] border border-[#C9D2DF] bg-white px-4 py-2 text-sm font-semibold text-[#0B172A] transition-[background-color,border-color,transform] duration-150 ease-out hover:bg-[#F1F4F8] active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]";

  const content = (
    <>
      {action.icon}
      <span>{action.label}</span>
      {variant === "primary" && !action.icon ? (
        <DirectionalIcon icon={ArrowRight} size={15} />
      ) : null}
    </>
  );

  if (action.href) {
    return (
      <Link
        href={action.href}
        target={action.external ? "_blank" : undefined}
        rel={action.external ? "noopener noreferrer" : undefined}
        className={classes}
      >
        {content}
      </Link>
    );
  }

  return (
    <button type="button" onClick={action.onClick} className={classes}>
      {content}
    </button>
  );
}

export function PageHeader({
  title,
  description,
  eyebrow,
  primaryAction,
  secondaryAction,
  className = "",
}: PageHeaderProps) {
  return (
    <header
      className={`flex flex-col gap-3 border-b border-[#DFE5EE] pb-4 sm:flex-row sm:items-end sm:justify-between ${className}`}
    >
      <div className="min-w-0 space-y-1">
        {eyebrow ? (
          <p className="text-xs font-semibold text-[#2559D6]">{eyebrow}</p>
        ) : null}
        <h1 className="text-[1.375rem] font-bold tracking-tight text-[#0B172A] leading-tight text-balance sm:text-[1.625rem]">
          {title}
        </h1>
        {description ? (
          <p className="max-w-2xl text-sm text-[#68758A] leading-relaxed">
            {description}
          </p>
        ) : null}
      </div>

      {(primaryAction || secondaryAction) && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {secondaryAction ? (
            <HeaderAction action={secondaryAction} variant="secondary" />
          ) : null}
          {primaryAction ? (
            <HeaderAction action={primaryAction} variant="primary" />
          ) : null}
        </div>
      )}
    </header>
  );
}
