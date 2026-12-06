"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Clock,
  TimerOff,
  XCircle,
  Ban,
  ShieldAlert,
  Loader2,
  AlertCircle,
} from "lucide-react";
import type { Locale } from "@/types";
import type { ParentNonActiveLinkItem } from "@/server/queries/relationships";

function getRelationshipLabel(type: string, ar: boolean): string {
  switch (type) {
    case "MOTHER":
      return ar ? "الأم" : "Mère";
    case "FATHER":
      return ar ? "الأب" : "Père";
    case "GUARDIAN":
      return ar ? "الولي الشرعي" : "Tuteur légal";
    default:
      return ar ? "صلة أخرى" : "Autre lien";
  }
}

export function ParentLinkRequestsPanel({
  locale,
  items,
}: {
  locale: Locale;
  items: ParentNonActiveLinkItem[];
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  if (items.length === 0) {
    return null;
  }

  async function handleCancel(invitationId: string) {
    setBusyId(invitationId);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const res = await fetch(
        `/api/parent/children/invitations/${invitationId}/cancel`,
        { method: "POST" },
      );

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setErrorMessage(
          data.message ||
            (ar
              ? "تعذر إلغاء هذه الدعوة حالياً."
              : "Impossible d'annuler cette demande pour le moment."),
        );
        return;
      }

      setStatusMessage(
        ar ? "تم إلغاء طلب الربط بنجاح." : "La demande d'association a été annulée.",
      );
      router.refresh();
    } catch {
      setErrorMessage(ar ? "تعذر الاتصال بالخادم." : "Erreur réseau lors de l'annulation.");
    } finally {
      setBusyId(null);
    }
  }

  function renderBadge(state: ParentNonActiveLinkItem["state"]) {
    switch (state) {
      case "PENDING_VERIFICATION":
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#2559D6]">
            <Clock size={12} aria-hidden="true" />
            <span>{ar ? "في انتظار الموافقة" : "En attente d'approbation"}</span>
          </span>
        );
      case "EXPIRED":
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#B45309]">
            <TimerOff size={12} aria-hidden="true" />
            <span>{ar ? "منتهية الصلاحية" : "Expirée"}</span>
          </span>
        );
      case "DECLINED":
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-[#DFE5EE] bg-[#F6F8FB] px-2.5 py-0.5 text-[11px] font-semibold text-[#2D3A4F]">
            <XCircle size={12} aria-hidden="true" />
            <span>{ar ? "مرفوضة" : "Refusée"}</span>
          </span>
        );
      case "CANCELLED":
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-[#DFE5EE] bg-[#F6F8FB] px-2.5 py-0.5 text-[11px] font-semibold text-[#68758A]">
            <Ban size={12} aria-hidden="true" />
            <span>{ar ? "ملغاة" : "Annulée"}</span>
          </span>
        );
      case "REVOKED":
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#B91C1C]">
            <ShieldAlert size={12} aria-hidden="true" />
            <span>{ar ? "تم سحب الوصول" : "Accès retiré"}</span>
          </span>
        );
    }
  }

  function renderExplanation(item: ParentNonActiveLinkItem) {
    switch (item.state) {
      case "PENDING_VERIFICATION":
        return ar
          ? "لم يؤكد التلميذ هذا الطلب بعد. لا تتوفر أي بيانات قبل الموافقة الصريحة."
          : "En attente de validation par le titulaire du compte. Aucune donnée n'est accessible avant confirmation.";
      case "EXPIRED":
        return ar
          ? "انتهت صلاحية الدعوة بعد 72 ساعة دون موافقة. يمكنك إرسال طلب جديد عند الحاجة."
          : "Cette demande a expiré après 72h sans réponse. Vous pouvez envoyer une nouvelle demande.";
      case "DECLINED":
        return ar
          ? "تم رفض طلب الربط من قبل الحساب المدعو."
          : "La demande d'association a été refusée par le compte destinataire.";
      case "CANCELLED":
        return ar
          ? "تم إلغاء طلب الربط قبل تفعيله."
          : "Cette demande a été annulée avant activation.";
      case "REVOKED":
        return ar
          ? "تم سحب صلاحية الوصول لهذا الارتباط بشكل دائم من الخدمة الذاتية."
          : "Cet accès a été révoqué et ne peut pas être réactivé par une simple nouvelle demande.";
    }
  }

  return (
    <section
      aria-labelledby="parent-link-requests-title"
      className="rounded-2xl border border-[#DFE5EE] bg-white p-5 sm:p-6 shadow-xs space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h2
            id="parent-link-requests-title"
            className="text-base font-bold text-[#0B172A]"
          >
            {ar ? "طلبات الربط وحالة الصلاحيات" : "Demandes d'association & historique"}
          </h2>
          <p className="mt-0.5 text-xs text-[#68758A]">
            {ar
              ? "لا يظهر اسم التلميذ أو ملفه التربوي إلا بعد الموافقة الفعالة."
              : "L'identité complète et le dossier PPS ne s'affichent qu'après approbation active."}
          </p>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-[#B91C1C]"
        >
          <AlertCircle size={15} className="flex-none" />
          <span>{errorMessage}</span>
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-[#14765A]"
        >
          {statusMessage}
        </div>
      )}

      <ul className="space-y-3">
        {items.map((item) => {
          const isCancelling = busyId === item.invitationId;
          return (
            <li
              key={item.requestId}
              className="rounded-xl border border-[#DFE5EE] bg-[#F6F8FB]/60 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  {renderBadge(item.state)}
                  <span className="rounded-full border border-[#DFE5EE] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#2D3A4F]">
                    {getRelationshipLabel(item.relationshipType, ar)}
                  </span>
                  {item.maskedTarget ? (
                    <span
                      dir="ltr"
                      className="font-mono text-xs text-[#68758A]"
                    >
                      {item.maskedTarget}
                    </span>
                  ) : null}
                </div>
                <p className="text-xs text-[#2D3A4F] leading-relaxed">
                  {renderExplanation(item)}
                </p>
                {item.state === "PENDING_VERIFICATION" && item.expiresAt ? (
                  <p className="text-[11px] text-[#68758A]">
                    {ar ? "تنتهي الصلاحية:" : "Expire le :"}{" "}
                    {new Date(item.expiresAt).toLocaleString(
                      ar ? "ar-TN" : "fr-TN",
                      { dateStyle: "medium", timeStyle: "short" },
                    )}
                  </p>
                ) : null}
              </div>

              {item.state === "PENDING_VERIFICATION" && item.invitationId ? (
                <div className="flex-none self-end sm:self-center">
                  <button
                    type="button"
                    disabled={isCancelling}
                    onClick={() => handleCancel(item.invitationId!)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#DFE5EE] bg-white px-3.5 py-2 text-xs font-semibold text-[#0B172A] hover:bg-red-50 hover:border-red-200 hover:text-[#B91C1C] active:scale-[0.98] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
                  >
                    {isCancelling ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Ban size={14} />
                    )}
                    <span>{ar ? "إلغاء الطلب" : "Annuler la demande"}</span>
                  </button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
