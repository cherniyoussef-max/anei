"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { captureClientException } from "@/server/observability/client";

export default function CourseLoadError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const { locale } = useParams<{ locale: string }>();
  const ar = locale === "ar";

  useEffect(() => {
    captureClientException(error, "course-room-error");
  }, [error]);

  return (
    <section role="alert" className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
      <h1 className="text-lg font-semibold">
        {ar ? "تعذّر فتح هذا المحتوى الآن." : "Ce contenu est momentanément indisponible."}
      </h1>
      <p className="text-sm text-slate-600">
        {ar ? "تقدّمك محفوظ. أعد المحاولة بعد لحظات." : "Votre progression est enregistrée. Réessayez dans un instant."}
      </p>
      <div className="flex flex-wrap gap-4">
        <button type="button" onClick={retry} className="min-h-11 rounded-lg bg-[var(--brand-primary)] px-4 font-semibold text-white">
          {ar ? "إعادة المحاولة" : "Réessayer"}
        </button>
        <Link className="inline-flex min-h-11 items-center font-semibold text-[var(--brand-primary)]" href={`/${locale}/dashboard/formations`}>
          {ar ? "دوراتي" : "Mes formations"}
        </Link>
      </div>
    </section>
  );
}
