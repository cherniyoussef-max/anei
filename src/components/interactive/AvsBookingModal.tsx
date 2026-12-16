"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import type { Locale } from "@/types";
import { formatDate, formatMillimes } from "@/lib/i18n";
import { useSession } from "@/lib/auth-client";

export type AvsBookingModalProps = {
  locale: Locale;
  avs: {
    id: string;
    name: string;
    specialty: string;
    city: string;
    governorate?: string;
    hourlyRateTnd?: number;
    initials: string;
    domains?: string[];
  };
  initialDate?: string;
  initialTimeSlot?: string;
  initialMeetingType?: "IN_PERSON" | "ONLINE" | "HOME";
  lockSelection?: boolean;
  specialistRateMillimes?: number;
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
};

const COMMON_SLOTS = [
  "08:30 - 09:30",
  "09:30 - 10:30",
  "10:30 - 11:30",
  "11:30 - 12:30",
  "14:00 - 15:00",
  "15:00 - 16:00",
  "16:00 - 17:00",
  "17:00 - 18:00",
];

export function AvsBookingModal({
  locale,
  avs,
  initialDate,
  initialTimeSlot,
  initialMeetingType,
  lockSelection = false,
  specialistRateMillimes,
  isOpen,
  onClose,
  onSuccess,
}: AvsBookingModalProps) {
  const ar = locale === "ar";
  const { data: sessionData, isPending: isSessionPending } = useSession();
  const user = sessionData?.user;

  // Calculate upcoming 7 days
  const today = new Date();
  const nextDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(today.getDate() + i + 1);
    const iso = d.toISOString().split("T")[0];
    const dayLabel = d.toLocaleDateString(ar ? "ar-TN" : "fr-TN", { weekday: "short" });
    const dateLabel = d.toLocaleDateString(ar ? "ar-TN" : "fr-TN", { day: "numeric", month: "short" });
    return { iso, dayLabel, dateLabel };
  });

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [selectedDate, setSelectedDate] = useState<string>(initialDate || nextDays[0].iso);
  const [selectedSlot, setSelectedSlot] = useState<string>(initialTimeSlot || COMMON_SLOTS[1]);
  const [meetingType, setMeetingType] = useState<"IN_PERSON" | "ONLINE" | "HOME">(initialMeetingType || "IN_PERSON");

  // Sync props when reopened with new initial date/slot (without useEffect)
  const [prevInitialDate, setPrevInitialDate] = useState(initialDate);
  const [prevInitialSlot, setPrevInitialSlot] = useState(initialTimeSlot);
  const [prevInitialMeetingType, setPrevInitialMeetingType] = useState(initialMeetingType);

  if (initialDate !== prevInitialDate) {
    setPrevInitialDate(initialDate);
    setSelectedDate(initialDate || nextDays[0].iso);
  }
  if (initialTimeSlot !== prevInitialSlot) {
    setPrevInitialSlot(initialTimeSlot);
    setSelectedSlot(initialTimeSlot || COMMON_SLOTS[1]);
  }
  if (initialMeetingType !== prevInitialMeetingType) {
    setPrevInitialMeetingType(initialMeetingType);
    setMeetingType(initialMeetingType || "IN_PERSON");
  }

  const [childName, setChildName] = useState("");
  const [childAge, setChildAge] = useState("7");
  const [schoolName, setSchoolName] = useState("");
  const [interventionDomain, setInterventionDomain] = useState(avs.domains?.[0] || "");
  const [needDescription, setNeedDescription] = useState("");
  const [parentName, setParentName] = useState<string | null>(null);
  const [parentPhone, setParentPhone] = useState<string | null>(null);
  const [parentLocation, setParentLocation] = useState<string | null>(null);
  const [notes, setNotes] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [confirmedBookingId, setConfirmedBookingId] = useState("");
  const [confirmedPayOnSite, setConfirmedPayOnSite] = useState(false);
  const [isPaying, setIsPaying] = useState(false);
  const [payError, setPayError] = useState("");

  const uPhone = (user as { phone?: string | null })?.phone;
  const uCity = (user as { city?: string | null })?.city;

  const effectiveParentName = parentName !== null ? parentName : (user?.name || "");
  const effectiveParentEmail = user?.email ?? "";
  const effectiveParentPhone = parentPhone !== null ? parentPhone : (uPhone || "+216 ");
  const effectiveParentLocation = parentLocation !== null ? parentLocation : (uCity || "");

  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    return () => {
      dialog.close();
      openerRef.current?.focus();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const isSpecialist = specialistRateMillimes !== undefined;
  const paysOnSite = meetingType !== "ONLINE";
  const sessionRateTnd = avs.hourlyRateTnd && avs.hourlyRateTnd > 0 ? avs.hourlyRateTnd : 35;
  const baseMillimes = specialistRateMillimes ?? sessionRateTnd * 1000;
  const feeMillimes = paysOnSite ? 0 : isSpecialist ? Math.round(baseMillimes * 0.15) : Math.round(baseMillimes * 0.1);
  const amountText = formatMillimes(baseMillimes + feeMillimes, locale);

  async function handleStartClicToPay() {
    if (!confirmedBookingId) return;
    setIsPaying(true);
    setPayError("");
    try {
      const res = await fetch("/api/payments/create", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ itemType: "booking", itemId: confirmedBookingId, locale }),
      });
      const body = (await res.json().catch(() => ({}))) as { checkoutUrl?: string; error?: string };
      if (!res.ok || !body.checkoutUrl) {
        setPayError(
          ar
            ? "تعذر فتح صفحة الدفع. يمكنك المتابعة من مساحة مواعيدي."
            : "Impossible d'ouvrir la page de paiement. Vous pouvez payer depuis « Mes rendez-vous ».",
        );
        setIsPaying(false);
        return;
      }
      location.assign(body.checkoutUrl);
    } catch {
      setPayError(ar ? "تعذر الاتصال ببوابة الدفع." : "Impossible de contacter la passerelle de paiement.");
      setIsPaying(false);
    }
  }

  async function handlePaymentAndSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!childName || !needDescription || !effectiveParentPhone) {
      setErrorMessage(
        ar ? "يرجى ملء جميع الحقول المطلوبة." : "Veuillez renseigner tous les champs obligatoires."
      );
      return;
    }

    setIsSubmitting(true);
    setErrorMessage("");

    try {
      const res = await fetch("/api/avs/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          avsProfileId: avs.id,
          parentName: effectiveParentName || "Parent",
          parentPhone: effectiveParentPhone,
          parentLocation: effectiveParentLocation || undefined,
          childName,
          childAge: Number(childAge) || 7,
          schoolName,
          needDescription,
          interventionDomain,
          requestedDate: selectedDate,
          requestedTimeSlot: selectedSlot,
          meetingType,
          notes,
          paymentMethod: paysOnSite ? "PAY_ON_SITE" : "CLICTOPAY",
          locale,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (data.error === "AUTH_REQUIRED") {
          throw new Error(
            ar
              ? "سجّل الدخول لإرسال طلب الموعد."
              : "Connectez-vous pour envoyer votre demande de rendez-vous."
          );
        }
        if (data.error === "PRACTITIONER_UNAVAILABLE") {
          setErrorMessage(ar ? "هذا الممارس لا يستقبل طلبات المواعيد حاليًا." : "Ce praticien ne reçoit pas de demandes de rendez-vous pour le moment.");
          return;
        }
        if (data.error === "SLOT_UNAVAILABLE" || data.error === "SLOT_ALREADY_BOOKED") {
          throw new Error(ar ? "هذا الموعد غير متاح. اختر توقيتًا آخر." : "Ce créneau n’est pas disponible. Choisissez un autre horaire.");
        }
        throw new Error(data.error || "Erreur lors de la réservation");
      }

      setConfirmedBookingId(data.booking.id);
      setConfirmedPayOnSite(paysOnSite);
      setStep(4);
      if (onSuccess) onSuccess();
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : ar
          ? "حدث خطأ أثناء إتمام العملية. يرجى المحاولة ثانية."
          : "Une erreur est survenue lors de l'enregistrement de votre demande."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  // Auth gate if user is not logged in
  const isUnauthenticated = !isSessionPending && !user;

  return (
    <dialog
      ref={dialogRef}
      className="avs-booking-modal fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-2xl rounded-2xl border-0 bg-transparent p-0 backdrop:bg-slate-950/65"
      aria-labelledby="booking-modal-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!isSubmitting) onClose();
      }}
    >
      <div className="relative w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200/80 overflow-hidden text-slate-800 max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="bg-[#1B3A5C] text-white px-4 sm:px-6 py-4 flex items-center justify-between gap-2 border-b border-white/10 flex-none">
          <div className="flex min-w-0 items-center gap-3">
            <div className="w-11 h-11 shrink-0 rounded-full bg-white/15 flex items-center justify-center font-bold text-white border border-white/20">
              {avs.initials}
            </div>
            <div>
              <div className="text-xs uppercase tracking-wider text-blue-100 font-semibold flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-blue-200" />
                <span>{isSpecialist ? ar ? "موعد مع أخصائي" : "Rendez-vous spécialiste" : ar ? "طلب موعد مرافقة" : "Rendez-vous AVS & Tiers de Confiance ANEI"}</span>
              </div>
              <h2 id="booking-modal-title" className="text-lg font-bold break-words !text-white">
                <bdi>{avs.name}</bdi>
              </h2>
              <div className="text-sm text-blue-100 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>{avs.specialty}</span>
                <span>•</span>
                <span>{avs.city}</span>
                <span>•</span>
                <span className="text-white font-semibold"><bdi>{formatMillimes(baseMillimes, locale)}</bdi> {ar ? "للجلسة" : "/ séance"}</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="min-h-11 min-w-11 shrink-0 p-2 rounded-lg text-white/90 hover:text-white hover:bg-white/10 transition-colors"
            aria-label={ar ? "إغلاق" : "Fermer"}
          >
            <Icon name="close" size={20} />
          </button>
        </div>

        {/* Auth Gate Screen */}
        {isSessionPending ? (
          <p className="p-6 text-sm" role="status">{ar ? "جارٍ التحقق من تسجيل الدخول…" : "Vérification de la connexion…"}</p>
        ) : isUnauthenticated ? (
          <div className="p-5 sm:p-8 text-center space-y-5 overflow-y-auto">
            <div className="w-12 h-12 bg-[#F0F6FF] text-[#1B3A5C] rounded-xl mx-auto flex items-center justify-center">
              <Icon name="shield" size={24} aria-hidden="true" />
            </div>
            <div className="max-w-md mx-auto space-y-2">
              <h3 className="text-xl font-bold text-[#0F172A]">
                {ar ? "يرجى تسجيل الدخول أو إنشاء حساب" : "Connexion obligatoire pour réserver"}
              </h3>
              <p className="text-sm text-slate-700 leading-relaxed">
                {ar
                  ? "سجّل الدخول إلى حسابك لمتابعة طلب الموعد وإدارته من مساحتك."
                  : "Connectez-vous à votre compte pour poursuivre la demande et gérer vos rendez-vous depuis votre espace."}
              </p>
            </div>
            {lockSelection && (
              <div className="anei-avs-modal-selection">
                <p>{formatDate(selectedDate, locale)} · <bdi dir="ltr">{selectedSlot}</bdi></p>
                <p>{meetingType === "ONLINE" ? ar ? "عن بعد" : "En ligne" : ar ? "حضوري" : "Sur place"}</p>
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <Link
                href={`/${locale}/login?redirect=${encodeURIComponent(typeof window !== "undefined" ? window.location.pathname : `/${locale}/avs`)}`}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-[#1B3A5C] hover:bg-[#24476E] text-white px-6 py-3 rounded-xl text-sm font-bold shadow-xs transition-all"
              >
                <Icon name="user" size={16} />
                <span>{ar ? "تسجيل الدخول" : "Se connecter"}</span>
              </Link>
              <Link
                href={`/${locale}/register?redirect=${encodeURIComponent(typeof window !== "undefined" ? window.location.pathname : `/${locale}/avs`)}`}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 border border-[#1B3A5C] bg-white hover:bg-[#F0F6FF] text-[#1B3A5C] px-6 py-3 rounded-xl text-sm font-bold shadow-xs transition-all"
              >
                <span>{ar ? "إنشاء حساب جديد" : "Créer un compte"}</span>
              </Link>
            </div>
          </div>
        ) : (
          <>
            {/* Stepper Progress */}
            {step < 4 && (
              <ol className="grid shrink-0 grid-cols-3 gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3 text-sm sm:px-6" aria-label={ar ? "مراحل الحجز" : "Étapes de réservation"}>
                {(ar ? ["الموعد", "التلميذ", "الدفع"] : ["Créneau", "Élève", "Paiement"]).map((label, index) => (
                  <li key={label} aria-current={step === index + 1 ? "step" : undefined} className="flex flex-wrap items-center gap-1.5 text-slate-600 aria-[current=step]:font-bold aria-[current=step]:text-[#1B3A5C]">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-slate-200 text-xs" aria-hidden="true">{index + 1}</span>{label}
                  </li>
                ))}
              </ol>
            )}

            {/* Content Body */}
            <div className="p-6 overflow-y-auto flex-1">
              {errorMessage && (
                <div role="alert" className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-center gap-2">
                  <Icon name="shield" size={16} />
                  <span>{errorMessage}</span>
                </div>
              )}

              {/* STEP 1: Date, slot & format */}
              {step === 1 && lockSelection && (
                <section className="anei-avs-modal-selection">
                  <h3>{ar ? "راجع الموعد المختار" : "Vérifiez le créneau choisi"}</h3>
                  <p>{formatDate(selectedDate, locale)} · <bdi dir="ltr">{selectedSlot}</bdi></p>
                  <p>{meetingType === "ONLINE" ? ar ? "عن بعد" : "En ligne" : ar ? "حضوري" : "Sur place"}</p>
                  <button type="button" onClick={onClose}>{ar ? "تعديل الموعد" : "Modifier le créneau"}</button>
                </section>
              )}
              {step === 1 && !lockSelection && (
                <div className="space-y-6">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                      {ar ? "1. اختر اليوم المناسب" : "1. Choisissez le jour"}
                    </label>
                    <div className="grid grid-cols-3 sm:grid-cols-7 gap-2">
                      {nextDays.map((d) => {
                        const isSel = d.iso === selectedDate;
                        return (
                          <button
                            key={d.iso}
                            type="button"
                            onClick={() => setSelectedDate(d.iso)}
                            className={`p-2.5 rounded-xl border text-center transition-all ${
                              isSel
                                ? "bg-[#1B3A5C] border-[#1B3A5C] text-white shadow-xs font-bold"
                                : "bg-white border-slate-200 hover:border-slate-300 text-slate-700"
                            }`}
                          >
                            <div className="text-[11px] uppercase opacity-80">{d.dayLabel}</div>
                            <div className="text-sm font-bold mt-0.5">{d.dateLabel.split(" ")[0]}</div>
                            <div className="text-[10px] opacity-75">{d.dateLabel.split(" ")[1]}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                      {ar ? "2. التوقيت المتاح" : "2. Créneau horaire"}
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {COMMON_SLOTS.map((slot) => {
                        const isSel = slot === selectedSlot;
                        return (
                          <button
                            key={slot}
                            type="button"
                            onClick={() => setSelectedSlot(slot)}
                            className={`py-2 px-3 rounded-lg border text-xs font-semibold text-center transition-all ${
                              isSel
                                ? "bg-[#1B3A5C] border-[#1B3A5C] text-white shadow-xs"
                                : "bg-white border-slate-200 hover:border-slate-300 text-slate-700"
                            }`}
                          >
                            {slot}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                      {ar ? "3. صيغة اللقاء" : "3. Format de la rencontre"}
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: "IN_PERSON", label: ar ? "حضوري بالمكتب" : "En cabinet", icon: "map" as const },
                          { id: "HOME", label: ar ? "في المنزل" : "À domicile", icon: "map" as const },
                          { id: "ONLINE", label: ar ? "عن بعد (فيديو)" : "En ligne", icon: "video" as const },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setMeetingType(t.id)}
                          className={`p-3 rounded-xl border text-xs font-semibold flex flex-col items-center gap-1.5 transition-all ${
                            meetingType === t.id
                              ? "bg-[#F0F6FF] border-[#1B3A5C] text-[#1B3A5C] font-bold shadow-xs"
                              : "bg-white border-slate-200 hover:border-slate-300 text-slate-700"
                          }`}
                        >
                          <Icon name={t.icon} size={18} />
                          <span>{t.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 2: Child info */}
              {step === 2 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="avs-booking-child-name" className="block text-xs font-semibold text-slate-700 mb-1">
                        {ar ? "اسم ولقب التلميذ(ة) *" : "Nom et prénom de l'élève *"}
                      </label>
                      <input
                        type="text"
                        required
                        id="avs-booking-child-name"
                        value={childName}
                        onChange={(e) => setChildName(e.target.value)}
                        placeholder={ar ? "محمد علي" : "Ex: Rayan Ben Salem"}
                        className="w-full text-xs p-2.5 rounded-lg border border-slate-300 focus:outline-none focus:border-[#1B3A5C]"
                      />
                    </div>
                    <div>
                      <label htmlFor="avs-booking-child-age" className="block text-xs font-semibold text-slate-700 mb-1">
                        {ar ? "عمر التلميذ *" : "Âge de l'élève *"}
                      </label>
                      <input
                        type="number"
                        min={3}
                        max={25}
                        required
                        id="avs-booking-child-age"
                        value={childAge}
                        onChange={(e) => setChildAge(e.target.value)}
                        className="w-full text-xs p-2.5 rounded-lg border border-slate-300 focus:outline-none focus:border-[#1B3A5C]"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="avs-booking-school-name" className="block text-xs font-semibold text-slate-700 mb-1">
                      {ar ? "المؤسسة التربوية / المدرسة" : "Établissement scolaire"}
                    </label>
                    <input
                      type="text"
                      id="avs-booking-school-name"
                      value={schoolName}
                      onChange={(e) => setSchoolName(e.target.value)}
                      placeholder={ar ? "المدرسة الابتدائية بالمنزه..." : "Ex: École primaire Hannibal, Tunis"}
                      className="w-full text-xs p-2.5 rounded-lg border border-slate-300 focus:outline-none focus:border-[#1B3A5C]"
                    />
                  </div>

                  <div>
                    <label htmlFor="avs-booking-child-needs" className="block text-xs font-semibold text-slate-700 mb-1">
                      {ar ? "طبيعة الحاجة والاضطراب *" : "Description du besoin / Spécificité *"}
                    </label>
                    <textarea
                      required
                      rows={3}
                      id="avs-booking-child-needs"
                      value={needDescription}
                      onChange={(e) => setNeedDescription(e.target.value)}
                      placeholder={
                        ar
                          ? "مثال: طيف التوحد، صعوبات التعلم (عسر القراءة)، تشتت الانتباه وفرط الحركة..."
                          : "Ex: Trouble du spectre autistique, TDAH, troubles des apprentissages (dyslexie), besoin d'autonomie en classe..."
                      }
                      className="w-full text-xs p-2.5 rounded-lg border border-slate-300 focus:outline-none focus:border-[#1B3A5C]"
                    />
                  </div>

                  <div>
                    <label htmlFor="avs-booking-domain" className="block text-xs font-semibold text-slate-700 mb-1">
                      {ar ? "مجال التدخل الرئيسي" : "Domaine d'intervention"}
                    </label>
                    <select
                      id="avs-booking-domain"
                      value={interventionDomain}
                      onChange={(e) => setInterventionDomain(e.target.value)}
                      className="w-full text-xs p-2.5 rounded-lg border border-slate-300 focus:outline-none focus:border-[#1B3A5C] bg-white text-slate-800"
                    >
                      <option value="">{ar ? "اختر مجال التدخل (اختياري)" : "Sélectionner un domaine (optionnel)"}</option>
                      <option value="TSA">{ar ? "طيف التوحد (TSA)" : "Troubles du spectre de l'autisme (TSA)"}</option>
                      <option value="TDAH">{ar ? "فرط الحركة ونقص الانتباه (TDAH)" : "TDAH & Troubles de l'attention"}</option>
                      <option value="DYS">{ar ? "صعوبات التعلم (DYS)" : "Troubles d'apprentissage (DYS)"}</option>
                      <option value="MOTEUR">{ar ? "إعاقة حركية أو حسية" : "Accompagnement moteur ou sensoriel"}</option>
                      <option value="AUTRE">{ar ? "مرافقة عامة / أخرى" : "Autre accompagnement scolaire"}</option>
                    </select>
                  </div>
                </div>
              )}

              {/* STEP 3: Third-Party Escrow Payment */}
              {step === 3 && (
                <form onSubmit={handlePaymentAndSubmit} className="space-y-5">
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5 text-sm">
                    <p className="font-bold">{paysOnSite ? ar ? "الدفع مباشرة في العيادة" : "Paiement au cabinet" : ar ? "ملخص التكلفة" : "Récapitulatif des frais"}</p>
                    <div className="flex flex-wrap justify-between gap-2"><span>{ar ? "سعر الاستشارة" : "Honoraires"}</span><strong>{formatMillimes(baseMillimes, locale)}</strong></div>
                    {!paysOnSite && (
                      <div className="flex flex-wrap justify-between gap-2">
                        <span>{ar ? "رسوم المنصة" : "Frais de plateforme"} ({isSpecialist ? "15%" : "10%"})</span>
                        <strong>{formatMillimes(feeMillimes, locale)}</strong>
                      </div>
                    )}
                    {!paysOnSite && <p>{ar ? "لا يُخصم أي مبلغ عند إرسال الطلب. يبقى الدفع قيد الانتظار." : "Aucun montant n’est prélevé à l’envoi de la demande. Le paiement reste en attente."}</p>}
                    <div className="flex flex-wrap justify-between gap-2 border-t border-slate-200 pt-2 font-bold">
                      <span>{ar ? "الإجمالي" : "Total"}</span><span>{amountText}</span>
                    </div>
                  </div>

                  {/* Parent Details */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                    <div>
                      <label htmlFor="avs-booking-parent-name" className="block font-semibold text-slate-700 mb-1">
                        {ar ? "ولي الأمر المسجل *" : "Parent titulaire *"}
                      </label>
                      <input
                        type="text"
                        required
                        id="avs-booking-parent-name"
                        value={effectiveParentName}
                        onChange={(e) => setParentName(e.target.value)}
                        className="w-full p-2.5 rounded-lg border border-slate-300 focus:outline-none focus:border-[#1B3A5C] font-medium"
                      />
                    </div>
                    <div>
                      <label htmlFor="avs-booking-parent-email" className="block font-semibold text-slate-700 mb-1">
                        {ar ? "بريد الحساب" : "Adresse du compte"}
                      </label>
                      <input
                        type="email"
                        required
                        id="avs-booking-parent-email"
                        value={effectiveParentEmail}
                        readOnly
                        className="w-full p-2.5 rounded-lg border border-slate-300 focus:outline-none focus:border-[#1B3A5C] font-medium"
                      />
                    </div>
                    <div>
                      <label htmlFor="avs-booking-parent-phone" className="block font-semibold text-slate-700 mb-1">
                        {ar ? "رقم الهاتف للاتصال *" : "Téléphone de contact *"}
                      </label>
                      <input
                        type="tel"
                        required
                        id="avs-booking-parent-phone"
                        value={effectiveParentPhone}
                        onChange={(e) => setParentPhone(e.target.value)}
                        className="w-full p-2.5 rounded-lg border border-slate-300 focus:outline-none focus:border-[#1B3A5C]"
                      />
                    </div>
                    <div>
                      <label htmlFor="avs-booking-parent-location" className="block font-semibold text-slate-700 mb-1">
                        {ar ? "المدينة / المحافظة" : "Ville / Localité"}
                      </label>
                      <input
                        type="text"
                        id="avs-booking-parent-location"
                        value={effectiveParentLocation}
                        onChange={(e) => setParentLocation(e.target.value)}
                        placeholder={ar ? "تونس، أريانة..." : "Ex: Tunis, Ariana..."}
                        className="w-full p-2.5 rounded-lg border border-slate-300 focus:outline-none focus:border-[#1B3A5C]"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="avs-booking-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                      {ar ? "ملاحظات وتوجيهات خاصة (اختياري)" : "Remarques ou précisions pour l'AVS (optionnel)"}
                    </label>
                    <input
                      type="text"
                      id="avs-booking-notes"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={ar ? "أي توجيهات لوجستية أو مواصفات خاصة..." : "Ex: Première prise de contact, documents bilans..."}
                      className="w-full text-xs p-2.5 rounded-lg border border-slate-300 focus:outline-none focus:border-[#1B3A5C]"
                    />
                  </div>

                  {/* Submit Button */}
                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full bg-[#1B3A5C] hover:bg-[#24476E] disabled:opacity-50 text-white py-3.5 px-4 rounded-xl text-sm font-bold shadow-xs transition-all flex items-center justify-center gap-2"
                    >
                      {isSubmitting ? (
                        <span>{ar ? "جارٍ إرسال الطلب…" : "Envoi de la demande…"}</span>
                      ) : (
                        <>
                          <ShieldCheck className="w-4 h-4 text-white shrink-0" />
                          <span>
                            {paysOnSite ? ar ? "إرسال طلب الموعد" : "Envoyer la demande"
                              : ar ? `متابعة الطلب (${amountText})` : `Poursuivre la demande (${amountText})`}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}

              {/* STEP 4: Confirmation & Receipt */}
              {step === 4 && (
                <div className="text-center py-4 space-y-5">
                  <div className="w-16 h-16 bg-emerald-50 text-emerald-600 rounded-full mx-auto flex items-center justify-center font-bold">
                    <Icon name="check" size={32} />
                  </div>
                  <div>
                    <span className="inline-block text-[11px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full mb-2">
                      {ar ? "تم تسجيل الطلب" : "Demande enregistrée"}
                    </span>
                    <h3 className="text-xl font-bold text-[#0F172A]">
                      {ar ? "تم إرسال طلب الموعد" : "Votre demande de rendez-vous a été envoyée"}
                    </h3>
                    <p className="text-xs text-slate-600 mt-1">
                      {ar ? "يمكنك متابعة حالة الموعد من مساحتك." : "Vous pouvez suivre le statut du rendez-vous depuis votre espace."}
                    </p>
                  </div>

                  <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-4 text-xs text-slate-700 max-w-md mx-auto text-start space-y-2">
                    {confirmedBookingId && (
                      <div className="flex justify-between border-b border-slate-200 pb-2 text-[11px] text-slate-500">
                        <span>{ar ? "معرّف الموعد :" : "N° de dossier :"}</span>
                        <span className="font-mono text-slate-600">{confirmedBookingId.slice(0, 12)}</span>
                      </div>
                    )}
                    <div className="flex justify-between border-b border-slate-200 pb-2">
                      <span className="text-slate-500">{ar ? "المرافق المدرسي :" : "Accompagnant(e) :"}</span>
                      <strong>{avs.name}</strong>
                    </div>
                    <div className="flex justify-between border-b border-slate-200 pb-2">
                      <span className="text-slate-500">{ar ? "التاريخ والتوقيت :" : "Date & Créneau :"}</span>
                      <span>{selectedDate} ({selectedSlot})</span>
                    </div>
                    <div className="flex justify-between pt-1">
                      <span className="text-slate-500">{ar ? "المجموع" : "Total"}</span>
                      <strong className="text-emerald-700 font-mono text-sm">{amountText}</strong>
                    </div>
                  </div>

                  {payError ? (
                    <p role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 max-w-md mx-auto">
                      {payError}
                    </p>
                  ) : null}

                  <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-3">
                    {!confirmedPayOnSite && confirmedBookingId ? (
                      <button
                        type="button"
                        disabled={isPaying}
                        onClick={handleStartClicToPay}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-[#0056D2] hover:bg-[#0044A8] disabled:opacity-50 text-white px-5 py-2.5 rounded-xl text-xs font-bold shadow-xs transition-all"
                      >
                        <ShieldCheck className="w-4 h-4 shrink-0" />
                        <span>
                          {isPaying
                            ? ar
                              ? "جارٍ التحويل إلى ClicToPay…"
                              : "Redirection vers ClicToPay…"
                            : ar
                            ? `الدفع عبر ClicToPay (${amountText})`
                            : `Payer via ClicToPay (${amountText})`}
                        </span>
                      </button>
                    ) : null}
                    <Link
                      href={`/${locale}/mes-rendez-vous`}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-[#1B3A5C] hover:bg-[#24476E] text-white px-5 py-2.5 rounded-xl text-xs font-bold shadow-xs transition-all"
                    >
                      <Icon name="calendar" size={15} />
                      <span>{ar ? "عرض مواعيدي" : "Voir mes rendez-vous"}</span>
                    </Link>
                    <button
                      type="button"
                      onClick={onClose}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-2.5 rounded-xl text-xs font-bold transition-all"
                    >
                      <span>{ar ? "إغلاق" : "Fermer"}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Stepper Footer Controls */}
            {step < 3 && (
              <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between flex-none">
                {step > 1 ? (
                  <button
                    type="button"
                    onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : 1))}
                    className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 hover:bg-white transition-colors"
                  >
                    {ar ? "→ السابق" : "← Précédent"}
                  </button>
                ) : <div />}

                <button
                  type="button"
                  onClick={() => {
                    if (step === 2 && (!childName || !needDescription)) {
                      setErrorMessage(ar ? "يرجى كتابة اسم التلميذ ووصف الحاجة." : "Veuillez renseigner le nom de l'élève et son besoin.");
                      return;
                    }
                    setErrorMessage("");
                    setStep((s) => (s < 4 ? ((s + 1) as 1 | 2 | 3 | 4) : 4));
                  }}
                  className="px-5 py-2.5 rounded-xl bg-[#1B3A5C] text-white text-xs font-bold hover:bg-[#24476E] transition-colors shadow-xs"
                >
                  {step === 2
                    ? ar
                      ? "مراجعة الطلب"
                      : "Vérifier la demande"
                    : ar
                    ? "التالي ←"
                    : "Suivant →"}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
