import Link from "next/link";
import { ArrowLeftRight, Check } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import type { Locale } from "@/types";
import type { PersonaSpaceOption } from "@/modules/personas/domain/permissions";

export function PersonaSpaceSwitcher({
  locale,
  spaces,
  variant = "sidebar",
}: {
  locale: Locale;
  spaces: PersonaSpaceOption[];
  variant?: "sidebar" | "drawer";
}) {
  if (spaces.length < 2) return null;
  const ar = locale === "ar";
  const en = locale === "en";

  return (
    <nav
      className={
        variant === "drawer"
          ? "mt-3 border-t border-[#E2E8F0] pt-3"
          : "mb-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2"
      }
      aria-label={ar ? "تبديل المساحة" : en ? "Switch space" : "Changer d’espace"}
    >
      <div className="mb-1.5 flex items-center gap-1.5 px-2 text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
        <ArrowLeftRight size={12} strokeWidth={2} aria-hidden="true" />
        <span>{ar ? "مساحاتي" : en ? "My spaces" : "Mes espaces"}</span>
      </div>
      <div className="flex flex-col gap-1">
        {spaces.map((space) => {
          const label = ar ? space.ar : en ? space.en : space.fr;
          if (space.isCurrent) {
            return (
              <span
                key={space.persona}
                aria-current="true"
                className="flex min-h-[36px] items-center justify-between gap-2 rounded-lg bg-[#EFF6FF] px-2.5 py-1.5 text-xs font-semibold text-[#0056D2]"
              >
                <span className="truncate">{label}</span>
                <Check size={14} strokeWidth={2.2} aria-hidden="true" className="shrink-0" />
              </span>
            );
          }
          return (
            <Link
              key={space.persona}
              href={space.href}
              className="flex min-h-[36px] items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:bg-white hover:text-[#0056D2]"
            >
              <span className="truncate">{label}</span>
              <Icon name="arrow" directional size={14} className="text-[#64748B] shrink-0" />
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
