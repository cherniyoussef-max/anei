"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import confetti from "canvas-confetti";
import { CheckCircle2 } from "lucide-react";
import type { Locale } from "@/types";

export function MarkLessonCompleteButton({
  lessonId,
  initiallyCompleted,
  locale,
}: {
  lessonId: string;
  initiallyCompleted: boolean;
  locale: Locale;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const [completed, setCompleted] = useState(initiallyCompleted);
  const [loading, setLoading] = useState(false);

  async function handleComplete() {
    setLoading(true);
    try {
      const response = await fetch("/api/progress", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lessonId,
          watchedSeconds: 1,
          completed: true,
        }),
      });

      if (response.ok) {
        const result = (await response.json()) as {
          lessonCompleted?: boolean;
          courseCompleted?: boolean;
        };
        if (result.lessonCompleted) {
          setCompleted(true);
          confetti({ particleCount: 120, spread: 75, origin: { y: 0.6 }, disableForReducedMotion: true });
          if (result.courseCompleted) {
            confetti({ particleCount: 200, spread: 100, origin: { y: 0.5 }, disableForReducedMotion: true });
          }
          router.refresh();
        }
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {!completed ? (
        <button
          type="button"
          onClick={handleComplete}
          disabled={loading}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--brand-primary)] bg-white px-4 py-2 text-xs font-bold text-[var(--brand-primary)] shadow-xs transition hover:bg-[var(--brand-primary-soft)] disabled:opacity-60"
        >
          <CheckCircle2 size={15} className="text-[var(--brand-primary)]" />
          <span>
            {loading
              ? ar
                ? "جارٍ التأكيد..."
                : "Validation..."
              : ar
              ? "تأكيد إكمال الدرس"
              : "Marquer comme terminée"}
          </span>
        </button>
      ) : (
        <span className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#BCE6B5] bg-[#E0F4DC] px-3.5 py-1.5 text-xs font-bold text-[#197D12]">
          <CheckCircle2 size={14} aria-hidden="true" />
          {ar ? "تم إكمال الدرس بنجاح" : "Leçon validée"}
        </span>
      )}
    </div>
  );
}
