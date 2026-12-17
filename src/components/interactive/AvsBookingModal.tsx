"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, CalendarDays, Clock3, MapPin, ShieldCheck, UserCheck, Video } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import type { Locale } from "@/types";
import { formatDate } from "@/lib/i18n";
import { formatAccessiblePrice } from "@/lib/formatters";
import { computeBookingAmounts, getBookingCommissionPercent } from "@/lib/booking-pricing";
import { useSession } from "@/lib/auth-client";
import type { FreeSlot } from "@/server/practitioners/availability-math";

export type BookingDayOption = {
  iso: string;
  dayName: string;
  dateText: string;
  fullDate: string;
  isEnabled: boolean;
  slots: string[];
};

export type LinkedChildOption = {
  id: string;
  name: string;
  age?: number | null;
  schoolName?: string | null;
};

export type BookingStep = "format" | "day" | "time" | "auth" | "child" | "pay" | "done";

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
    acceptedModalities?: string | null;
  };
  freeSlots?: FreeSlot[];
  linkedChildren?: LinkedChildOption[];
  initialDate?: string;
  initialTimeSlot?: string;
  initialMeetingType?: "IN_PERSON" | "ONLINE" | "HOME";
  specialistRateMillimes?: number;
  specialistRates?: {
    inPersonMillimes: number;
    onlineMillimes: number;
    durationMinutes: number;
    commissionPercent?: number;
  };
  wizardMode?: "full" | "compact";
  initialStep?: BookingStep;
  isOpen: boolean;
  onClose: () => void;
  onSlotChange?: (next: { meetingType: "IN_PERSON" | "ONLINE"; date: string; slot: string }) => void;
  onSuccess?: () => void;
};

const FALLBACK_SLOTS = ["08:30", "09:30", "10:30", "11:30", "14:00", "15:00", "16:00", "17:00"];

export function AvsBookingModal({
  locale,
  avs,
  freeSlots,
  linkedChildren = [],
  initialDate,
  initialTimeSlot,
  initialMeetingType,
  specialistRateMillimes,
  specialistRates,
  wizardMode = "compact",
  initialStep,
  isOpen,
  onClose,
  onSlotChange,
  onSuccess,
}: AvsBookingModalProps) {
  const ar = locale === "ar";
  const pathname = usePathname();
  const dateLocale = ar ? "ar-TN" : locale === "en" ? "en-GB" : "fr-TN";
  const { data: sessionData, isPending: isSessionPending } = useSession();
  const user = sessionData?.user;
  const [authRejected, setAuthRejected] = useState(false);
  const isUnauthenticated = !isSessionPending && (!user || authRejected);

  const isSpecialist = specialistRates !== undefined || specialistRateMillimes !== undefined;
  const modalities = avs.acceptedModalities || "BOTH";
  const useComputedSlots = Array.isArray(freeSlots);

  const tunisiaDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Tunis" }).format(new Date());
  const baseDate = new Date(`${tunisiaDate}T12:00:00Z`);
  const windowDaysMeta = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(baseDate);
    d.setUTCDate(baseDate.getUTCDate() + i + 1);
    return { d, iso: d.toISOString().split("T")[0] };
  });
  const windowIsoSet = new Set(windowDaysMeta.map((item) => item.iso));

  const hasInPersonInWindow = useComputedSlots
    ? freeSlots.some((s) => windowIsoSet.has(s.date) && s.modality !== "ONLINE")
    : modalities !== "ONLINE_ONLY";
  const hasOnlineInWindow = useComputedSlots
    ? freeSlots.some((s) => windowIsoSet.has(s.date) && s.modality === "ONLINE")
    : modalities !== "IN_PERSON_ONLY";

  const showInPerson = (modalities === "BOTH" || modalities === "IN_PERSON_ONLY") && hasInPersonInWindow;
  const showOnline = (modalities === "BOTH" || modalities === "ONLINE_ONLY") && hasOnlineInWindow;

  const normalizedInitialSlot = (initialTimeSlot || "").match(/^([01]\d|2[0-3]):[0-5]\d/)?.[0] || "";
  const [meetingType, setMeetingType] = useState<"IN_PERSON" | "ONLINE">(
    initialMeetingType === "ONLINE" && showOnline
      ? "ONLINE"
      : showInPerson
        ? "IN_PERSON"
        : showOnline
          ? "ONLINE"
          : "IN_PERSON",
  );

  const days: BookingDayOption[] = useMemo(() => {
    return windowDaysMeta.map(({ d, iso }) => {
      let daySlots: string[];
      if (useComputedSlots) {
        const matching = freeSlots.filter((slot) => {
          if (slot.date !== iso) return false;
          if (meetingType === "ONLINE") return slot.modality === "ONLINE";
          return slot.modality === "IN_PERSON" || slot.modality === "HOME" || slot.modality === "SCHOOL";
        });
        daySlots = Array.from(new Set(matching.map((s) => s.startTime))).sort();
      } else {
        daySlots = FALLBACK_SLOTS;
      }
      return {
        iso,
        dayName: d.toLocaleDateString(dateLocale, { weekday: "short", timeZone: "Africa/Tunis" }),
        dateText: d.toLocaleDateString(dateLocale, { day: "numeric", month: "numeric", timeZone: "Africa/Tunis" }),
        fullDate: d.toLocaleDateString(dateLocale, {
          weekday: "long",
          day: "numeric",
          month: "long",
          timeZone: "Africa/Tunis",
        }),
        isEnabled: daySlots.length > 0,
        slots: daySlots,
      };
    });
  }, [dateLocale, freeSlots, meetingType, useComputedSlots, windowDaysMeta]);

  const firstEnabledDay = days.find((d) => d.isEnabled) || days[0];
  const [selectedDate, setSelectedDate] = useState<string>(initialDate || firstEnabledDay.iso);
  const currentDay = days.find((d) => d.iso === selectedDate && d.isEnabled) || firstEnabledDay;
  const availableSlots = currentDay.slots;
  const [selectedSlot, setSelectedSlot] = useState<string>(
    normalizedInitialSlot && availableSlots.includes(normalizedInitialSlot)
      ? normalizedInitialSlot
      : availableSlots[0] || FALLBACK_SLOTS[0],
  );

  const effectiveDate = currentDay.iso;
  const effectiveSlot = availableSlots.includes(selectedSlot) ? selectedSlot : (availableSlots[0] ?? "");

  const resolveStartStep = useCallback((): BookingStep => {
    if (initialStep) {
      if ((initialStep === "child" || initialStep === "pay") && isUnauthenticated) return "auth";
      return initialStep;
    }
    if (wizardMode === "full") return "format";
    return isUnauthenticated ? "auth" : "child";
  }, [initialStep, isUnauthenticated, wizardMode]);

  const [rawStep, setStep] = useState<BookingStep>(resolveStartStep);

  // Financial hold timer (20 min reservation for specialist payments)
  const [holdRemainingSeconds, setHoldRemainingSeconds] = useState<number>(20 * 60);

  // Sync external initial props when reopened
  const [prevOpen, setPrevOpen] = useState(isOpen);
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      const startStep = resolveStartStep();
      if (initialMeetingType === "ONLINE" && showOnline) setMeetingType("ONLINE");
      else if (initialMeetingType === "IN_PERSON" && showInPerson) setMeetingType("IN_PERSON");
      if (initialDate) setSelectedDate(initialDate);
      if (normalizedInitialSlot) setSelectedSlot(normalizedInitialSlot);
      setStep(startStep);
      setHoldRemainingSeconds(20 * 60);
    }
  }

  // Derive effective step from session state to avoid setState inside useEffect
  const isEffectiveAuthed = Boolean(user) && !authRejected;
  const step: BookingStep = !isSessionPending
    ? !isEffectiveAuthed && (rawStep === "child" || rawStep === "pay")
      ? "auth"
      : isEffectiveAuthed && rawStep === "auth"
        ? "child"
        : rawStep
    : rawStep;

  useEffect(() => {
    if (!isOpen || !isSpecialist || (step !== "pay" && step !== "done")) {
      return;
    }
    const timer = window.setInterval(() => {
      setHoldRemainingSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, isSpecialist, step]);

  const holdTimerLabel = `${String(Math.floor(holdRemainingSeconds / 60)).padStart(2, "0")}:${String(
    holdRemainingSeconds % 60,
  ).padStart(2, "0")}`;

  // Child & parent fields
  const [selectedChildId, setSelectedChildId] = useState<string | null>(null);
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
  const [isPaying, setIsPaying] = useState(false);
  const [payError, setPayError] = useState("");

  const uPhone = (user as { phone?: string | null })?.phone;
  const uCity = (user as { city?: string | null })?.city;
  const effectiveParentName = parentName !== null ? parentName : (user?.name || "");
  const effectiveParentEmail = user?.email ?? "";
  const effectiveParentPhone = parentPhone !== null ? parentPhone : (uPhone || "+216 ");
  const effectiveParentLocation = parentLocation !== null ? parentLocation : (uCity || "");

  // Financial summary
  const baseMillimes = specialistRates
    ? meetingType === "ONLINE"
      ? specialistRates.onlineMillimes
      : specialistRates.inPersonMillimes
    : specialistRateMillimes ?? (avs.hourlyRateTnd && avs.hourlyRateTnd > 0 ? avs.hourlyRateTnd : 35) * 1000;

  const paysOnSite = !isSpecialist;
  const commissionPercent = specialistRates?.commissionPercent ?? getBookingCommissionPercent(isSpecialist);
  const { platformFeeMillimes: feeMillimes, totalAmountMillimes: totalMillimes } = computeBookingAmounts(
    baseMillimes,
    commissionPercent,
  );
  const inPersonPricing = computeBookingAmounts(
    specialistRates ? specialistRates.inPersonMillimes : baseMillimes,
    commissionPercent,
  );
  const onlinePricing = computeBookingAmounts(
    specialistRates ? specialistRates.onlineMillimes : baseMillimes,
    commissionPercent,
  );
  const baseText = formatAccessiblePrice(baseMillimes, locale);
  const feeText = formatAccessiblePrice(feeMillimes, locale);
  const totalText = formatAccessiblePrice(totalMillimes, locale);

  const durationMinutes = specialistRates?.durationMinutes || 45;
  const formattedApiSlot = isSpecialist ? `${effectiveSlot} (${durationMinutes}m)` : `${effectiveSlot} - 1h`;

  // Dialog lifecycle & focus trap
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) {
      dialog.showModal();
    }
    if (!dialog.contains(document.activeElement)) {
      const firstFocusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).find((el) => el.getClientRects().length > 0);
      (firstFocusable ?? dialog).focus();
    }
    return () => {
      if (dialog.open) dialog.close();
      openerRef.current?.focus();
    };
  }, [isOpen]);

  function handleDialogKeyDown(e: React.KeyboardEvent<HTMLDialogElement>) {
    if (e.key !== "Tab" || !dialogRef.current) return;
    const focusables = Array.from(
      dialogRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.getClientRects().length > 0);
    if (focusables.length === 0) return;
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    if (!dialogRef.current.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
      return;
    }
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function updateSlot(next: Partial<{ meetingType: "IN_PERSON" | "ONLINE"; date: string; slot: string }>) {
    const nextMode = next.meetingType ?? meetingType;
    const nextDate = next.date ?? effectiveDate;
    const nextSlot = next.slot ?? effectiveSlot;
    if (next.meetingType) setMeetingType(next.meetingType);
    if (next.date) setSelectedDate(next.date);
    if (next.slot) setSelectedSlot(next.slot);
    onSlotChange?.({ meetingType: nextMode, date: nextDate, slot: nextSlot });
  }

  function handleSelectLinkedChild(child: LinkedChildOption) {
    setSelectedChildId(child.id);
    setChildName(child.name);
    if (child.age) setChildAge(String(child.age));
    if (child.schoolName) setSchoolName(child.schoolName);
  }

  // Safe relative return URL for visitors
  const safeReturnPath = useMemo(() => {
    const base = pathname?.startsWith(`/${locale}/`) ? pathname : `/${locale}/specialistes`;
    const params = new URLSearchParams({
      mode: meetingType,
      date: effectiveDate,
      slot: effectiveSlot,
      book: "1",
    });
    return `${base}?${params.toString()}`;
  }, [effectiveDate, effectiveSlot, locale, meetingType, pathname]);

  async function startClicToPay(bookingId: string) {
    setIsPaying(true);
    setPayError("");
    try {
      const res = await fetch("/api/payments/create", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ itemType: "booking", itemId: bookingId, locale }),
      });
      const body = (await res.json().catch(() => ({}))) as { checkoutUrl?: string; error?: string };
      if (!res.ok || !body.checkoutUrl) {
        setPayError(
          ar
            ? "تعذر فتح صفحة الدفع. يمكنك المتابعة من مساحة مواعيدي."
            : "Impossible d'ouvrir la page de paiement. Vous pouvez payer depuis « Mes rendez-vous ».",
        );
        setIsPaying(false);
        return false;
      }
      location.assign(body.checkoutUrl);
      return true;
    } catch {
      setPayError(ar ? "تعذر الاتصال ببوابة الدفع." : "Impossible de contacter la passerelle de paiement.");
      setIsPaying(false);
      return false;
    }
  }

  async function handleSubmitBooking(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage("");
    if (!childName.trim() || needDescription.trim().length < 5 || !effectiveParentPhone.trim()) {
      setErrorMessage(
        ar
          ? "يرجى إدخال اسم التلميذ ووصف الحاجة (5 أحرف على الأقل) ورقم الهاتف."
          : "Veuillez renseigner le nom de l'élève, son besoin (5 caractères min.) et un numéro de téléphone.",
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/avs/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          avsProfileId: avs.id,
          parentName: effectiveParentName || "Parent",
          parentPhone: effectiveParentPhone,
          parentLocation: effectiveParentLocation || undefined,
          childName: childName.trim(),
          childAge: Number(childAge) || 7,
          schoolName: schoolName.trim(),
          needDescription: needDescription.trim(),
          interventionDomain,
          requestedDate: effectiveDate,
          requestedTimeSlot: formattedApiSlot,
          meetingType,
          notes: notes.trim(),
          paymentMethod: paysOnSite ? "PAY_ON_SITE" : "CLICTOPAY",
          locale,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (data.error === "AUTH_REQUIRED") {
          setAuthRejected(true);
          setStep("auth");
          return;
        }
        if (data.error === "PRACTITIONER_UNAVAILABLE") {
          throw new Error(
            ar
              ? "هذا الممارس لا يستقبل عائلات جديدة حاليًا."
              : "Ce praticien ne prend pas de nouvelles familles pour le moment.",
          );
        }
        if (data.error === "SLOT_UNAVAILABLE" || data.error === "SLOT_ALREADY_BOOKED") {
          throw new Error(
            ar ? "هذا الموعد لم يعد متاحًا. اختر توقيتًا آخر." : "Ce créneau n’est plus disponible. Choisissez un autre horaire.",
          );
        }
        throw new Error(data.message || data.error || "Erreur lors de la réservation");
      }

      const createdId = String(data.booking.id);
      setConfirmedBookingId(createdId);
      if (typeof data.booking?.holdExpiresAt === "string") {
        const parsedExpiry = Date.parse(data.booking.holdExpiresAt);
        if (Number.isFinite(parsedExpiry)) {
          setHoldRemainingSeconds(Math.max(0, Math.ceil((parsedExpiry - Date.now()) / 1000)));
        }
      }
      onSuccess?.();

      if (isSpecialist) {
        const redirected = await startClicToPay(createdId);
        if (!redirected) {
          setStep("done");
        }
        return;
      }

      setStep("done");
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : ar
            ? "حدث خطأ أثناء إتمام العملية. يرجى المحاولة ثانية."
            : "Une erreur est survenue lors de l'enregistrement de votre demande.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleBack() {
    setErrorMessage("");
    if (step === "day") setStep("format");
    else if (step === "time") setStep("day");
    else if (step === "auth") setStep("time");
    else if (step === "child") setStep("time");
    else if (step === "pay") setStep("child");
  }

  if (!isOpen) return null;

  const canGoBack = step !== "format" && step !== "done";
  const stepIndexMap: Record<BookingStep, number> = {
    format: 1,
    day: 2,
    time: 3,
    auth: 3,
    child: 4,
    pay: 5,
    done: 5,
  };
  const stepLabels = isSpecialist
    ? ar
      ? ["الصيغة", "اليوم", "التوقيت", "التلميذ", "الدفع"]
      : ["Format", "Jour", "Heure", "Élève", "Paiement"]
    : ar
      ? ["الصيغة", "اليوم", "التوقيت", "التلميذ", "التأكيد"]
      : ["Format", "Jour", "Heure", "Élève", "Envoi"];

  const enabledDays = days.filter((d) => d.isEnabled);
  const modeLabel =
    meetingType === "ONLINE"
      ? ar
        ? "عن بعد (فيديو)"
        : "En ligne (Visioconférence)"
      : ar
        ? "على عين المكان"
        : "Sur place (Présentiel)";

  return (
    <dialog
      ref={dialogRef}
      className="anei-practitioner-dialog"
      aria-modal="true"
      aria-labelledby="booking-modal-title"
      data-testid="booking-sheet"
      dir={ar ? "rtl" : "ltr"}
      onKeyDown={handleDialogKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        if (!isSubmitting && !isPaying) onClose();
      }}
    >
      <div className="anei-practitioner-sheet">
        {/* Top Sheet Header */}
        <header className="bg-[#082D55] text-white px-4 sm:px-6 py-4 flex items-center justify-between gap-3 border-b border-white/10 flex-none">
          <div className="flex items-center gap-2.5 min-w-0">
            {canGoBack && (
              <button
                type="button"
                data-testid="booking-back-btn"
                onClick={handleBack}
                disabled={isSubmitting || isPaying}
                aria-label={ar ? "السابق" : "Retour"}
                className="min-h-11 min-w-11 shrink-0 rounded-[12px] text-white hover:bg-white/15 flex items-center justify-center transition-colors"
              >
                <ArrowLeft size={20} className="rtl:-scale-x-100" />
              </button>
            )}
            <div className="w-11 h-11 shrink-0 rounded-full bg-white/15 flex items-center justify-center font-bold text-white border border-white/25">
              {avs.initials}
            </div>
            <div className="min-w-0">
              <h2 id="booking-modal-title" className="text-base sm:text-lg font-bold !text-white truncate">
                <bdi>{avs.name}</bdi>
              </h2>
              <p className="text-xs sm:text-sm text-blue-100 truncate">
                {avs.specialty} · <bdi>{totalText}</bdi>
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="booking-close-btn"
            onClick={onClose}
            disabled={isSubmitting || isPaying}
            aria-label={ar ? "إغلاق" : "Fermer"}
            className="min-h-11 min-w-11 shrink-0 rounded-[12px] text-white hover:bg-white/15 flex items-center justify-center transition-colors"
          >
            <Icon name="close" size={20} />
          </button>
        </header>

        {/* Progress Strip */}
        {step !== "done" && (
          <nav
            aria-label={ar ? "مراحل الحجز" : "Étapes de réservation"}
            className="border-b border-[#E5DFD3] bg-[#FAF7F2] px-4 sm:px-6 py-2.5 flex-none"
          >
            <ol className="grid grid-cols-5 gap-1.5 text-[11px] sm:text-xs">
              {stepLabels.map((label, idx) => {
                const active = stepIndexMap[step] === idx + 1;
                const passed = stepIndexMap[step] > idx + 1;
                return (
                  <li
                    key={label}
                    aria-current={active ? "step" : undefined}
                    className={`flex items-center justify-center gap-1 py-1 px-1 rounded-lg text-center ${
                      active
                        ? "font-bold text-[#082D55] bg-white border border-[#E5DFD3]"
                        : passed
                          ? "font-semibold text-[#14765A]"
                          : "text-[#556377]"
                    }`}
                  >
                    <span
                      className={`inline-grid place-items-center w-5 h-5 rounded-full text-[10px] shrink-0 ${
                        active
                          ? "bg-[#082D55] text-white"
                          : passed
                            ? "bg-[#EAF6F1] text-[#14765A]"
                            : "bg-[#E5DFD3] text-[#34465A]"
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <span className="hidden sm:inline truncate">{label}</span>
                  </li>
                );
              })}
            </ol>
          </nav>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {errorMessage && (
            <div role="alert" className="p-3.5 rounded-[12px] bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-800">
              {errorMessage}
            </div>
          )}

          {/* STEP 1: Format */}
          {step === "format" && (
            <section data-testid="booking-step-format" className="space-y-4">
              <h3 className="text-lg font-bold text-[#0B172A]">
                {ar ? "اختر صيغة اللقاء" : "Choisissez le format de la rencontre"}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {showInPerson && (
                  <button
                    type="button"
                    aria-pressed={meetingType === "IN_PERSON"}
                    onClick={() => updateSlot({ meetingType: "IN_PERSON" })}
                    className={`p-4 rounded-[12px] border text-start flex flex-col gap-2 min-h-[88px] transition-colors ${
                      meetingType === "IN_PERSON"
                        ? "bg-[#082D55] text-white border-[#082D55]"
                        : "bg-white text-[#0B172A] border-[#C8D0DC] hover:border-[#082D55]"
                    }`}
                  >
                    <div className="flex items-center justify-between w-full gap-2">
                      <span className="inline-flex items-center gap-2 font-bold text-sm">
                        <MapPin size={17} aria-hidden="true" />
                        {ar ? "على عين المكان" : "Sur place (Présentiel)"}
                      </span>
                      <span className="font-bold text-sm shrink-0">
                        {formatAccessiblePrice(inPersonPricing.totalAmountMillimes, locale)}
                      </span>
                    </div>
                    <span className={`text-xs ${meetingType === "IN_PERSON" ? "text-blue-100" : "text-[#556377]"}`}>
                      {ar ? "مقابلة حضورية في العيادة أو المقر" : "Consultation ou rencontre en présentiel"}
                    </span>
                    {inPersonPricing.platformFeeMillimes > 0 && (
                      <span className={`text-[11px] ${meetingType === "IN_PERSON" ? "text-blue-100/90" : "text-[#556377]"}`}>
                        {ar
                          ? `منها ${formatAccessiblePrice(inPersonPricing.platformFeeMillimes, locale)} رسوم المنصة`
                          : `dont ${formatAccessiblePrice(inPersonPricing.platformFeeMillimes, locale)} de frais de plateforme`}
                      </span>
                    )}
                  </button>
                )}

                {showOnline && (
                  <button
                    type="button"
                    aria-pressed={meetingType === "ONLINE"}
                    onClick={() => updateSlot({ meetingType: "ONLINE" })}
                    className={`p-4 rounded-[12px] border text-start flex flex-col gap-2 min-h-[88px] transition-colors ${
                      meetingType === "ONLINE"
                        ? "bg-[#082D55] text-white border-[#082D55]"
                        : "bg-white text-[#0B172A] border-[#C8D0DC] hover:border-[#082D55]"
                    }`}
                  >
                    <div className="flex items-center justify-between w-full gap-2">
                      <span className="inline-flex items-center gap-2 font-bold text-sm">
                        <Video size={17} aria-hidden="true" />
                        {ar ? "عن بعد (فيديو)" : "En ligne (Visioconférence)"}
                      </span>
                      <span className="font-bold text-sm shrink-0">
                        {formatAccessiblePrice(onlinePricing.totalAmountMillimes, locale)}
                      </span>
                    </div>
                    <span className={`text-xs ${meetingType === "ONLINE" ? "text-blue-100" : "text-[#556377]"}`}>
                      {ar ? "جلسة عن بعد عبر الفيديو" : "Téléconsultation vidéo sécurisée"}
                    </span>
                    {onlinePricing.platformFeeMillimes > 0 && (
                      <span className={`text-[11px] ${meetingType === "ONLINE" ? "text-blue-100/90" : "text-[#556377]"}`}>
                        {ar
                          ? `منها ${formatAccessiblePrice(onlinePricing.platformFeeMillimes, locale)} رسوم المنصة`
                          : `dont ${formatAccessiblePrice(onlinePricing.platformFeeMillimes, locale)} de frais de plateforme`}
                      </span>
                    )}
                  </button>
                )}
              </div>
            </section>
          )}

          {/* STEP 2: Day */}
          {step === "day" && (
            <section data-testid="booking-step-day" className="space-y-4">
              <h3 className="text-lg font-bold text-[#0B172A]">
                {ar ? "اختر تاريخ اللقاء" : "Choisissez le jour"}
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {enabledDays.map((day) => (
                  <button
                    key={day.iso}
                    type="button"
                    aria-pressed={effectiveDate === day.iso}
                    aria-label={day.fullDate}
                    onClick={() => {
                      const nextSlot = day.slots.includes(effectiveSlot) ? effectiveSlot : day.slots[0] || "";
                      updateSlot({ date: day.iso, slot: nextSlot });
                    }}
                    className={`p-3 rounded-[12px] border text-center min-h-[64px] transition-colors ${
                      effectiveDate === day.iso
                        ? "bg-[#082D55] text-white border-[#082D55] font-bold"
                        : "bg-white text-[#0B172A] border-[#C8D0DC] hover:border-[#082D55]"
                    }`}
                  >
                    <div className="text-xs opacity-80">{day.dayName}</div>
                    <div className="text-sm font-bold mt-0.5">{day.dateText}</div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* STEP 3: Time */}
          {step === "time" && (
            <section data-testid="booking-step-time" className="space-y-4">
              <div>
                <h3 className="text-lg font-bold text-[#0B172A]">
                  {ar ? "اختر التوقيت (بتوقيت تونس)" : "Choisissez l’horaire (heure de Tunis)"}
                </h3>
                <p className="text-xs text-[#556377] mt-1">{currentDay.fullDate}</p>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                {availableSlots.map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    dir="ltr"
                    aria-pressed={effectiveSlot === slot}
                    onClick={() => updateSlot({ slot })}
                    className={`min-h-[48px] px-3 rounded-[12px] border text-sm font-bold transition-colors ${
                      effectiveSlot === slot
                        ? "bg-[#082D55] text-white border-[#082D55]"
                        : "bg-white text-[#0B172A] border-[#C8D0DC] hover:border-[#082D55]"
                    }`}
                  >
                    {slot}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* AUTH GATE */}
          {step === "auth" && (
            <section data-testid="booking-step-auth" className="py-3 text-center space-y-5">
              <div className="w-12 h-12 rounded-[12px] bg-[#F1F5FA] text-[#082D55] mx-auto flex items-center justify-center">
                <Icon name="shield" size={24} aria-hidden="true" />
              </div>
              <div className="max-w-md mx-auto space-y-2">
                <h3 className="text-xl font-bold text-[#0B172A]">
                  {ar ? "يرجى تسجيل الدخول للمتابعة" : "Connexion requise pour confirmer ce créneau"}
                </h3>
                <p className="text-sm text-[#34465A]">
                  {ar
                    ? "سيتم الاحتفاظ بالموعد المختار وإعادتك مباشرة لإتمام بيانات التلميذ."
                    : "Votre créneau reste sélectionné : connectez-vous ou créez un compte pour revenir directement à cette étape."}
                </p>
              </div>

              <div className="p-4 rounded-[12px] bg-[#FAF7F2] border border-[#E5DFD3] max-w-sm mx-auto text-sm space-y-1">
                <div className="font-bold text-[#082D55]">{modeLabel}</div>
                <div className="text-[#34465A]">
                  {formatDate(effectiveDate, locale)} · <bdi dir="ltr">{effectiveSlot}</bdi>
                </div>
                <div className="text-xs font-semibold text-[#7A4F12]">
                  {totalText}
                  {feeMillimes > 0 && (
                    <span className="font-normal text-[#556377]">
                      {" · "}
                      {ar
                        ? `منها ${feeText} رسوم المنصة`
                        : `dont ${feeText} de frais de plateforme`}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                <Link
                  href={`/${locale}/connexion?next=${encodeURIComponent(safeReturnPath)}`}
                  data-testid="booking-auth-login"
                  className="anei-practitioner-btn-primary w-full sm:w-auto"
                >
                  <Icon name="user" size={16} />
                  <span>{ar ? "تسجيل الدخول" : "Se connecter"}</span>
                </Link>
                <Link
                  href={`/${locale}/inscription?next=${encodeURIComponent(safeReturnPath)}`}
                  data-testid="booking-auth-register"
                  className="anei-practitioner-btn-secondary w-full sm:w-auto min-h-[52px]"
                >
                  <span>{ar ? "إنشاء حساب" : "Créer un compte"}</span>
                </Link>
              </div>
            </section>
          )}

          {/* STEP 4: Child */}
          {step === "child" && (
            <section data-testid="booking-step-child" className="space-y-4">
              {/* Compact slot bar */}
              <div className="p-3.5 rounded-[12px] bg-[#FAF7F2] border border-[#E5DFD3] flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
                <div className="flex flex-wrap items-center gap-2 text-[#0B172A]">
                  <CalendarDays size={16} className="text-[#C9913F]" aria-hidden="true" />
                  <strong>{formatDate(effectiveDate, locale)}</strong>
                  <span>·</span>
                  <bdi dir="ltr" className="font-bold">{effectiveSlot}</bdi>
                  <span>·</span>
                  <span>{modeLabel}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setStep("format")}
                  className="text-xs font-bold text-[#082D55] underline underline-offset-4 min-h-11 px-2"
                >
                  {ar ? "تعديل الموعد" : "Modifier"}
                </button>
              </div>

              {linkedChildren.length > 0 && (
                <div className="space-y-2">
                  <span className="block text-xs font-bold text-[#34465A]">
                    {ar ? "اختيار طفل مسجّل في حسابك :" : "Choisir un enfant rattaché à votre compte :"}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {linkedChildren.map((child) => (
                      <button
                        key={child.id}
                        type="button"
                        data-testid={`child-preset-${child.id}`}
                        aria-pressed={selectedChildId === child.id}
                        onClick={() => handleSelectLinkedChild(child)}
                        className={`min-h-11 px-3.5 py-2 rounded-[12px] border text-xs font-bold inline-flex items-center gap-2 transition-colors ${
                          selectedChildId === child.id
                            ? "bg-[#082D55] text-white border-[#082D55]"
                            : "bg-white text-[#0B172A] border-[#C8D0DC] hover:border-[#082D55]"
                        }`}
                      >
                        <UserCheck size={14} aria-hidden="true" />
                        <span>{child.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="avs-booking-child-name" className="block text-xs font-bold text-[#34465A] mb-1.5">
                    {ar ? "اسم ولقب التلميذ(ة) *" : "Nom et prénom de l'élève *"}
                  </label>
                  <input
                    type="text"
                    required
                    id="avs-booking-child-name"
                    value={childName}
                    onChange={(e) => {
                      setSelectedChildId(null);
                      setChildName(e.target.value);
                    }}
                    placeholder={ar ? "محمد علي" : "Ex: Rayan Ben Salem"}
                    className="w-full min-h-11 text-sm px-3 py-2.5 rounded-[12px] border border-[#C8D0DC]"
                  />
                </div>
                <div>
                  <label htmlFor="avs-booking-child-age" className="block text-xs font-bold text-[#34465A] mb-1.5">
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
                    className="w-full min-h-11 text-sm px-3 py-2.5 rounded-[12px] border border-[#C8D0DC]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="avs-booking-school-name" className="block text-xs font-bold text-[#34465A] mb-1.5">
                    {ar ? "المؤسسة التربوية / المدرسة" : "Établissement scolaire"}
                  </label>
                  <input
                    type="text"
                    id="avs-booking-school-name"
                    value={schoolName}
                    onChange={(e) => setSchoolName(e.target.value)}
                    placeholder={ar ? "المدرسة الابتدائية..." : "Ex: École primaire Hannibal"}
                    className="w-full min-h-11 text-sm px-3 py-2.5 rounded-[12px] border border-[#C8D0DC]"
                  />
                </div>
                <div>
                  <label htmlFor="avs-booking-domain" className="block text-xs font-bold text-[#34465A] mb-1.5">
                    {ar ? "مجال التدخل" : "Domaine d'intervention"}
                  </label>
                  <select
                    id="avs-booking-domain"
                    value={interventionDomain}
                    onChange={(e) => setInterventionDomain(e.target.value)}
                    className="w-full min-h-11 text-sm px-3 py-2.5 rounded-[12px] border border-[#C8D0DC] bg-white"
                  >
                    <option value="">{ar ? "اختر مجال التدخل (اختياري)" : "Sélectionner un domaine (optionnel)"}</option>
                    <option value="TSA">{ar ? "طيف التوحد (TSA)" : "Troubles du spectre de l'autisme (TSA)"}</option>
                    <option value="TDAH">{ar ? "فرط الحركة ونقص الانتباه (TDAH)" : "TDAH & Troubles de l'attention"}</option>
                    <option value="DYS">{ar ? "صعوبات التعلم (DYS)" : "Troubles d'apprentissage (DYS)"}</option>
                    <option value="MOTEUR">{ar ? "إعاقة حركية أو حسية" : "Accompagnement moteur ou sensoriel"}</option>
                    <option value="AUTRE">{ar ? "مرافقة عامة / أخرى" : "Autre accompagnement"}</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="avs-booking-child-needs" className="block text-xs font-bold text-[#34465A] mb-1.5">
                  {ar ? "وصف الحاجة *" : "Description du besoin *"}
                </label>
                <textarea
                  required
                  rows={3}
                  id="avs-booking-child-needs"
                  value={needDescription}
                  onChange={(e) => setNeedDescription(e.target.value)}
                  placeholder={
                    ar
                      ? "مثال: دعم النطق أو التنظيم المدرسي..."
                      : "Ex: Bilan orthophonique ou accompagnement des apprentissages..."
                  }
                  className="w-full text-sm px-3 py-2.5 rounded-[12px] border border-[#C8D0DC]"
                />
              </div>
            </section>
          )}

          {/* STEP 5: Pay / Submit */}
          {step === "pay" && (
            <form id="anei-booking-pay-form" data-testid="booking-step-pay" onSubmit={handleSubmitBooking} className="space-y-5">
              {isSpecialist && (
                <div
                  data-testid="booking-hold-countdown"
                  role="status"
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[12px] bg-[#EEF4FB] border border-[#C6D8EE] text-xs text-[#082D55]"
                >
                  <div className="flex items-center gap-2 font-medium">
                    <Clock3 size={15} className="shrink-0" aria-hidden="true" />
                    <span>
                      {ar
                        ? "الموعد محجوز لكم لمدة 20 دقيقة لإتمام الدفع"
                        : "Créneau réservé pour vous pendant 20 min"}
                    </span>
                  </div>
                  <span className="font-mono font-bold tabular-nums px-2 py-0.5 rounded-md bg-white border border-[#C6D8EE] shrink-0">
                    <bdi dir="ltr">{holdTimerLabel}</bdi>
                  </span>
                </div>
              )}

              <div className="p-4 rounded-[12px] bg-[#FAF7F2] border border-[#E5DFD3] space-y-2.5 text-sm">
                <div className="font-bold text-[#082D55] flex items-center justify-between gap-2">
                  <span>{ar ? "ملخص الموعد والتسعير" : "Récapitulatif du rendez-vous"}</span>
                  <span className="text-xs font-semibold text-[#556377]">
                    {formatDate(effectiveDate, locale)} · <bdi dir="ltr">{effectiveSlot}</bdi>
                  </span>
                </div>
                <div className="text-xs text-[#34465A]">
                  {modeLabel} · <strong>{childName}</strong>
                </div>
                <div className="flex justify-between text-xs sm:text-sm pt-2 border-t border-[#E5DFD3]">
                  <span>{ar ? "سعر الجلسة" : "Honoraires de la séance"}</span>
                  <strong>{baseText}</strong>
                </div>
                {!paysOnSite && (
                  <div className="flex justify-between text-xs sm:text-sm">
                    <span>
                      {ar ? `رسوم الخدمة المؤمنة (${commissionPercent}%)` : `Frais de plateforme (${commissionPercent}%)`}
                    </span>
                    <strong>{feeText}</strong>
                  </div>
                )}
                <div className="flex justify-between text-sm sm:text-base font-bold pt-2 border-t border-[#E5DFD3] text-[#082D55]">
                  <span>{ar ? "الإجمالي" : "Total"}</span>
                  <span>{totalText}</span>
                </div>
                <p className="text-xs text-[#556377]">
                  {isSpecialist
                    ? ar
                      ? "يتم الدفع إلكترونيًا عبر بوابة ClicToPay الآمنة لتأكيد الحجز."
                      : "Le règlement s'effectue en ligne via ClicToPay pour finaliser votre réservation."
                    : ar
                      ? "يُرسل طلب الموعد إلى المرافق المدرسي للمتابعة دون خصم إلكتروني."
                      : "Votre demande est transmise à l'accompagnant sans prélèvement en ligne."}
                </p>
                {!paysOnSite && (
                  <p className="text-xs text-[#34465A] pt-2 border-t border-[#E5DFD3] leading-relaxed">
                    {ar
                      ? "سياسة الإلغاء: استرداد 100٪ حتى 24 ساعة قبل الموعد (أو قبل التأكيد)؛ استرداد 50٪ في حال الإلغاء قبل أقل من 24 ساعة لموعد مؤكد. "
                      : "Politique d'annulation : remboursement 100 % jusqu'à 24h avant (ou avant confirmation) ; 50 % remboursés à moins de 24h si confirmé. "}
                    <a
                      href={`/${locale}/conditions#annulation`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-[#2559D6] underline underline-offset-2"
                    >
                      {ar ? "الشروط الكاملة" : "Voir les conditions"}
                    </a>
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label htmlFor="avs-booking-parent-name" className="block font-bold text-[#34465A] mb-1">
                    {ar ? "اسم الولي *" : "Parent titulaire *"}
                  </label>
                  <input
                    type="text"
                    required
                    id="avs-booking-parent-name"
                    value={effectiveParentName}
                    onChange={(e) => setParentName(e.target.value)}
                    className="w-full min-h-11 px-3 rounded-[12px] border border-[#C8D0DC]"
                  />
                </div>
                <div>
                  <label htmlFor="avs-booking-parent-email" className="block font-bold text-[#34465A] mb-1">
                    {ar ? "البريد الإلكتروني" : "Adresse e-mail"}
                  </label>
                  <input
                    type="email"
                    required
                    id="avs-booking-parent-email"
                    value={effectiveParentEmail}
                    readOnly
                    className="w-full min-h-11 px-3 rounded-[12px] border border-[#E5DFD3] bg-[#FAF7F2]"
                  />
                </div>
                <div>
                  <label htmlFor="avs-booking-parent-phone" className="block font-bold text-[#34465A] mb-1">
                    {ar ? "رقم الهاتف *" : "Téléphone de contact *"}
                  </label>
                  <input
                    type="tel"
                    required
                    id="avs-booking-parent-phone"
                    value={effectiveParentPhone}
                    onChange={(e) => setParentPhone(e.target.value)}
                    className="w-full min-h-11 px-3 rounded-[12px] border border-[#C8D0DC]"
                  />
                </div>
                <div>
                  <label htmlFor="avs-booking-parent-location" className="block font-bold text-[#34465A] mb-1">
                    {ar ? "المدينة / الولاية" : "Ville / Localité"}
                  </label>
                  <input
                    type="text"
                    id="avs-booking-parent-location"
                    value={effectiveParentLocation}
                    onChange={(e) => setParentLocation(e.target.value)}
                    placeholder={ar ? "تونس، أريانة..." : "Ex: Tunis, Ariana..."}
                    className="w-full min-h-11 px-3 rounded-[12px] border border-[#C8D0DC]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="avs-booking-notes" className="block text-xs font-bold text-[#34465A] mb-1">
                  {ar ? "ملاحظات إضافية (اختياري)" : "Précisions complémentaires (optionnel)"}
                </label>
                <input
                  type="text"
                  id="avs-booking-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={ar ? "أي تفاصيل مفيدة للجلسة..." : "Ex: Première consultation, bilans disponibles..."}
                  className="w-full min-h-11 text-sm px-3 rounded-[12px] border border-[#C8D0DC]"
                />
              </div>
            </form>
          )}

          {/* DONE / FALLBACK */}
          {step === "done" && (
            <section data-testid="booking-step-done" className="text-center py-4 space-y-5">
              <div className="w-16 h-16 bg-[#EAF6F1] text-[#14765A] rounded-full mx-auto flex items-center justify-center">
                <Icon name="check" size={32} />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-xl font-bold text-[#0B172A]">
                  {ar ? "تم تسجيل طلب الموعد" : "Votre demande de rendez-vous a été enregistrée"}
                </h3>
                <p className="text-sm text-[#34465A]">
                  {ar ? "يمكنك متابعة حالة الموعد من مساحتك." : "Vous pouvez suivre le statut du rendez-vous depuis votre espace."}
                </p>
              </div>

              <div className="p-4 rounded-[12px] bg-[#FAF7F2] border border-[#E5DFD3] max-w-md mx-auto text-xs sm:text-sm space-y-2 text-start">
                <div className="flex justify-between">
                  <span className="text-[#556377]">{ar ? "الممارس:" : "Praticien :"}</span>
                  <strong>{avs.name}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#556377]">{ar ? "الموعد:" : "Créneau :"}</span>
                  <span>
                    {effectiveDate} · <bdi dir="ltr">{effectiveSlot}</bdi>
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#556377]">{ar ? "الإجمالي:" : "Total :"}</span>
                  <strong className="text-[#082D55]">{totalText}</strong>
                </div>
              </div>

              {payError && (
                <p role="alert" className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-[12px] p-3 max-w-md mx-auto">
                  {payError}
                </p>
              )}

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                {isSpecialist && confirmedBookingId && (
                  <button
                    type="button"
                    disabled={isPaying}
                    onClick={() => void startClicToPay(confirmedBookingId)}
                    className="anei-practitioner-btn-primary w-full sm:w-auto"
                  >
                    <ShieldCheck size={16} />
                    <span>
                      {isPaying
                        ? ar
                          ? "جارٍ التحويل إلى ClicToPay…"
                          : "Redirection vers ClicToPay…"
                        : ar
                          ? `الدفع عبر ClicToPay (${totalText})`
                          : `Payer via ClicToPay (${totalText})`}
                    </span>
                  </button>
                )}
                <Link href={`/${locale}/mes-rendez-vous`} className="anei-practitioner-btn-secondary w-full sm:w-auto min-h-[52px]">
                  <Icon name="calendar" size={16} />
                  <span>{ar ? "مواعيدي" : "Mes rendez-vous"}</span>
                </Link>
              </div>
            </section>
          )}
        </div>

        {/* Sticky Sheet Footer Actions */}
        {step !== "done" && step !== "auth" && (
          <footer className="px-4 sm:px-6 py-3.5 bg-[#FAF7F2] border-t border-[#E5DFD3] flex items-center justify-between gap-3 flex-none">
            {canGoBack ? (
              <button
                type="button"
                onClick={handleBack}
                disabled={isSubmitting || isPaying}
                className="anei-practitioner-btn-secondary min-h-[48px]"
              >
                {ar ? "السابق" : "Précédent"}
              </button>
            ) : (
              <div className="text-xs text-[#556377]">
                <Clock3 size={14} className="inline me-1" aria-hidden="true" />
                <span>{totalText}</span>
              </div>
            )}

            {step === "format" && (
              <button
                type="button"
                data-testid="booking-next-btn"
                onClick={() => setStep("day")}
                className="anei-practitioner-btn-primary"
              >
                {ar ? "التالي" : "Suivant"}
              </button>
            )}
            {step === "day" && (
              <button
                type="button"
                data-testid="booking-next-btn"
                disabled={!currentDay.isEnabled}
                onClick={() => setStep("time")}
                className="anei-practitioner-btn-primary"
              >
                {ar ? "التالي" : "Suivant"}
              </button>
            )}
            {step === "time" && (
              <button
                type="button"
                data-testid="booking-next-btn"
                disabled={!effectiveSlot}
                onClick={() => setStep(isUnauthenticated ? "auth" : "child")}
                className="anei-practitioner-btn-primary"
              >
                {ar ? "التالي" : "Suivant"}
              </button>
            )}
            {step === "child" && (
              <button
                type="button"
                data-testid="booking-next-btn"
                onClick={() => {
                  if (!childName.trim() || needDescription.trim().length < 5) {
                    setErrorMessage(
                      ar
                        ? "يرجى إدخال اسم التلميذ ووصف الحاجة (5 أحرف على الأقل)."
                        : "Veuillez renseigner le nom de l'élève et son besoin (5 caractères min.).",
                    );
                    return;
                  }
                  setErrorMessage("");
                  if (isSpecialist) {
                    setHoldRemainingSeconds(20 * 60);
                  }
                  setStep("pay");
                }}
                className="anei-practitioner-btn-primary"
              >
                {ar ? "التالي" : "Suivant"}
              </button>
            )}
            {step === "pay" && (
              <button
                type="submit"
                form="anei-booking-pay-form"
                data-testid="booking-pay-submit"
                disabled={isSubmitting || isPaying}
                className="anei-practitioner-btn-primary text-[13px] sm:text-sm px-3.5 sm:px-5 whitespace-nowrap"
              >
                <ShieldCheck size={16} aria-hidden="true" className="shrink-0" />
                <span>
                  {isSubmitting || isPaying
                    ? ar
                      ? "جارٍ التحويل…"
                      : "Redirection…"
                    : isSpecialist
                      ? ar
                        ? `الدفع · ${totalText}`
                        : `Payer · ${totalText}`
                      : ar
                        ? "إرسال طلب الموعد"
                        : "Envoyer la demande"}
                </span>
              </button>
            )}
          </footer>
        )}
      </div>
    </dialog>
  );
}
