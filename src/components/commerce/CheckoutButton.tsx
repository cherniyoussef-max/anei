"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { Locale } from "@/types";
import type { PaymentProvider } from "@/server/payments/types";
import {
  filterConfiguredPaymentProviders,
  isMockOnlyPaymentMode,
} from "@/lib/payments/checkout-options";

export function CheckoutButton({ itemType, itemId, locale, capabilities, label }: {
  itemType: "course" | "resource" | "booking";
  itemId: string;
  locale: Locale;
  capabilities: Array<{ provider: PaymentProvider; configured: boolean }>;
  label?: string;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";
  const available = useMemo(
    () => filterConfiguredPaymentProviders(capabilities),
    [capabilities],
  );
  const mockOnly = useMemo(() => isMockOnlyPaymentMode(available), [available]);
  const preferred = available.find((item) => item.provider === "clictopay")?.provider ?? available[0]?.provider ?? "mock";
  const [provider, setProvider] = useState<PaymentProvider>(preferred);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function checkout() {
    setLoading(true);
    setError(null);
    const response = await fetch("/api/payments/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ itemType, itemId, provider, locale }),
    });
    if (response.status === 401) {
      router.push(`/${locale}/login?next=${encodeURIComponent(location.pathname)}`);
      return;
    }
    const body = (await response.json().catch(() => ({}))) as { checkoutUrl?: string; error?: string };
    if (!response.ok || !body.checkoutUrl) {
      setError(body.error ?? "CHECKOUT_FAILED");
      setLoading(false);
      return;
    }
    location.assign(body.checkoutUrl);
  }

  return (
    <div className="checkout-box">
      {available.length > 0 ? (
        <div className="payment-methods" role="group" aria-label={ar ? "طريقة الدفع" : en ? "Payment method" : "Mode de paiement"}>
          {available.map(({ provider: value }) => (
            <button
              key={value}
              type="button"
              className={`payment-method ${provider === value ? "active" : ""}`}
              disabled={loading}
              onClick={() => setProvider(value)}
            >
              <span>
                {value === "clictopay"
                  ? "ClicToPay"
                  : mockOnly
                    ? ar
                      ? "دفع تجريبي (دون أي خصم فعلي)"
                      : en
                        ? "Test payment (no real charge)"
                        : "Paiement test (aucun débit réel)"
                    : ar
                      ? "دفع تجريبي"
                      : en
                        ? "Test payment"
                        : "Paiement test"}
              </span>
              {value === "clictopay" ? (
                <small>
                  {ar ? "بطاقة بنكية / e-Dinar" : en ? "Bank card / e-Dinar" : "Carte bancaire / e-Dinar"}
                </small>
              ) : !mockOnly ? (
                <small>
                  {ar ? "دون أي خصم فعلي" : en ? "No real charge" : "Aucun débit réel"}
                </small>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
      {mockOnly || available.length === 0 ? (
        <p className="text-xs leading-relaxed text-slate-600">
          {ar
            ? "الدفع الإلكتروني عبر البطاقة البنكية سيكون متاحاً قريباً."
            : en
              ? "Online card payment will be available soon."
              : "Le paiement en ligne par carte bancaire sera bientôt disponible."}
        </p>
      ) : null}
      <button
        className="btn btn-primary btn-block"
        type="button"
        disabled={loading || available.length === 0}
        onClick={checkout}
      >
        {loading
          ? ar
            ? "جارٍ التحويل..."
            : en
            ? "Opening secure checkout..."
            : "Redirection sécurisée..."
          : label ?? (ar ? "شراء والوصول" : en ? "Purchase and access" : "Acheter et accéder")}
      </button>
      {error ? (
        <small className="form-error" role="alert">
          {ar
            ? "تعذر بدء الدفع. تحقق من إعدادات الدفع."
            : en
            ? "Checkout could not be started. Verify the payment provider configuration."
            : "Impossible d’initialiser le paiement. Vérifiez la configuration du fournisseur."}
        </small>
      ) : null}
    </div>
  );
}
