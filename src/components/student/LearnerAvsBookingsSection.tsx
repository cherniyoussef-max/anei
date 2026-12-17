"use client";

import { useState } from "react";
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
} from "lucide-react";
import type { Locale } from "@/types";
import type { getLearnerAvsBookings } from "@/server/queries/account";
import { formatAccessiblePrice, getInitials } from "@/lib/formatters";
import { EmptyState } from "@/components/ui/EmptyState";

export type LearnerAvsBookingItem = Awaited<ReturnType<typeof getLearnerAvsBookings>>[number];

export function LearnerAvsBookingsSection({
  locale,
  bookings,
}: {
  locale: Locale;
  bookings: LearnerAvsBookingItem[];
}) {
  const ar = locale === "ar";
  const [selectedBookingForHelp, setSelectedBookingForHelp] = useState<LearnerAvsBookingItem | null>(null);
  const [payingBookingId, setPayingBookingId] = useState<string | null>(null);
  const [payError, setPayError] = useState<string | null>(null);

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
          const isPaidEscrow = payStatus === "HELD_IN_ESCROW" || payStatus === "RELEASED_TO_AVS";
          const isRefunded = payStatus === "REFUNDED_TO_PARENT";
          const isRefundPending = payStatus === "REFUND_PENDING";
          const isExpiredTimeout = b.status === "CANCELLED" && b.cancellationReason === "PAYMENT_TIMEOUT";
          const isAwaitingPayment = b.status === "AWAITING_PAYMENT";
          const canPayOnline =
            payStatus === "PENDING_PAYMENT" && b.status !== "DECLINED" && b.status !== "CANCELLED";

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
                      {ar ? "جارٍ استرداد المبلغ" : "Remboursement en cours"}
                    </span>
                  )}
                  {isRefunded && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                      {ar ? "تم الاسترداد" : "Remboursé"}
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
                        : b.status === "DECLINED" || isExpiredTimeout || b.status === "CANCELLED"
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
                      : b.status === "COMPLETED"
                      ? ar ? "جلسة مكتملة" : "Séance complétée"
                      : isExpiredTimeout
                      ? ar ? "منتهي الصلاحية، غير مدفوع" : "Expiré, non payé"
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
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#0056D2] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#0044A8] disabled:opacity-50 transition shadow-xs"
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
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#082D55] bg-[#082D55]/5 px-3.5 py-1.5 text-xs font-bold text-[#082D55] hover:bg-[#082D55] hover:text-white transition shadow-2xs"
                  >
                    <HelpCircle size={14} />
                    <span>{ar ? "مساعدة / دعم ANEI" : "Besoin d'aide / Support ANEI"}</span>
                  </button>
                </div>
              </div>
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
    </div>
  );
}
