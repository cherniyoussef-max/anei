"use client";

import { useEffect } from "react";
import { useParams } from "next/navigation";
import { captureClientException } from "@/server/observability/client";

export default function LocaleError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const params = useParams<{ locale?: string }>();
  const ar = params?.locale === "ar";
  const en = params?.locale === "en";

  useEffect(() => {
    console.error("LocaleError caught error:", error);
    captureClientException(error, "locale-error");
  }, [error]);

  return (
    <section className="status-page" role="alert" dir={ar ? "rtl" : "ltr"}>
      <div className="status-card failure">
        <div className="status-icon" aria-hidden="true">!</div>
        <h1>
          {ar
            ? "حدث خطأ"
            : en
              ? "An error occurred"
              : "Une erreur est survenue"}
        </h1>
        <p>
          {ar
            ? "تعذر إتمام هذه العملية. حاول مرة أخرى دون فقدان جلستك."
            : en
              ? "The service could not complete this action. Try again without losing your session."
              : "Le service n’a pas pu terminer cette action. Réessayez sans perdre votre session."}
        </p>
        {process.env.NODE_ENV !== "production" && error?.message ? (
          <pre className="text-xs text-red-600 bg-red-50 p-2 rounded mt-2 max-w-lg overflow-auto">
            {error.message}
            {error.stack ? `\n${error.stack}` : ""}
          </pre>
        ) : null}
        <button className="btn btn-primary" type="button" onClick={reset}>
          {ar ? "إعادة المحاولة" : en ? "Try again" : "Réessayer"}
        </button>
      </div>
    </section>
  );
}
