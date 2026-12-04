"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import type { Locale } from "@/types";
import type { LearnerLiveSessionSummary } from "@/server/queries/live";

export function GlobalWebinarBanner({
  locale,
  initialSessions = [],
  placement = "learner",
}: {
  locale: Locale;
  initialSessions?: LearnerLiveSessionSummary[];
  placement?: "public" | "learner";
}) {
  const ar = locale === "ar";
  const [sessions, setSessions] = useState<LearnerLiveSessionSummary[]>(initialSessions);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    let mounted = true;

    async function fetchPushed() {
      try {
        const res = await fetch("/api/learning/live/pushed");
        if (res.ok) {
          const data = await res.json();
          if (mounted && Array.isArray(data.sessions)) {
            setSessions(data.sessions);
          }
        }
      } catch {
        // Non-blocking background fetch
      }
    }

    if (placement === "learner") void fetchPushed();
    const interval = setInterval(fetchPushed, 45000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [placement]);

  const activePushed = sessions.filter((s) => !dismissedIds.has(s.id));
  if (activePushed.length === 0) return null;

  const current = activePushed[0];
  const title = ar ? current.titleAr : current.titleFr;
  const compactArabic = ar && placement === "public";

  return (
    <aside
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1 bg-linear-to-r from-[#DC2626] to-[#B91C1C] px-4 py-1 text-white sm:px-6
        ${placement === "learner" ? "sticky top-0 z-40" : ""}
        ${compactArabic ? "max-sm:flex-nowrap max-sm:gap-x-1 max-sm:px-3 max-sm:py-0" : ""}`}
      aria-live="polite"
      aria-label={ar ? "تنبيه بث مباشر في الوقت الفعلي" : "Alerte de webinaire en direct"}
    >
      <div className={`flex min-w-0 items-center gap-3 text-xs font-medium sm:text-sm ${compactArabic ? "max-sm:gap-1.5" : ""}`}>
        <span className="flex h-3 w-3 relative flex-none" aria-hidden="true">
          <span className="relative inline-flex rounded-full h-3 w-3 bg-amber-300"></span>
        </span>
        <div className={`flex min-w-0 flex-wrap items-center gap-1.5 ${compactArabic ? "max-sm:flex-nowrap" : ""}`}>
          <span className={`shrink-0 rounded bg-black/25 px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-amber-200 ${compactArabic ? "max-sm:px-1.5" : ""}`}>
            {ar ? "بث مباشر الآن" : "WEBINAIRE EN DIRECT"}
          </span>
          <strong className={`min-w-0 max-w-full wrap-anywhere font-semibold text-white sm:max-w-md ${compactArabic ? "max-sm:truncate" : ""}`} title={compactArabic ? title : undefined}>
            {title}
          </strong>
          <span className="hidden md:inline text-white/80">
            — {ar ? "بتأطير من فريق ANEI الأكاديمي." : "Animé par l'équipe ANEI."}
          </span>
        </div>
      </div>

      <div className={`flex max-w-full items-center gap-1 ${compactArabic ? "max-sm:shrink-0 max-sm:gap-0" : ""}`}>
        <Link
          href={`/${locale}/learning/live/${current.id}`}
          prefetch={false}
          className={`inline-flex min-h-8 items-center gap-2 rounded-full bg-white px-3.5 text-xs font-bold text-[#B91C1C] transition-colors hover:bg-amber-50
            ${compactArabic ? "max-sm:gap-1 max-sm:px-2" : "max-sm:min-h-10"}`}
        >
          <span>{ar ? "الانضمام إلى القاعة الآن" : "Rejoindre la salle maintenant"}</span>
          <span aria-hidden="true" className={ar ? "rotate-180 inline-block" : "inline-block"}>
            &rarr;
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setDismissedIds((prev) => new Set([...prev, current.id]))}
          className="grid h-11 w-11 shrink-0 place-items-center rounded text-white/90 transition-colors hover:bg-black/15 hover:text-white"
          aria-label={ar ? "إخفاء التنبيه" : "Masquer l'alerte"}
          title={ar ? "إخفاء التنبيه" : "Masquer"}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </aside>
  );
}
