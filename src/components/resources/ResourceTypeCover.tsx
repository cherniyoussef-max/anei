import { BookOpen, ClipboardCheck, FileText, FolderOpen, Wrench } from "lucide-react";

type Variant = "cover" | "thumb" | "inline";

const TYPE_META = {
  guide: {
    Icon: BookOpen,
    code: "GUIDE",
    motif: "spine",
  },
  sheet: {
    Icon: ClipboardCheck,
    code: "GRILLE",
    motif: "grid",
  },
  tool: {
    Icon: Wrench,
    code: "OUTIL",
    motif: "bracket",
  },
  manual: {
    Icon: FileText,
    code: "MANUEL",
    motif: "folio",
  },
} as const;

export function ResourceTypeCover({
  type,
  label,
  variant = "cover",
  className = "",
}: {
  type: string;
  label?: string;
  variant?: Variant;
  className?: string;
}) {
  const key = type?.toLowerCase().trim() as keyof typeof TYPE_META;
  const meta = TYPE_META[key] ?? {
    Icon: FolderOpen,
    code: "PDF",
    motif: "folio",
  };
  const TypeIcon = meta.Icon;

  if (variant === "inline") {
    return (
      <div
        className={`relative flex items-center gap-3 overflow-hidden rounded-[10px] border border-[var(--border-warm)] bg-[var(--surface-page-warm)] px-3.5 py-2.5 ${className}`}
        aria-hidden="true"
      >
        <span
          className="grid h-9 w-9 shrink-0 place-items-center rounded-[8px] border border-[var(--border-warm)] bg-white text-[var(--brand-navy)]"
        >
          <TypeIcon size={18} strokeWidth={1.85} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="inline-block h-1.5 w-4 rounded-full bg-[var(--brand-gold)]" />
            <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--brand-navy)]">
              {label || meta.code}
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-1.5 opacity-60">
            <span className="h-[2px] w-12 rounded-full bg-[var(--brand-navy)]" />
            <span className="h-[2px] w-6 rounded-full bg-[var(--brand-gold)]" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-resource-type={key || "default"}
      className={`anei-resource-fallback relative flex h-full w-full flex-col justify-between overflow-hidden border border-[var(--border-warm)] bg-[var(--surface-page-warm)] text-[var(--brand-navy)] ${
        variant === "thumb" ? "rounded-[10px] p-3" : "p-3 sm:p-3.5"
      } ${className}`}
      aria-hidden="true"
    >
      {/* Top structural band */}
      <div className="relative z-10 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[var(--brand-gold)]" />
          <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--brand-navy)]">
            {label || meta.code}
          </span>
        </span>
        <span className="text-[10px] font-semibold tracking-wider text-[var(--text-muted-warm)]">
          ANEI
        </span>
      </div>

      {/* Central motif */}
      <div className="relative z-10 my-auto flex flex-col items-start gap-2 pt-2">
        <span className="grid h-10 w-10 place-items-center rounded-[10px] border border-[var(--border-warm)] bg-white text-[var(--brand-navy)] shadow-2xs">
          <TypeIcon size={20} strokeWidth={1.85} />
        </span>

        {meta.motif === "grid" ? (
          <div className="grid w-full grid-cols-3 gap-1 pt-0.5 opacity-75">
            <span className="h-1 rounded-full bg-[var(--brand-navy)]/30" />
            <span className="h-1 rounded-full bg-[var(--brand-gold)]/70" />
            <span className="h-1 rounded-full bg-[var(--brand-navy)]/20" />
            <span className="h-1 rounded-full bg-[var(--brand-navy)]/20" />
            <span className="h-1 rounded-full bg-[var(--brand-navy)]/30" />
            <span className="h-1 rounded-full bg-[var(--brand-navy)]/20" />
          </div>
        ) : (
          <div className="flex w-full flex-col gap-1 pt-0.5 opacity-75">
            <span className="h-1 w-4/5 rounded-full bg-[var(--brand-navy)]/25" />
            <span className="h-1 w-3/5 rounded-full bg-[var(--brand-gold)]/70" />
          </div>
        )}
      </div>

      {/* Spine / Corner structural rule */}
      {meta.motif === "spine" ? (
        <div
          className="pointer-events-none absolute inset-y-0 start-0 w-1.5 bg-[var(--brand-navy)]"
          aria-hidden="true"
        />
      ) : (
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-[var(--brand-navy)]"
          aria-hidden="true"
        />
      )}
    </div>
  );
}
