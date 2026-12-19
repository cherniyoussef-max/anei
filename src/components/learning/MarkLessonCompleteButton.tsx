"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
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
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleComplete() {
    setFailed(false);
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

      if (!response.ok || !(await response.json()).lessonCompleted) {
        setFailed(true);
        return;
      }
      setCompleted(true);
      router.refresh();
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {failed && <span role="alert" className="text-sm text-red-700">
        {ar ? "تعذّر تأكيد الدرس. حاول مرة أخرى." : "Impossible de valider la leçon. Réessayez."}
      </span>}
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
        <span role="status" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#BCE6B5] bg-[#E0F4DC] px-3.5 py-1.5 text-xs font-bold text-[#197D12]">
          <CheckCircle2 size={14} aria-hidden="true" />
          {ar ? "تم إكمال الدرس بنجاح" : "Leçon validée"}
        </span>
      )}
    </div>
  );
}
