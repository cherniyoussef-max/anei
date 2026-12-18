import Link from "next/link";
import { ArrowLeftRight, Check } from "lucide-react";
import { DirectionalIcon, Icon } from "@/components/ui/Icon";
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
      <div
        className={`mb-1.5 flex items-center gap-1.5 px-2 text-[11px] font-bold text-[#475569] ${
          ar ? "" : "uppercase tracking-wider"
        }`}
      >
        <DirectionalIcon icon={ArrowLeftRight} size={13} strokeWidth={2} className="shrink-0 text-[var(--brand-gold-text,#855718)]" />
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
                className="flex min-h-[38px] items-center justify-between gap-2 rounded-lg border border-[var(--brand-gold,#C9913F)]/45 border-s-4 border-s-[var(--brand-gold,#C9913F)] bg-[var(--brand-gold-soft,#FAF4EA)] px-2.5 py-1.5 text-xs font-bold text-[var(--brand-primary,#082D55)] shadow-2xs"
              >
                <span className="truncate">{label}</span>
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[var(--brand-primary,#082D55)] text-white" aria-hidden="true">
                  <Check size={12} strokeWidth={2.6} />
                </span>
              </span>
            );
          }
          return (
            <Link
              key={space.persona}
              href={space.href}
              className="flex min-h-[38px] items-center justify-between gap-2 rounded-lg border border-transparent px-2.5 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:border-[#CBD5E1] hover:bg-white hover:text-[var(--brand-primary,#082D55)]"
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
