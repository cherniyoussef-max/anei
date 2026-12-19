"use client";

import { useEffect } from "react";
import { useParams } from "next/navigation";
import { captureClientException } from "@/server/observability/client";

export default function CoursesLoadError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const ar = useParams().locale === "ar";

  useEffect(() => {
    captureClientException(error, "learner-courses-error");
  }, [error]);

  return (
    <section role="alert" className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
      <h1 className="text-lg font-semibold">
        {ar ? "تعذّر عرض دوراتك الآن." : "Impossible d’afficher vos formations pour le moment."}
      </h1>
      <button type="button" onClick={retry} className="min-h-11 rounded-lg bg-[var(--brand-primary)] px-4 font-semibold text-white">
        {ar ? "إعادة المحاولة" : "Réessayer"}
      </button>
    </section>
  );
}
