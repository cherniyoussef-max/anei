"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatMillimes } from "@/lib/i18n";
import type { Locale } from "@/types";

export function AdminPaymentActions({
  paymentId,
  orderId,
  provider,
  status,
  amountMillimes,
  refundedMillimes,
  pendingRefundMillimes = 0,
  itemLabel,
  userName,
  locale,
  canReconcile,
}: {
  paymentId: string;
  orderId: string;
  provider: string;
  status: string;
  amountMillimes: number;
  refundedMillimes: number;
  pendingRefundMillimes?: number;
  itemLabel: string;
  userName: string;
  locale: Locale;
  canReconcile: boolean;
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const remainingMillimes = Math.max(0, amountMillimes - refundedMillimes - pendingRefundMillimes);
  const canRefund =
    canReconcile &&
    (provider === "clictopay" || provider === "mock") &&
    (status === "paid" || status === "partially_refunded") &&
    remainingMillimes > 0;
  const canVerifyPending =
    canReconcile && provider === "clictopay" && status === "pending";

  const [dialogOpen, setDialogOpen] = useState(false);
  const [refundMode, setRefundMode] = useState<"full" | "partial">("full");
  const [partialTnd, setPartialTnd] = useState((remainingMillimes / 1000).toFixed(3));
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialogOpen || !dialog) return;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    return () => {
      dialog.close();
      openerRef.current?.focus();
    };
  }, [dialogOpen]);

  function openRefundDialog() {
    setRefundMode("full");
    setPartialTnd((remainingMillimes / 1000).toFixed(3));
    setReason("");
    setConfirmed(false);
    setError(null);
    setDialogOpen(true);
  }

  async function handleReconcile() {
    setReconciling(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/orders/${orderId}/reconcile`, { method: "POST" });
      if (response.ok) router.refresh();
    } finally {
      setReconciling(false);
    }
  }

  async function handleRefundSubmit(event: React.FormEvent) {
    event.preventDefault();
    const targetAmount =
      refundMode === "full"
        ? remainingMillimes
        : Math.round(Number(partialTnd.replace(",", ".")) * 1000);

    if (!Number.isSafeInteger(targetAmount) || targetAmount <= 0 || targetAmount > remainingMillimes) {
      setError(
        ar
          ? `يجب أن يكون مبلغ الاسترداد بين 0.001 و ${formatMillimes(remainingMillimes, locale)}.`
          : `Le montant à rembourser doit être compris entre 0,001 et ${formatMillimes(remainingMillimes, locale)}.`,
      );
      return;
    }
    if (reason.trim().length < 3) {
      setError(ar ? "يرجى إدخال سبب الاسترداد (3 أحرف على الأقل)." : "Veuillez saisir un motif (au moins 3 caractères).");
      return;
    }
    if (!confirmed) {
      setError(ar ? "يرجى تأكيد تنفيذ الاسترداد." : "Veuillez confirmer le déclenchement du remboursement.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/payments/${paymentId}/refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amountMillimes: targetAmount,
          reason: reason.trim(),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        pendingVerification?: boolean;
      };
      if (!response.ok && response.status !== 202) {
        setError(
          payload.error === "INVALID_REFUND_AMOUNT"
            ? ar
              ? "مبلغ الاسترداد غير صالح."
              : "Montant de remboursement invalide."
            : ar
            ? "تعذر تنفيذ الاسترداد عبر بوابة الدفع."
            : "Échec du remboursement auprès de la passerelle.",
        );
        setSubmitting(false);
        return;
      }
      if (payload.pendingVerification) {
        setError(
          ar
            ? "انتهت مهلة البوابة — تم تسجيل الاسترداد بحالة قيد التحقق."
            : "Délai dépassé côté passerelle — remboursement enregistré à vérifier.",
        );
        setSubmitting(false);
        router.refresh();
        return;
      }
      setDialogOpen(false);
      setSubmitting(false);
      router.refresh();
    } catch {
      setError(ar ? "خطأ في الاتصال بالخادم." : "Erreur réseau lors du remboursement.");
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {canVerifyPending ? (
        <button
          type="button"
          onClick={handleReconcile}
          disabled={reconciling}
          className="admin-row-link disabled:opacity-50"
        >
          {reconciling ? (ar ? "تحقق…" : "Vérif…") : ar ? "تسوية" : "Réconcilier"}
        </button>
      ) : null}

      {canRefund ? (
        <button
          type="button"
          onClick={openRefundDialog}
          className="inline-flex min-h-8 items-center rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 transition-colors"
        >
          {ar ? "استرداد" : "Rembourser"}
        </button>
      ) : null}

      {dialogOpen ? (
        <dialog
          ref={dialogRef}
          aria-labelledby={`refund-title-${paymentId}`}
          className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md whitespace-normal rounded-2xl border border-slate-200 bg-white p-0 shadow-2xl backdrop:bg-slate-950/60"
          onCancel={(e) => {
            e.preventDefault();
            if (!submitting) setDialogOpen(false);
          }}
        >
          <form onSubmit={handleRefundSubmit} className="space-y-4 whitespace-normal p-5 text-start sm:p-6">
            <div className="border-b border-slate-100 pb-3">
              <h2 id={`refund-title-${paymentId}`} className="text-base font-bold text-slate-900">
                {ar ? "تأكيد استرداد الدفع" : "Confirmer le remboursement"}
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                {userName} · {itemLabel}
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-600">{ar ? "المبلغ الأصلي" : "Montant payé"}</span>
                <strong className="tabular-nums">{formatMillimes(amountMillimes, locale)}</strong>
              </div>
              {refundedMillimes > 0 ? (
                <div className="flex justify-between">
                  <span className="text-slate-600">{ar ? "مسترد مسبقًا" : "Déjà remboursé"}</span>
                  <strong className="tabular-nums text-rose-700">{formatMillimes(refundedMillimes, locale)}</strong>
                </div>
              ) : null}
              <div className="flex justify-between border-t border-slate-200 pt-1.5">
                <span className="text-slate-700 font-semibold">{ar ? "المتبقي القابل للاسترداد" : "Reste remboursable"}</span>
                <strong className="tabular-nums text-slate-900">{formatMillimes(remainingMillimes, locale)}</strong>
              </div>
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-semibold text-slate-700">
                {ar ? "نوع الاسترداد" : "Type de remboursement"}
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRefundMode("full")}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                    refundMode === "full"
                      ? "border-[var(--admin-primary)] bg-blue-50 text-[var(--admin-primary)]"
                      : "border-slate-200 bg-white text-slate-700"
                  }`}
                >
                  {ar ? "استرداد كلي" : "Remboursement total"}
                </button>
                <button
                  type="button"
                  onClick={() => setRefundMode("partial")}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                    refundMode === "partial"
                      ? "border-[var(--admin-primary)] bg-blue-50 text-[var(--admin-primary)]"
                      : "border-slate-200 bg-white text-slate-700"
                  }`}
                >
                  {ar ? "استرداد جزئي" : "Remboursement partiel"}
                </button>
              </div>
            </div>

            {refundMode === "partial" ? (
              <label className="block space-y-1">
                <span className="block text-xs font-semibold text-slate-700">
                  {ar ? "المبلغ بالدينار التونسي (TND)" : "Montant en TND"}
                </span>
                <input
                  type="number"
                  step="0.001"
                  min="0.001"
                  max={(remainingMillimes / 1000).toFixed(3)}
                  required
                  value={partialTnd}
                  onChange={(e) => setPartialTnd(e.target.value)}
                  className="w-full h-9 rounded-md border border-slate-300 px-3 text-sm tabular-nums focus:outline-none focus:border-[var(--admin-primary)]"
                />
              </label>
            ) : null}

            <label className="block space-y-1">
              <span className="block text-xs font-semibold text-slate-700">
                {ar ? "سبب الاسترداد *" : "Motif du remboursement *"}
              </span>
              <textarea
                required
                minLength={3}
                maxLength={500}
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={ar ? "مثال: إلغاء العميل قبل 24 ساعة..." : "Ex: Annulation client, erreur de facturation..."}
                className="w-full rounded-md border border-slate-300 p-2.5 text-xs focus:outline-none focus:border-[var(--admin-primary)]"
              />
            </label>

            <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                {ar
                  ? "أؤكد إرسال طلب الاسترداد إلى بوابة ClicToPay وتسجيله في سجل التدقيق."
                  : "Je confirme l’envoi du remboursement via ClicToPay et son enregistrement dans le journal d’audit."}
              </span>
            </label>

            {error ? (
              <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {error}
              </p>
            ) : null}

            <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setDialogOpen(false)}
                className="min-h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {ar ? "إلغاء" : "Annuler"}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-9 rounded-lg bg-rose-700 px-4 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50"
              >
                {submitting ? (ar ? "جارٍ التنفيذ…" : "Traitement…") : ar ? "تأكيد الاسترداد" : "Confirmer le remboursement"}
              </button>
            </div>
          </form>
        </dialog>
      ) : null}
    </div>
  );
}
