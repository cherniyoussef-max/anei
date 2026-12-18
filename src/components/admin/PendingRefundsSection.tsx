"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw } from "lucide-react";
import { formatDate, formatMillimes } from "@/lib/i18n";
import type { AdminPendingRefundItem } from "@/modules/admin/queries/admin-operations";
import type { Locale } from "@/types";

export function PendingRefundsSection({
  locale,
  items,
  canReconcile,
}: {
  locale: Locale;
  items: AdminPendingRefundItem[];
  canReconcile: boolean;
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  if (items.length === 0) return null;

  async function handleRetry(refundId: string) {
    setRetryingId(refundId);
    setFeedback(null);
    try {
      const response = await fetch(`/api/admin/payments/refunds/${encodeURIComponent(refundId)}/retry`, {
        method: "POST",
      });
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!response.ok || !body.ok) {
        setFeedback({
          kind: "error",
          text: ar
            ? `تعذّر إعادة تنفيذ الاسترداد (${body.error ?? "REFUND_RETRY_FAILED"}).`
            : `La relance du remboursement a échoué (${body.error ?? "REFUND_RETRY_FAILED"}).`,
        });
        setRetryingId(null);
        return;
      }
      setFeedback({
        kind: "ok",
        text: ar ? "تم تنفيذ الاسترداد بنجاح." : "Remboursement exécuté avec succès.",
      });
      setRetryingId(null);
      router.refresh();
    } catch {
      setFeedback({
        kind: "error",
        text: ar ? "خطأ في الاتصال بالخادم." : "Erreur réseau lors de la relance du remboursement.",
      });
      setRetryingId(null);
    }
  }

  return (
    <section
      data-testid="admin-pending-refunds-section"
      className="mb-6 rounded-xl border border-amber-300 bg-amber-50/40 p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-[#0B172A]">
            {ar ? "عمليات الاسترداد المعلقة أو الفاشلة" : "Remboursements en attente de relance"}
          </h2>
          <p className="text-xs text-slate-600">
            {ar
              ? "عمليات استرداد تحتاج إلى إعادة محاولة مع بوابة الدفع."
              : "Remboursements réservés ou en erreur auprès de la passerelle à relancer manuellement."}
          </p>
        </div>
        <span className="rounded-full bg-amber-100 border border-amber-300 px-3 py-1 text-xs font-bold text-amber-900">
          {items.length}
        </span>
      </div>

      {feedback && (
        <p
          role="alert"
          className={`rounded-lg border px-3 py-2 text-xs font-semibold m-0 ${
            feedback.kind === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {feedback.text}
        </p>
      )}

      <div className="admin-table-scroll bg-white rounded-lg border border-slate-200">
        <table className="admin-data-table w-full">
          <thead>
            <tr>
              <th>{ar ? "المرجع" : "Réf."}</th>
              <th>{ar ? "المستفيد" : "Client"}</th>
              <th>{ar ? "الطلب / الموعد" : "Objet"}</th>
              <th>{ar ? "المبلغ" : "Montant"}</th>
              <th>{ar ? "السبب / الحالة" : "Motif & statut"}</th>
              <th className="text-end"><span className="sr-only">{ar ? "إجراء" : "Action"}</span></th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} data-testid={`pending-refund-row-${item.id}`}>
                <td data-label={ar ? "المرجع" : "Réf."} className="whitespace-nowrap">
                  <span className="mono text-xs bg-slate-100 px-2 py-0.5 rounded">#{item.id.slice(0, 8)}</span>
                  <div className="text-[11px] text-slate-500 mt-0.5">{formatDate(item.created_at, locale)}</div>
                </td>
                <td data-label={ar ? "المستفيد" : "Client"} className="max-w-[180px]">
                  <strong className="block truncate text-sm text-slate-900" title={item.user_name ?? undefined}>
                    {item.user_name ?? "—"}
                  </strong>
                  {item.user_email ? (
                    <small className="block truncate text-xs text-slate-500" title={item.user_email}>
                      {item.user_email}
                    </small>
                  ) : null}
                </td>
                <td data-label={ar ? "الطلب / الموعد" : "Objet"} className="max-w-[175px] text-xs text-slate-700">
                  <span className="block truncate" title={item.item_label ?? item.order_id ?? item.booking_id ?? undefined}>
                    {item.item_label ?? item.order_id ?? item.booking_id ?? "—"}
                  </span>
                </td>
                <td data-label={ar ? "المبلغ" : "Montant"} className="whitespace-nowrap font-bold text-slate-900">{formatMillimes(item.amount_millimes, locale)}</td>
                <td data-label={ar ? "السبب / الحالة" : "Motif & statut"} className="max-w-[210px]">
                  <span className="inline-block whitespace-nowrap rounded-full bg-amber-100 text-amber-900 px-2 py-0.5 text-[11px] font-bold">
                    {item.status === "refund_pending_no_row"
                      ? ar
                        ? "بانتظار إنشاء الاسترداد"
                        : "À initier (REFUND_PENDING)"
                      : item.status}
                  </span>
                  <div className="truncate text-[11px] text-slate-500 mt-0.5" title={item.reason}>
                    {item.reason}
                  </div>
                </td>
                <td data-label={ar ? "إجراء" : "Action"} className="whitespace-nowrap text-end">
                  {canReconcile ? (
                    <button
                      type="button"
                      data-testid={`retry-refund-${item.id}`}
                      disabled={retryingId === item.id}
                      aria-label={ar ? "إعادة محاولة الاسترداد" : "Relancer le remboursement"}
                      onClick={() => handleRetry(item.id)}
                      className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-[#082D55] px-3 py-2 text-xs font-bold text-white whitespace-nowrap hover:bg-[#0B3C72] disabled:opacity-50"
                    >
                      <RotateCcw size={13} />
                      <span>
                        {retryingId === item.id
                          ? ar ? "جارٍ المحاولة…" : "Relance…"
                          : ar ? "إعادة المحاولة" : "Relancer"}
                      </span>
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
