import Link from "next/link";
import {
  type LucideIcon,
  Search,
  AlertCircle,
  BookOpen,
  UserX,
  Calendar,
  Inbox,
  MessageSquare,
  Award,
  Users,
  Building2,
  Sparkles,
  ArrowRight,
  GraduationCap,
} from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";
import type { Locale } from "@/types";

export type EmptyStateIconKey =
  | "search"
  | "calendar"
  | "course"
  | "book"
  | "user"
  | "alert"
  | "inbox"
  | "message"
  | "award"
  | "users"
  | "building"
  | "sparkles"
  | "graduation";

export type EmptyStateAction = {
  label: string;
  href?: string;
  onClick?: () => void;
  external?: boolean;
};

export type EmptyStateProps = {
  locale?: Locale;
  title: string;
  description: string;
  icon?: EmptyStateIconKey | LucideIcon;
  action?: EmptyStateAction;
  secondaryAction?: EmptyStateAction;
  compact?: boolean;
  className?: string;
};

const ICON_MAP: Record<EmptyStateIconKey, LucideIcon> = {
  search: Search,
  calendar: Calendar,
  course: BookOpen,
  book: BookOpen,
  user: UserX,
  alert: AlertCircle,
  inbox: Inbox,
  message: MessageSquare,
  award: Award,
  users: Users,
  building: Building2,
  sparkles: Sparkles,
  graduation: GraduationCap,
};

function ActionControl({
  action,
  variant,
}: {
  action: EmptyStateAction;
  variant: "primary" | "secondary";
}) {
  const base =
    variant === "primary"
      ? "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] bg-[#2559D6] px-4 py-2.5 text-sm font-semibold text-white transition-[background-color,transform] duration-150 ease-out hover:bg-[#1745B8] active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
      : "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] border border-[#C9D2DF] bg-white px-4 py-2.5 text-sm font-semibold text-[#0B172A] transition-[background-color,border-color,transform] duration-150 ease-out hover:bg-[#F1F4F8] active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]";

  const content = (
    <>
      <span>{action.label}</span>
      {variant === "primary" ? <DirectionalIcon icon={ArrowRight} size={15} /> : null}
    </>
  );

  if (action.href) {
    return (
      <Link
        href={action.href}
        prefetch={true}
        target={action.external ? "_blank" : undefined}
        rel={action.external ? "noopener noreferrer" : undefined}
        className={base}
      >
        {content}
      </Link>
    );
  }

  return (
    <button type="button" onClick={action.onClick} className={base}>
      {content}
    </button>
  );
}

export function EmptyState({
  title,
  description,
  icon = "search",
  action,
  secondaryAction,
  compact = false,
  className = "",
}: EmptyStateProps) {
  const IconComponent: LucideIcon =
    typeof icon === "string" ? ICON_MAP[icon] ?? Search : icon;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="space-empty-state"
      className={`w-full rounded-[12px] border border-[#DFE5EE] bg-[#F8FAFC] text-center ${
        compact ? "px-5 py-7" : "px-6 py-10 sm:py-12"
      } ${className}`}
    >
      <div className="mx-auto mb-3.5 grid h-12 w-12 place-items-center rounded-[12px] border border-[#D8E5FD] bg-[#EEF4FF] text-[#2559D6]">
        <IconComponent size={22} strokeWidth={1.8} aria-hidden="true" />
      </div>

      <h3 className="text-base font-bold text-[#0B172A] leading-snug text-balance">
        {title}
      </h3>

      <p className="mx-auto mt-1.5 max-w-md text-sm text-[#68758A] leading-relaxed">
        {description}
      </p>

      {(action || secondaryAction) && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {action ? <ActionControl action={action} variant="primary" /> : null}
          {secondaryAction ? (
            <ActionControl action={secondaryAction} variant="secondary" />
          ) : null}
        </div>
      )}
    </div>
  );
}
