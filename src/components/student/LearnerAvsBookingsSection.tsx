"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import {
  Calendar,
  Clock,
  MapPin,
  Phone,
  HelpCircle,
  ExternalLink,
  ShieldCheck,
  X,
  AlertTriangle,
} from "lucide-react";
import type { Locale } from "@/types";
import type { getLearnerAvsBookings } from "@/server/queries/account";
import { formatAccessiblePrice, getInitials } from "@/lib/formatters";
import { EmptyState } from "@/components/ui/EmptyState";

export type LearnerAvsBookingItem = Awaited<ReturnType<typeof getLearnerAvsBookings>>[number];

type CancelPreviewData = {
  bookingId: string;
  practitionerName: string;
  requestedDate: string;
  requestedTimeSlot: string;
  amountMillimes: number;
  outcome:
    | {
        allowed: true;
        isFreeCancellation: boolean;
        isPaid: boolean;
        isUnpaidHold: boolean;
        isPayOnSite: boolean;
        refundAmountMillimes: number | null;
        practitionerKeptMillimes: number | null;
        cancellationReason: string;
      }
    | {
        allowed: false;
        code: string;
      };
};

export function LearnerAvsBookingsSection({
  locale,
  bookings,
}: {
  locale: Locale;
  bookings: LearnerAvsBookingItem[];
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const [selectedBookingForHelp, setSelectedBookingForHelp] = useState<LearnerAvsBookingItem | null>(null);
  const [payingBookingId, setPayingBookingId] = useState<string | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<LearnerAvsBookingItem | null>(null);
  const [cancelPreview, setCancelPreview] = useState<CancelPreviewData | null>(null);
  const [cancelLoadingPreview, setCancelLoadingPreview] = useState(false);
  const [cancelSubmitting, setCancelSubmitting] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  async function openCancelDialog(booking: LearnerAvsBookingItem) {
    setCancelTarget(booking);
    setCancelPreview(null);
    setCancelError(null);
    setCancelReason("");
    setCancelLoadingPreview(true);
    try {
      const response = await fetch(`/api/avs/bookings/${encodeURIComponent(booking.id)}/cancel-preview`);
      const body = (await response.json().catch(() => ({}))) as { preview?: CancelPreviewData; error?: string };
      if (!response.ok || !body.preview) {
        setCancelError(
          ar ? "تعذر حساب شروط الإلغاء حالياً." : "Impossible de calculer les conditions d'annulation.",
        );
      } else {
        setCancelPreview(body.preview);
      }
    } catch {
      setCancelError(ar ? "خطأ في الاتصال بالخادم." : "Erreur de connexion au serveur.");
    } finally {
      setCancelLoadingPreview(false);
    }
  }

  async function handleConfirmCancel() {
    if (!cancelTarget) return;
    setCancelSubmitting(true);
    setCancelError(null);
    try {
      const response = await fetch(`/api/avs/bookings/${encodeURIComponent(cancelTarget.id)}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cancelReason.trim() ? { reason: cancelReason.trim() } : {}),
      });
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!response.ok || !body.ok) {
        setCancelError(
          body.error === "AFTER_START_NOT_ALLOWED"
            ? ar
              ? "لا يمكن إلغاء موعد مؤكد بعد وقت بدايته."
              : "L'annulation n'est plus possible après l'heure de début."
            : ar
              ? "تعذر تنفيذ الإلغاء. يرجى المحاولة مجدداً."
              : "L'annulation a échoué. Veuillez réessayer.",
        );
        setCancelSubmitting(false);
        return;
      }
      setCancelTarget(null);
      setCancelPreview(null);
      setCancelSubmitting(false);
      router.refresh();
    } catch {
      setCancelError(ar ? "خطأ في الاتصال بالخادم." : "Erreur de connexion au serveur.");
      setCancelSubmitting(false);
    }
  }

  async function handlePayBooking(bookingId: string) {
    setPayingBookingId(bookingId);
    setPayError(null);
    try {
      const response = await fetch("/api/payments/create", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ itemType: "booking", itemId: bookingId, locale }),
      });
      const body = (await response.json().catch(() => ({}))) as { checkoutUrl?: string; error?: string };
      if (!response.ok || !body.checkoutUrl) {
        setPayError(
          ar
            ? "تعذر فتح صفحة الدفع. تحقق من إعدادات بوابة الدفع."
            : "Impossible d'ouvrir le paiement ClicToPay. Vérifiez la configuration.",
        );
        setPayingBookingId(null);
        return;
      }
      location.assign(body.checkoutUrl);
    } catch {
      setPayError(ar ? "تعذر الاتصال ببوابة الدفع." : "Impossible de contacter la passerelle de paiement.");
      setPayingBookingId(null);
    }
  }

  if (bookings.length === 0) {
    return (
      <EmptyState
        locale={locale}
        icon="calendar"
        title={ar ? "لا توجد طلبات مواعيد حاليًا" : "Aucune demande de rendez-vous"}
        description={
          ar
            ? "ابحث عن مرافق مدرسي أو أخصائي في أدلة ANEI لحجز أول موعد."
            : "Retrouvez un accompagnant scolaire ou un spécialiste dans les annuaires ANEI pour réserver une séance."
        }
        action={{
          label: ar ? "تصفح دليل المرافقين" : "Consulter l'annuaire AVS",
          href: `/${locale}/avs`,
        }}
        secondaryAction={{
          label: ar ? "دليل الأخصائيين" : "Annuaire des spécialistes",
          href: `/${locale}/specialistes`,
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      {payError ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">
          {payError}
        </div>
      ) : null}
      <nav aria-label={ar ? "أدلة المواعيد" : "Annuaires de rendez-vous"} className="flex flex-wrap gap-3">
        <Link className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold" href={`/${locale}/avs`}>
          {ar ? "دليل المرافقين" : "Annuaire AVS"}
        </Link>
        <Link className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold" href={`/${locale}/specialistes`}>
          {ar ? "دليل الأخصائيين" : "Annuaire des spécialistes"}
        </Link>
      </nav>

      {/* BOOKINGS LIST */}
      <div className="space-y-4">
        {bookings.map((b) => {
          const payStatus = b.paymentStatus;
          const isPaidEscrow =
            payStatus === "HELD_IN_ESCROW" ||
            payStatus === "RELEASED_TO_AVS" ||
            payStatus === "RELEASED_TO_PRACTITIONER" ||
            payStatus === "PAID";
          const isRefunded = payStatus === "REFUNDED_TO_PARENT";
          const isPartialRefund = payStatus === "PARTIALLY_REFUNDED";
          const isRefundPending = payStatus === "REFUND_PENDING";
          const isExpiredTimeout = b.status === "CANCELLED" && b.cancellationReason === "PAYMENT_TIMEOUT";
          const isNoShow = b.status === "COMPLETED" && b.cancellationReason === "NO_SHOW";
          const isCancelledByPractitioner = b.status === "CANCELLED" && b.cancelledByRole === "PRACTITIONER";
          const isAwaitingPayment = b.status === "AWAITING_PAYMENT";
          const canPayOnline =
            payStatus === "PENDING_PAYMENT" && b.status !== "DECLINED" && b.status !== "CANCELLED";
          const canCancel =
            b.status === "AWAITING_PAYMENT" ||
            b.status === "AWAITING_PRACTITIONER_CONFIRMATION" ||
            b.status === "PENDING" ||
            b.status === "CONFIRMED";
          const refundText =
            b.refundAmountMillimes !== null && b.refundAmountMillimes > 0
              ? formatAccessiblePrice(b.refundAmountMillimes, locale)
              : null;

          return (
            <article
              key={b.id}
              data-testid={`learner-booking-${b.id}`}
              className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-[#082D55]/30 hover:shadow-md sm:p-6"
            >
              {/* TOP STATUS ROW */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                {/* ESCROW BADGE */}
                <div className="flex flex-wrap items-center gap-2">
                  {isPaidEscrow && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                      {ar ? "مدفوع ومؤمّن" : "Payé · fonds sécurisés"}
                    </span>
                  )}
                  {isRefundPending && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                      {ar
                        ? `جارٍ استرداد المبلغ${refundText ? ` (${refundText})` : ""}`
                        : `Remboursement en cours${refundText ? ` (${refundText})` : ""}`}
                    </span>
                  )}
                  {(isRefunded || isPartialRefund) && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                      {isPartialRefund
                        ? ar
                          ? `استرداد جزئي${refundText ? ` (${refundText})` : ""}`
                          : `Remboursement partiel${refundText ? ` (${refundText})` : ""}`
                        : ar
                          ? `تم الاسترداد${refundText ? ` (${refundText})` : ""}`
                          : `Remboursé${refundText ? ` (${refundText})` : ""}`}
                    </span>
                  )}
                  {payStatus === "PENDING_PAYMENT" && !isExpiredTimeout && (
                    <span>{ar ? "الدفع قيد الانتظار" : "Paiement en attente"}</span>
                  )}
                  {payStatus === "PAY_ON_SITE" && (
                    <span>
                      {b.directoryType === "AVS"
                        ? ar
                          ? "طلب موعد AVS"
                          : "Demande directe (AVS)"
                        : ar
                          ? "الدفع في العيادة"
                          : "Paiement au cabinet"}
                    </span>
                  )}
                  {b.paymentReference && (
                    <span className="font-mono text-xs font-semibold text-slate-500">
                      {ar ? "مرجع" : "Réf."} <bdi dir="ltr">{b.paymentReference}</bdi>
                    </span>
                  )}
                </div>

                {/* RDV STATUS */}
                <div>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold ${
                      b.status === "CONFIRMED"
                        ? "bg-emerald-100 text-emerald-900 border border-emerald-300"
                        : b.status === "DECLINED" || isExpiredTimeout || b.status === "CANCELLED" || isNoShow
                        ? "bg-rose-100 text-rose-900 border border-rose-300"
                        : b.status === "COMPLETED"
                        ? "bg-blue-100 text-blue-900 border border-blue-300"
                        : "bg-amber-100 text-amber-900 border border-amber-300"
                    }`}
                  >
                    {isAwaitingPayment
                      ? ar ? "في انتظار الدفع" : "En attente de paiement"
                      : (b.status === "PENDING" || b.status === "AWAITING_PRACTITIONER_CONFIRMATION")
                      ? ar ? "قيد انتظار تأكيد المرافق" : "En attente de confirmation"
                      : b.status === "CONFIRMED"
                      ? ar ? "موعد مؤكد" : "Rendez-vous confirmé"
                      : isNoShow
                      ? ar ? "تم تسجيل الغياب" : "Absence signalée (no-show)"
                      : b.status === "COMPLETED"
                      ? ar ? "جلسة مكتملة" : "Séance complétée"
                      : isExpiredTimeout
                      ? ar ? "منتهي الصلاحية، غير مدفوع" : "Expiré, non payé"
                      : isCancelledByPractitioner
                      ? ar ? "ملغى من طرف المختص" : "Annulé par le praticien"
                      : ar ? "موعد ملغى" : "Rendez-vous annulé"}
                  </span>
                </div>
              </div>

              {/* CARD MAIN CONTENT GRID */}
              <div className="grid grid-cols-1 gap-6 pt-4 md:grid-cols-3">
                {/* COL 1: AVS PROFILE */}
                <div className="flex items-start gap-3">
                  <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
                    {b.avsAvatarUrl ? (
                      <Image
                        src={b.avsAvatarUrl}
                        alt={b.avsName}
                        fill
                        className="object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center font-sans text-lg font-bold text-[#082D55]">
                        {getInitials(b.avsName, locale)}
                      </div>
                    )}
                  </div>
                  <div>
                    <h4 className="font-bold text-[#082D55] text-base leading-snug">
                      {b.avsName}
                    </h4>
                    <p className="text-xs font-medium text-[#a9752f]">
                      {ar ? b.avsSpecialtyAr : b.avsSpecialtyFr}
                    </p>
                    <p className="mt-1 flex items-center gap-1 text-xs text-slate-500">
                      <MapPin size={12} />
                      <span>{ar ? b.avsCityAr : b.avsCityFr}</span>
                    </p>
                    {b.avsSlug && (
                      <Link
                        href={`/${locale}/${b.directoryType === "SPECIALIST" ? "specialistes" : "avs"}/${b.avsSlug}`}
                        className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-[#082D55] hover:underline"
                      >
                        <span>{ar ? "عرض الملف التعريفي" : "Voir profil complet"}</span>
                        <ExternalLink size={11} />
                      </Link>
                    )}
                  </div>
                </div>

                {/* COL 2: APPOINTMENT TIME & FORMAT */}
                <div className="space-y-2 rounded-2xl bg-slate-50/70 p-3.5 text-xs text-slate-700">
                  <div className="flex items-center gap-2 font-semibold text-[#082D55]">
                    <Calendar size={15} className="text-[#a9752f]" />
                    <span>{b.requestedDate}</span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-600">
                    <Clock size={15} className="text-[#a9752f]" />
                    <span>{b.requestedTimeSlot}</span>
                  </div>
                  <div className="pt-1">
                    <span className="inline-block rounded-md bg-white px-2 py-0.5 font-bold text-slate-800 shadow-2xs border border-slate-200">
                      {b.meetingType === "ONLINE" || b.meetingType === "ONLINE_VISIO" ? ar ? "عن بعد" : "En ligne" : ar ? "حضوري" : "En personne"}
                    </span>
                  </div>
                </div>

                {/* COL 3: CHILD & EDUCATIONAL NEED */}
                <div className="space-y-1.5 text-xs">
                  <div className="font-bold text-[#082D55]">
                    {ar ? "بيانات التلميذ والمتابعة:" : "Élève & Besoins :"}
                  </div>
                  <div className="font-semibold text-slate-800">
                    {b.childName} {b.childAge ? `(${b.childAge} ans)` : ""}
                  </div>
                  {b.schoolName && (
                    <div className="text-slate-500">
                      {ar ? `المدرسة: ${b.schoolName}` : `Établissement : ${b.schoolName}`}
                    </div>
                  )}
                  {b.interventionDomain && (
                    <div className="inline-block rounded-md bg-[#082D55]/5 px-2 py-0.5 font-semibold text-[#082D55] text-[11px]">
                      {b.interventionDomain}
                    </div>
                  )}
                  {b.needDescription && (
                    <p className="text-[11px] text-slate-600 italic line-clamp-2" title={b.needDescription}>
                      &ldquo;{b.needDescription}&rdquo;
                    </p>
                  )}
                </div>
              </div>

              {/* CARD FOOTER WITH ACTION BUTTONS */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs">
                <div className="flex items-center gap-4 text-slate-600">
                  <span>
                    {ar ? "أتعاب الجلسة" : "Honoraires"}{" "}
                    <strong className="text-slate-900">{formatAccessiblePrice(b.avsPayoutMillimes, locale)}</strong>
                  </span>
                  {b.platformFeeMillimes > 0 && (
                    <>
                      <span>•</span>
                      <span>
                        {ar ? "رسوم المنصة" : "Frais de plateforme"}{" "}
                        <strong className="text-slate-900">{formatAccessiblePrice(b.platformFeeMillimes, locale)}</strong>
                      </span>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canPayOnline && (
                    <button
                      type="button"
                      disabled={payingBookingId === b.id}
                      onClick={() => handlePayBooking(b.id)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-primary)] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#0044A8] disabled:opacity-50 transition shadow-xs"
                    >
                      <ShieldCheck size={14} />
                      <span>
                        {payingBookingId === b.id
                          ? ar
                            ? "جارٍ التحويل…"
                            : "Redirection…"
                          : ar
                          ? `الدفع عبر ClicToPay (${formatAccessiblePrice(b.amountMillimes, locale)})`
                          : `Payer via ClicToPay (${formatAccessiblePrice(b.amountMillimes, locale)})`}
                      </span>
                    </button>
                  )}

                  {b.avsPhone && (
                    <a
                      href={`tel:${b.avsPhone}`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#082D55] hover:text-[#082D55] transition shadow-2xs"
                    >
                      <Phone size={13} />
                      <span>{ar ? "الاتصال بالمرافق" : "Contacter l'AVS"}</span>
                    </a>
                  )}

                  {/* HELP / SUPPORT BUTTON */}
                  <button
                    type="button"
                    onClick={() => setSelectedBookingForHelp(b)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-[#082D55] bg-[#082D55]/5 px-3.5 py-2 text-xs font-bold text-[#082D55] hover:bg-[#082D55] hover:text-white transition shadow-2xs"
                  >
                    <HelpCircle size={14} />
                    <span>{ar ? "مساعدة / دعم ANEI" : "Besoin d'aide / Support ANEI"}</span>
                  </button>

                  {canCancel && (
                    <button
                      type="button"
                      data-testid={`learner-booking-cancel-${b.id}`}
                      onClick={() => openCancelDialog(b)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-800 hover:bg-rose-600 hover:text-white transition shadow-2xs"
                    >
                      <X size={14} />
                      <span>{ar ? "إلغاء الموعد" : "Annuler le rendez-vous"}</span>
                    </button>
                  )}
                </div>
              </div>
              {b.status === "CANCELLED" && b.practitionerNotes && (
                <div className="mt-3 rounded-2xl border border-rose-200 bg-rose-50/70 px-4 py-2.5 text-xs text-rose-900">
                  <strong>{ar ? "سبب الإلغاء:" : "Motif d'annulation :"}</strong> {b.practitionerNotes}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {/* SUPPORT ASSISTANCE MODAL */}
      {selectedBookingForHelp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-lg w-full border border-slate-200 shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#082D55]/10 text-[#082D55]">
                  <HelpCircle size={20} />
                </div>
                <div>
                  <h3 className="font-bold text-base text-[#082D55]">
                    {ar ? "المساعدة بشأن الموعد" : "Assistance pour ce rendez-vous"}
                  </h3>
                  <p className="text-[11px] text-slate-500 font-mono">
                    Réf: {selectedBookingForHelp.paymentReference || selectedBookingForHelp.id}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedBookingForHelp(null)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-md transition-colors flex items-center justify-center"
                aria-label={ar ? "إغلاق" : "Fermer"}
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-700">
              <div className="rounded-2xl bg-slate-50 p-3.5 space-y-1">
                <div className="font-semibold text-slate-900">
                  {ar ? "تفاصيل الموعد:" : "Récapitulatif séance :"}
                </div>
                <div>{ar ? "المرافق:" : "Accompagnant :"} <strong>{selectedBookingForHelp.avsName}</strong></div>
                <div>{ar ? "التاريخ:" : "Date :"} <strong>{selectedBookingForHelp.requestedDate} ({selectedBookingForHelp.requestedTimeSlot})</strong></div>
                <div>{ar ? "التلميذ:" : "Élève :"} <strong>{selectedBookingForHelp.childName}</strong></div>
              </div>

              <div className="space-y-2">
                <div className="font-bold text-[#082D55] text-xs">
                  {ar ? "قنوات الدعم المباشر:" : "Assistance directe ANEI :"}
                </div>
                <div className="flex flex-col gap-2">
                  <a
                    href="tel:+21671888200"
                    className="flex items-center justify-between rounded-xl border border-slate-200 p-2.5 hover:bg-slate-50 transition font-medium"
                  >
                    <span className="flex items-center gap-2">
                      <Phone size={14} className="text-[#082D55]" />
                      <span>{ar ? "خلية الطوارئ والمرافقة" : "Ligne prioritaire familles"}</span>
                    </span>
                    <strong className="text-[#082D55] font-mono">+216 71 888 200</strong>
                  </a>

                  <Link
                    href={`/${locale}/contact?motif=rdv_avs&ref=${selectedBookingForHelp.paymentReference || selectedBookingForHelp.id}`}
                    onClick={() => setSelectedBookingForHelp(null)}
                    className="flex items-center justify-center gap-2 rounded-xl bg-[#082D55] text-white py-2.5 font-bold hover:bg-[#0A3D74] transition"
                  >
                    <span>{ar ? "فتح تذكرة دعم رسمي لهذا الموعد" : "Ouvrir une réclamation / demande formelle"}</span>
                    <ExternalLink size={14} />
                  </Link>
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedBookingForHelp(null)}
                className="px-4 py-2 rounded-full text-xs font-semibold text-slate-600 hover:bg-slate-100 transition"
              >
                {ar ? "إغلاق" : "Fermer"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CANCEL BOOKING PREVIEW MODAL */}
      {cancelTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="learner-cancel-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
        >
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-lg w-full border border-slate-200 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-700 border border-rose-200">
                  <AlertTriangle size={20} />
                </div>
                <div>
                  <h3 id="learner-cancel-modal-title" className="font-bold text-base text-[#0B172A]">
                    {ar ? "تأكيد إلغاء الموعد" : "Confirmer l'annulation du rendez-vous"}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {cancelTarget.avsName} · <bdi dir="ltr">{cancelTarget.requestedDate} · {cancelTarget.requestedTimeSlot}</bdi>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition"
                aria-label={ar ? "إغلاق" : "Fermer"}
              >
                <X size={18} />
              </button>
            </div>

            {cancelLoadingPreview ? (
              <div className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-600">
                {ar ? "جارٍ احتساب تفاصيل الاسترداد…" : "Calcul des conditions d'annulation…"}
              </div>
            ) : cancelPreview && cancelPreview.outcome.allowed ? (
              <div className="space-y-4">
                <div
                  data-testid="cancel-preview-summary"
                  className={`rounded-2xl border p-4 text-sm space-y-1.5 ${
                    cancelPreview.outcome.isFreeCancellation
                      ? "bg-emerald-50 border-emerald-200 text-emerald-950"
                      : "bg-amber-50 border-amber-200 text-amber-950"
                  }`}
                >
                  {cancelPreview.outcome.isUnpaidHold ? (
                    <p className="font-semibold m-0">
                      {ar
                        ? "طلب غير مدفوع: سيتم تحرير الموعد دون أي اقتطاع."
                        : "Demande non payée : le créneau sera libéré sans aucun prélèvement."}
                    </p>
                  ) : cancelPreview.outcome.isPayOnSite ? (
                    <p className="font-semibold m-0">
                      {ar
                        ? "إلغاء مجاني (دفع عند الجلسة — لم يتم خصم أي مبلغ إلكترونياً)."
                        : "Annulation sans frais (aucun prélèvement en ligne n'a été effectué)."}
                    </p>
                  ) : cancelPreview.outcome.isFreeCancellation ? (
                    <>
                      <p className="font-bold m-0">
                        {ar ? "إلغاء مجاني (استرداد 100٪)" : "Annulation gratuite (remboursement à 100 %)"}
                      </p>
                      <p className="text-xs m-0">
                        {ar
                          ? `سيتم استرداد ${formatAccessiblePrice(cancelPreview.outcome.refundAmountMillimes ?? 0, locale)} تلقائياً.`
                          : `Vous serez remboursé(e) de ${formatAccessiblePrice(cancelPreview.outcome.refundAmountMillimes ?? 0, locale)} automatiquement.`}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="font-bold m-0">
                        {ar
                          ? "إلغاء متأخر (أقل من 24 ساعة قبل الموعد المؤكد)"
                          : "Annulation tardive (moins de 24h avant le rendez-vous confirmé)"}
                      </p>
                      <p className="text-xs m-0">
                        {ar
                          ? `سيتم استرداد ${formatAccessiblePrice(cancelPreview.outcome.refundAmountMillimes ?? 0, locale)} فقط (50٪) والاحتفاظ بـ 50٪ لتعويض الموعد.`
                          : `Remboursement de ${formatAccessiblePrice(cancelPreview.outcome.refundAmountMillimes ?? 0, locale)} (50 %) ; 50 % restent conservés.`}
                      </p>
                    </>
                  )}
                </div>

                <div>
                  <label htmlFor="learner-cancel-reason" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {ar ? "سبب الإلغاء (اختياري)" : "Motif d'annulation (optionnel)"}
                  </label>
                  <textarea
                    id="learner-cancel-reason"
                    rows={2}
                    maxLength={500}
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder={ar ? "مثال: تغيير في الجدول…" : "Ex. : empêchement imprévu…"}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#2559D6] focus:outline-none"
                  />
                </div>
              </div>
            ) : cancelPreview && !cancelPreview.outcome.allowed ? (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
                {ar
                  ? "لا يمكن إلغاء هذا الموعد بعد وقت بدايته المحدد."
                  : "Ce rendez-vous ne peut plus être annulé après son heure de début."}
              </div>
            ) : null}

            {cancelError && (
              <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800 m-0">
                {cancelError}
              </p>
            )}

            <div className="flex flex-wrap justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="min-h-[44px] rounded-full border border-slate-300 bg-white px-5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
              >
                {ar ? "الاحتفاظ بالموعد" : "Conserver le rendez-vous"}
              </button>
              {cancelPreview?.outcome.allowed && (
                <button
                  type="button"
                  data-testid="confirm-cancel-booking-btn"
                  disabled={cancelSubmitting || cancelLoadingPreview}
                  onClick={handleConfirmCancel}
                  className="min-h-[44px] rounded-full bg-rose-700 px-5 py-2 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50 transition"
                >
                  {cancelSubmitting
                    ? ar
                      ? "جارٍ الإلغاء…"
                      : "Annulation en cours…"
                    : ar
                      ? "تأكيد الإلغاء"
                      : "Confirmer l'annulation"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
