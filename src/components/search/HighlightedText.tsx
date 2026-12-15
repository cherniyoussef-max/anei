import type { ReactNode } from "react";
import type { HighlightRange } from "@/lib/search/types";

export function HighlightedText({
  text,
  ranges,
  markClassName = "bg-[#FEF3C7] text-[#0B172A] font-semibold rounded-[3px] px-0.5",
}: {
  text: string;
  ranges?: HighlightRange[];
  markClassName?: string;
}) {
  if (!text) return null;
  if (!ranges || ranges.length === 0) return <>{text}</>;

  const safeRanges = [...ranges]
    .filter((r) => Number.isInteger(r.start) && Number.isInteger(r.end) && r.start >= 0 && r.end > r.start && r.end <= text.length)
    .sort((a, b) => a.start - b.start);

  if (safeRanges.length === 0) return <>{text}</>;

  const parts: ReactNode[] = [];
  let cursor = 0;

  for (let i = 0; i < safeRanges.length; i += 1) {
    const { start, end } = safeRanges[i];
    if (start < cursor) continue;
    if (start > cursor) {
      parts.push(text.slice(cursor, start));
    }
    parts.push(
      <mark key={`${start}-${end}-${i}`} className={markClassName}>
        {text.slice(start, end)}
      </mark>,
    );
    cursor = end;
  }

  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }

  return <>{parts}</>;
}
