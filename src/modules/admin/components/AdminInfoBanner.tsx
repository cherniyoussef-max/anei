import type { ReactNode } from "react";
import { AlertTriangle, Info } from "lucide-react";

type AdminBannerVariant = "info" | "warning" | "error";

const variantStyles: Record<AdminBannerVariant, string> = {
  info: "border-[#CBD5E1] bg-[#EEF3F8]/90 text-[#082D55]",
  warning: "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]",
  error: "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]",
};

export function AdminInfoBanner({
  children,
  variant = "info",
  className = "",
}: {
  children: ReactNode;
  variant?: AdminBannerVariant;
  className?: string;
}) {
  const Icon = variant === "info" ? Info : AlertTriangle;
  const iconColor =
    variant === "info" ? "text-[var(--admin-primary,#082D55)]" : variant === "warning" ? "text-[#B45309]" : "text-[#DC2626]";

  return (
    <div
      className={`rounded-lg border px-4 py-2.5 flex items-center gap-2.5 text-[13px] font-medium ${variantStyles[variant]} ${className}`}
      role={variant === "info" ? "status" : "alert"}
    >
      <Icon className={`h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
      <div className="flex-1 leading-snug">{children}</div>
    </div>
  );
}
