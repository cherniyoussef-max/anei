"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { captureClientException } from "@/server/observability/client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const pathname = usePathname();
  const locale = pathname?.startsWith("/ar")
    ? "ar"
    : pathname?.startsWith("/en")
      ? "en"
      : "fr";
  const ar = locale === "ar";
  const en = locale === "en";

  useEffect(() => {
    captureClientException(error, "global-error");
  }, [error]);

  const title = ar
    ? "حدث خطأ غير متوقع"
    : en
      ? "An unexpected error occurred"
      : "Une erreur inattendue est survenue";

  const description = ar
    ? "تعذر على المنصة إتمام هذه العملية. تبقى جلستك محفوظة ويمكنك المحاولة مرة أخرى أو العودة إلى الصفحة الرئيسية."
    : en
      ? "The platform could not complete this request. Your session remains safe and you can try again or return home."
      : "La plateforme n’a pas pu finaliser cette action. Votre session reste préservée ; vous pouvez réessayer ou revenir à l’accueil.";

  const retryLabel = ar ? "إعادة المحاولة" : en ? "Try again" : "Réessayer";
  const homeLabel = ar
    ? "العودة إلى الرئيسية"
    : en
      ? "Return to home"
      : "Retour à l’accueil";

  return (
    <html lang={locale} dir={ar ? "rtl" : "ltr"}>
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: "24px",
          backgroundColor: "#f4f7fb",
          color: "#0f2442",
          fontFamily: ar
            ? "Tahoma, Arial, sans-serif"
            : "system-ui, -apple-system, Segoe UI, Arial, sans-serif",
        }}
      >
        <main
          role="alert"
          aria-labelledby="global-error-title"
          style={{
            width: "min(560px, 100%)",
            backgroundColor: "#ffffff",
            border: "1px solid #d8e1ee",
            borderRadius: "12px",
            padding: "36px 28px",
            textAlign: "center",
            boxSizing: "border-box",
          }}
        >
          <p
            style={{
              margin: "0 0 10px",
              fontSize: "0.75rem",
              fontWeight: 700,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "#13499b",
            }}
          >
            ANEI
          </p>
          <h1
            id="global-error-title"
            style={{
              margin: "0 0 12px",
              fontSize: "1.5rem",
              lineHeight: 1.3,
              fontWeight: 700,
              color: "#0f2442",
            }}
          >
            {title}
          </h1>
          <p
            style={{
              margin: "0 0 24px",
              fontSize: "0.95rem",
              lineHeight: 1.6,
              color: "#435670",
            }}
          >
            {description}
          </p>
          {error?.digest ? (
            <p
              style={{
                margin: "0 0 20px",
                fontSize: "0.78rem",
                color: "#5b6d85",
              }}
            >
              {ar ? `المرجع: ${error.digest}` : en ? `Reference: ${error.digest}` : `Référence : ${error.digest}`}
            </p>
          ) : null}
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "center",
              gap: "12px",
            }}
          >
            <button
              type="button"
              onClick={() => reset()}
              style={{
                minHeight: "44px",
                padding: "10px 20px",
                borderRadius: "10px",
                border: "1px solid #0f2442",
                backgroundColor: "#0f2442",
                color: "#ffffff",
                fontSize: "0.92rem",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {retryLabel}
            </button>
            <a
              href={`/${locale}`}
              style={{
                minHeight: "44px",
                padding: "10px 20px",
                borderRadius: "10px",
                border: "1px solid #c9d5e6",
                backgroundColor: "#ffffff",
                color: "#0f2442",
                fontSize: "0.92rem",
                fontWeight: 600,
                textDecoration: "none",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                boxSizing: "border-box",
              }}
            >
              {homeLabel}
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
