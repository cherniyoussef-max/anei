"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { CalendarDays, Clock3, MapPin, Video } from "lucide-react";
import type { Locale } from "@/types";
import { formatAccessiblePrice } from "@/lib/formatters";
import { computeBookingAmounts, getBookingCommissionPercent } from "@/lib/booking-pricing";
import { useSession } from "@/lib/auth-client";
import {
  AvsBookingModal,
  type LinkedChildOption,
} from "@/components/interactive/AvsBookingModal";
import type { FreeSlot } from "@/server/practitioners/availability-math";

export type AvsProfileBookingSectionProps = {
  locale: Locale;
  isExample?: boolean;
  specialist?: {
    inPersonMillimes: number;
    onlineMillimes: number;
    durationMinutes: number;
    commissionPercent?: number;
  };
  freeSlots?: FreeSlot[];
  nextAvailableSlot?: FreeSlot | null;
  linkedChildren?: LinkedChildOption[];
  initialSelection?: {
    mode?: string;
    date?: string;
    slot?: string;
    book?: string;
  };
  avs: {
    id: string;
    name: string;
    specialty: string;
    city: string;
    governorate?: string;
    hourlyRateTnd?: number;
    initials: string;
    domains?: string[];
    phone?: string | null;
    email?: string | null;
    availability?: string | null;
    availabilityStatusLabel?: string | null;
    acceptedModalities?: string | null;
    availableLocationsText?: string | null;
    weeklySchedule?: Record<string, { enabled: boolean; slots: string[] }> | null;
  };
};

const SLOTS = ["08:30", "09:30", "10:30", "11:30", "14:00", "15:00", "16:00", "17:00"];

export function AvsProfileBookingSection({
  locale,
  avs,
  isExample = false,
  specialist,
  freeSlots,
  nextAvailableSlot,
  linkedChildren = [],
  initialSelection,
}: AvsProfileBookingSectionProps) {
  const ar = locale === "ar";
  const en = locale === "en";
  const dateLocale = ar ? "ar-TN" : en ? "en-GB" : "fr-TN";
  const { data: sessionData, isPending: isSessionPending } = useSession();

  const tunisiaDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Tunis" }).format(new Date());
  const today = new Date(`${tunisiaDate}T12:00:00Z`);

  const schedule = avs.weeklySchedule;
  const isUnavailable = avs.availabilityStatusLabel === "UNAVAILABLE";
  const modalities = avs.acceptedModalities || "BOTH";
  const showInPerson = modalities === "BOTH" || modalities === "IN_PERSON_ONLY";
  const showOnline = modalities === "BOTH" || modalities === "ONLINE_ONLY";

  const useComputedSlots = !isExample && Array.isArray(freeSlots);
  const windowDaysMeta = useMemo(
    () =>
      Array.from({ length: 14 }, (_, i) => {
        const d = new Date(today);
        d.setUTCDate(today.getUTCDate() + i + 1);
        return { d, iso: d.toISOString().split("T")[0] };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tunisiaDate],
  );
  const windowIsoSet = useMemo(() => new Set(windowDaysMeta.map((item) => item.iso)), [windowDaysMeta]);

  const hasInPersonInWindow = useComputedSlots
    ? freeSlots.some((slot) => windowIsoSet.has(slot.date) && slot.modality !== "ONLINE")
    : showInPerson;
  const hasOnlineInWindow = useComputedSlots
    ? freeSlots.some((slot) => windowIsoSet.has(slot.date) && slot.modality === "ONLINE")
    : showOnline;

  const hasAnyBookableSlot =
    !isUnavailable &&
    (useComputedSlots
      ? (showInPerson && hasInPersonInWindow) || (showOnline && hasOnlineInWindow)
      : isExample && (showInPerson || showOnline));

  // Resolve initial mode from query param if valid
  const requestedMode = initialSelection?.mode === "ONLINE" ? "ONLINE" : initialSelection?.mode === "IN_PERSON" ? "IN_PERSON" : null;
  const [meetingType, setMeetingType] = useState<"IN_PERSON" | "ONLINE">(() => {
    if (requestedMode === "ONLINE" && showOnline && hasOnlineInWindow) return "ONLINE";
    if (requestedMode === "IN_PERSON" && showInPerson && hasInPersonInWindow) return "IN_PERSON";
    if (modalities === "ONLINE_ONLY") return "ONLINE";
    if (useComputedSlots && !hasInPersonInWindow && hasOnlineInWindow) return "ONLINE";
    return "IN_PERSON";
  });

  const days = useMemo(
    () =>
      windowDaysMeta.map(({ d, iso }) => {
        let daySlots: string[];
        let isDayActive: boolean;

        if (useComputedSlots) {
          const matching = freeSlots.filter((slot) => {
            if (slot.date !== iso) return false;
            if (meetingType === "ONLINE") return slot.modality === "ONLINE";
            return slot.modality === "IN_PERSON" || slot.modality === "HOME" || slot.modality === "SCHOOL";
          });
          daySlots = Array.from(new Set(matching.map((s) => s.startTime))).sort();
          isDayActive = daySlots.length > 0;
        } else {
          const dayOfWeek = String(d.getUTCDay());
          const dayConfig = schedule?.[dayOfWeek];
          isDayActive = dayConfig !== undefined ? dayConfig.enabled : d.getUTCDay() !== 0;
          daySlots = dayConfig?.slots?.length ? dayConfig.slots : specialist ? [] : SLOTS;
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
          isEnabled: isDayActive && !isUnavailable && daySlots.length > 0,
          slots: daySlots,
        };
      }),
    [dateLocale, freeSlots, isUnavailable, meetingType, schedule, specialist, useComputedSlots, windowDaysMeta],
  );

  const firstWeekDays = days.slice(0, 7);
  const secondWeekDays = days.slice(7, 14);
  const hasWeek2Slots = secondWeekDays.some((d) => d.isEnabled);
  const [weekIndex, setWeekIndex] = useState<0 | 1>(() => {
    if (initialSelection?.date && secondWeekDays.some((d) => d.iso === initialSelection.date && d.isEnabled)) {
      return 1;
    }
    return firstWeekDays.some((d) => d.isEnabled) || !hasWeek2Slots ? 0 : 1;
  });

  const firstAvailableDay = days.find((d) => d.isEnabled) || days[0];
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    if (initialSelection?.date) {
      const matched = days.find((d) => d.iso === initialSelection.date && d.isEnabled);
      if (matched) return matched.iso;
    }
    return firstAvailableDay.iso;
  });

  const currentDayConfig = days.find((d) => d.iso === selectedDate && d.isEnabled) || firstAvailableDay;
  const availableSlotsForDay = currentDayConfig.slots;
  const [selectedSlot, setSelectedSlot] = useState<string>(() => {
    if (initialSelection?.slot && availableSlotsForDay.includes(initialSelection.slot)) {
      return initialSelection.slot;
    }
    return availableSlotsForDay[0] || SLOTS[1];
  });

  const effectiveSelectedSlot = availableSlotsForDay.includes(selectedSlot)
    ? selectedSlot
    : (availableSlotsForDay[0] ?? "");
  const effectiveSelectedDate = currentDayConfig.iso;

  const [modalState, setModalState] = useState<{ open: boolean; wizardMode: "full" | "compact" }>({
    open: false,
    wizardMode: "compact",
  });
  const [exampleComplete, setExampleComplete] = useState(false);

  // Auto-reopen at child step when returning from login/register with ?book=1
  const autoOpenedRef = useRef(false);
  useEffect(() => {
    if (
      !autoOpenedRef.current &&
      initialSelection?.book === "1" &&
      hasAnyBookableSlot &&
      !isSessionPending &&
      sessionData?.user
    ) {
      autoOpenedRef.current = true;
      setModalState({ open: true, wizardMode: "compact" });
    }
  }, [hasAnyBookableSlot, initialSelection?.book, isSessionPending, sessionData?.user]);

  const activeRateMillimes = specialist
    ? meetingType === "ONLINE"
      ? specialist.onlineMillimes
      : specialist.inPersonMillimes
    : avs.hourlyRateTnd && avs.hourlyRateTnd > 0
      ? avs.hourlyRateTnd * 1000
      : 0;
  const commissionPercent = specialist
    ? specialist.commissionPercent ?? getBookingCommissionPercent(true)
    : getBookingCommissionPercent(false);
  const activePricing = computeBookingAmounts(activeRateMillimes, commissionPercent);
  const inPersonPricing = specialist
    ? computeBookingAmounts(specialist.inPersonMillimes, commissionPercent)
    : null;
  const onlinePricing = specialist
    ? computeBookingAmounts(specialist.onlineMillimes, commissionPercent)
    : null;
  const activePriceText = formatAccessiblePrice(activePricing.totalAmountMillimes, locale);
  const activeFeeText = formatAccessiblePrice(activePricing.platformFeeMillimes, locale);

  const canBook =
    hasAnyBookableSlot &&
    currentDayConfig.isEnabled &&
    Boolean(effectiveSelectedSlot) &&
    availableSlotsForDay.includes(effectiveSelectedSlot) &&
    (showInPerson || showOnline);

  const modeLabel =
    meetingType === "ONLINE"
      ? ar
        ? "عن بعد (فيديو)"
        : en
          ? "Online (Video)"
          : "En ligne (Visioconférence)"
      : ar
        ? "على عين المكان"
        : en
          ? "In person"
          : "Sur place (Présentiel)";

  const computedNextSlot = nextAvailableSlot ?? (useComputedSlots ? freeSlots[0] ?? null : null);
  const nextAvailableDateLabel = computedNextSlot
    ? new Date(`${computedNextSlot.date}T12:00:00Z`).toLocaleDateString(dateLocale, {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: "Africa/Tunis",
      })
    : null;

  function handleDateSelect(dateIso: string) {
    setSelectedDate(dateIso);
    setExampleComplete(false);
    const dayObj = days.find((d) => d.iso === dateIso);
    if (dayObj && dayObj.slots.length > 0 && !dayObj.slots.includes(selectedSlot)) {
      setSelectedSlot(dayObj.slots[0]);
    }
  }

  const visibleDays = weekIndex === 1 && hasWeek2Slots ? secondWeekDays : firstWeekDays;
  const directoryHref = specialist ? `/${locale}/specialistes` : `/${locale}/avs`;

  return (
    <>
      <section
        className={`avs-booking-widget anei-practitioner-booking-card${specialist || isExample ? " specialist-booking-widget" : ""}`}
        id="avs-rendezvous"
        aria-labelledby="avs-booking-title"
      >
        <header className="space-y-2">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="w-10 h-10 rounded-[12px] bg-[#FBF4E6] text-[#082D55] border border-[#EAD6B8] grid place-items-center shrink-0"
            >
              <CalendarDays size={20} />
            </span>
            <div>
              <h2 id="avs-booking-title" className="text-lg sm:text-xl font-bold text-[#0B172A] m-0">
                {isExample
                  ? ar
                    ? "تجربة موعد"
                    : "Simuler un rendez-vous"
                  : ar
                    ? "حجز موعد"
                    : en
                      ? "Book an appointment"
                      : "Planifier une rencontre"}
              </h2>
              <p className="text-xs sm:text-sm text-[#556377] m-0">
                {hasAnyBookableSlot
                  ? ar
                    ? "اختر صيغة اللقاء والموعد المناسب لك."
                    : en
                      ? "Choose your format and preferred time slot."
                      : "Choisissez le format et le créneau qui vous conviennent."
                  : ar
                    ? "التقويم مغلق حاليًا"
                    : en
                      ? "Calendar currently closed"
                      : "Agenda temporairement fermé"}
              </p>
            </div>
          </div>

          {hasAnyBookableSlot && !isExample && computedNextSlot && nextAvailableDateLabel && (
            <p
              className="flex items-center gap-2 text-xs sm:text-sm text-[#0E5C45] bg-[#EAF6F1] border border-[#B9E2D2] rounded-[12px] px-3 py-2 m-0"
              data-testid="next-available-slot"
            >
              <CalendarDays size={16} aria-hidden="true" className="shrink-0" />
              <span>
                {ar ? "أقرب موعد متاح: " : en ? "Next available: " : "Prochaine disponibilité : "}
                <strong>
                  {nextAvailableDateLabel} · <bdi dir="ltr">{computedNextSlot.startTime}</bdi>
                </strong>
              </span>
            </p>
          )}

          {hasAnyBookableSlot && avs.availability && (
            <p className="flex items-start gap-2 text-xs text-[#34465A] m-0">
              <Clock3 size={15} aria-hidden="true" className="shrink-0 mt-0.5 text-[#C9913F]" />
              <span>{avs.availability}</span>
            </p>
          )}
          {avs.availableLocationsText && (
            <p className="flex items-start gap-2 text-xs text-[#34465A] m-0">
              <MapPin size={15} aria-hidden="true" className="shrink-0 mt-0.5 text-[#C9913F]" />
              <span>{avs.availableLocationsText}</span>
            </p>
          )}
        </header>

        {hasAnyBookableSlot ? (
          <>
            {/* Desktop interactive booking selector (hidden on < 1024px where sticky bar opens full-screen sheet) */}
            <div className="hidden lg:grid gap-4">
              <fieldset>
                <legend>{ar ? "١. صيغة اللقاء" : en ? "1. Format" : "1. Format de la rencontre"}</legend>
                <div className="grid grid-cols-2 gap-2">
                  {showInPerson && (
                    <button
                      type="button"
                      className="anei-booking-choice-btn"
                      disabled={useComputedSlots && !hasInPersonInWindow}
                      aria-pressed={meetingType === "IN_PERSON"}
                      onClick={() => {
                        setMeetingType("IN_PERSON");
                        setExampleComplete(false);
                      }}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin size={16} aria-hidden="true" />
                        {ar ? "على عين المكان" : en ? "In person" : "Sur place (Présentiel)"}
                      </span>
                      {inPersonPricing && (
                        <>
                          <strong className="text-xs font-bold">
                            {formatAccessiblePrice(inPersonPricing.totalAmountMillimes, locale)}
                          </strong>
                          {inPersonPricing.platformFeeMillimes > 0 && (
                            <small className="text-[11px] opacity-80 leading-tight">
                              {ar
                                ? `منها ${formatAccessiblePrice(inPersonPricing.platformFeeMillimes, locale)} رسوم المنصة`
                                : en
                                  ? `incl. ${formatAccessiblePrice(inPersonPricing.platformFeeMillimes, locale)} platform fee`
                                  : `dont ${formatAccessiblePrice(inPersonPricing.platformFeeMillimes, locale)} de frais de plateforme`}
                            </small>
                          )}
                        </>
                      )}
                    </button>
                  )}
                  {showOnline && (
                    <button
                      type="button"
                      className="anei-booking-choice-btn"
                      disabled={useComputedSlots && !hasOnlineInWindow}
                      aria-pressed={meetingType === "ONLINE"}
                      onClick={() => {
                        setMeetingType("ONLINE");
                        setExampleComplete(false);
                      }}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Video size={16} aria-hidden="true" />
                        {ar ? "عن بعد (فيديو)" : en ? "Online (Video)" : "En ligne (Visioconférence)"}
                      </span>
                      {onlinePricing && (
                        <>
                          <strong className="text-xs font-bold">
                            {formatAccessiblePrice(onlinePricing.totalAmountMillimes, locale)}
                          </strong>
                          {onlinePricing.platformFeeMillimes > 0 && (
                            <small className="text-[11px] opacity-80 leading-tight">
                              {ar
                                ? `منها ${formatAccessiblePrice(onlinePricing.platformFeeMillimes, locale)} رسوم المنصة`
                                : en
                                  ? `incl. ${formatAccessiblePrice(onlinePricing.platformFeeMillimes, locale)} platform fee`
                                  : `dont ${formatAccessiblePrice(onlinePricing.platformFeeMillimes, locale)} de frais de plateforme`}
                            </small>
                          )}
                        </>
                      )}
                    </button>
                  )}
                </div>
              </fieldset>

              {days.some((day) => day.isEnabled) ? (
                <>
                  <fieldset>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <legend className="!mb-0">
                        {ar ? "٢. تاريخ اللقاء" : en ? "2. Date" : "2. Date de la rencontre"}
                      </legend>
                      {hasWeek2Slots && (
                        <div className="inline-flex rounded-[12px] border border-[#E5DFD3] bg-[#FAF7F2] p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setWeekIndex(0)}
                            className={`px-2 py-1 rounded-[10px] font-semibold ${weekIndex === 0 ? "bg-white text-[#082D55]" : "text-[#556377]"}`}
                          >
                            {ar ? "الأسبوع ١" : "Sem. 1"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setWeekIndex(1)}
                            className={`px-2 py-1 rounded-[10px] font-semibold ${weekIndex === 1 ? "bg-white text-[#082D55]" : "text-[#556377]"}`}
                          >
                            {ar ? "الأسبوع ٢" : "Sem. 2"}
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="anei-avs-date-options anei-booking-dates-grid">
                      {visibleDays.map((day) => (
                        <button
                          key={day.iso}
                          type="button"
                          className="anei-booking-choice-btn"
                          disabled={!day.isEnabled}
                          aria-pressed={effectiveSelectedDate === day.iso}
                          aria-label={day.fullDate}
                          onClick={() => handleDateSelect(day.iso)}
                        >
                          <span className="text-[11px]">{day.dayName}</span>
                          <strong className="text-xs">{day.dateText}</strong>
                        </button>
                      ))}
                    </div>
                  </fieldset>

                  <fieldset>
                    <legend>
                      {ar ? "٣. التوقيت (بتوقيت تونس)" : en ? "3. Time (Tunis)" : "3. Horaire (heure de Tunis)"}
                    </legend>
                    <div className="anei-avs-time-options anei-booking-times-grid">
                      {availableSlotsForDay.map((slot) => (
                        <button
                          key={slot}
                          type="button"
                          dir="ltr"
                          className="anei-booking-choice-btn"
                          aria-pressed={effectiveSelectedSlot === slot}
                          onClick={() => {
                            setSelectedSlot(slot);
                            setExampleComplete(false);
                          }}
                        >
                          {slot}
                        </button>
                      ))}
                    </div>
                  </fieldset>

                  <div className="p-3.5 rounded-[12px] bg-[#FAF7F2] border border-[#E5DFD3] grid gap-3">
                    <div aria-live="polite" className="anei-avs-selected-slot flex items-center justify-between gap-2 text-sm">
                      <div>
                        <span className="block text-xs text-[#556377]">{modeLabel}</span>
                        <strong className="text-[#0B172A]">
                          {currentDayConfig.fullDate} · <bdi dir="ltr">{effectiveSelectedSlot}</bdi>
                        </strong>
                      </div>
                      {activeRateMillimes > 0 && (
                        <div className="text-end shrink-0">
                          <strong className="block text-[#082D55] text-base">{activePriceText}</strong>
                          {activePricing.platformFeeMillimes > 0 && (
                            <span className="block text-[11px] text-[#556377]">
                              {ar
                                ? `منها ${activeFeeText} رسوم المنصة`
                                : en
                                  ? `incl. ${activeFeeText} fee`
                                  : `dont ${activeFeeText} frais`}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {exampleComplete ? (
                      <p role="status" className="p-3 rounded-[12px] bg-[#FBF4E6] text-xs text-[#0B172A] m-0">
                        {ar
                          ? "اكتملت التجربة. لم يُحجز موعد ولم يُخصم أي مبلغ."
                          : "Simulation terminée. Aucun rendez-vous n’a été réservé et aucun paiement n’a été effectué."}
                      </p>
                    ) : (
                      <button
                        type="button"
                        data-testid="booking-desktop-cta"
                        className="anei-practitioner-btn-primary w-full"
                        disabled={!canBook}
                        onClick={() =>
                          isExample
                            ? setExampleComplete(true)
                            : setModalState({ open: true, wizardMode: "compact" })
                        }
                      >
                        <CalendarDays size={18} aria-hidden="true" />
                        <span>
                          {isExample
                            ? ar
                              ? "إكمال التجربة"
                              : "Terminer la simulation"
                            : activePricing.totalAmountMillimes > 0
                              ? ar
                                ? `حجز موعد · ${activePriceText}`
                                : en
                                  ? `Book appointment · ${activePriceText}`
                                  : `Prendre rendez-vous · ${activePriceText}`
                              : ar
                                ? "حجز موعد"
                                : en
                                  ? "Book appointment"
                                  : "Prendre rendez-vous"}
                        </span>
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <p className="p-3.5 rounded-[12px] bg-[#FBF4E6] border border-[#EAD6B8] text-xs sm:text-sm text-[#34465A] m-0">
                  {ar
                    ? "لا توجد مواعيد متاحة لهذه الصيغة. اختر الصيغة الأخرى أعلاه."
                    : "Aucun créneau disponible pour ce format. Essayez l’autre format ci-dessus."}
                </p>
              )}
            </div>

            {/* Mobile inline preview prompt (points cleanly to sticky bottom bar) */}
            <div className="lg:hidden p-3.5 rounded-[12px] bg-[#FAF7F2] border border-[#E5DFD3] text-xs text-[#34465A]">
              {ar
                ? "استخدم زر الحجز أسفل الشاشة لاختيار الصيغة واليوم والتوقيت."
                : en
                  ? "Use the booking bar at the bottom to pick your format, day, and time."
                  : "Utilisez le bouton en bas de l'écran pour choisir le format, le jour et l'horaire."}
            </div>
          </>
        ) : (
          <div
            data-testid="no-slots-notice"
            className="p-4 rounded-[12px] bg-[#FAF7F2] border border-[#E5DFD3] space-y-3"
          >
            <p className="font-bold text-sm text-[#0B172A] m-0">
              {ar
                ? "لا يستقبل عائلات جديدة في الوقت الحالي"
                : en
                  ? "Not accepting new families at the moment"
                  : "Ne prend pas de nouvelles familles pour le moment"}
            </p>
            <p className="text-xs text-[#556377] m-0 leading-relaxed">
              {ar
                ? "يمكنك تصفح الدليل للعثور على ممارسين متاحين حاليًا في ولايتك."
                : en
                  ? "Browse the directory to find practitioners with open slots."
                  : "Vous pouvez consulter l’annuaire pour trouver un praticien ayant des créneaux disponibles."}
            </p>
            <Link href={directoryHref} className="anei-practitioner-btn-secondary w-full text-xs">
              {ar ? "العودة إلى الدليل" : en ? "Browse directory" : "Voir l’annuaire"}
            </Link>
          </div>
        )}

      </section>

      {/* Mobile Sticky Bottom Bar (375px / < 1024px) — only rendered when practitioner has free slots */}
      {hasAnyBookableSlot && !isExample && (
        <div className="anei-mobile-booking-bar lg:hidden" data-testid="booking-sticky-bar">
          <button
            type="button"
            onClick={() => setModalState({ open: true, wizardMode: "full" })}
            className="anei-practitioner-btn-primary w-full"
          >
            <CalendarDays size={18} aria-hidden="true" />
            <span>
              {activeRateMillimes > 0
                ? ar
                  ? `حجز موعد · ${activePriceText}`
                  : en
                    ? `Book appointment · ${activePriceText}`
                    : `Prendre rendez-vous · ${activePriceText}`
                : ar
                  ? "حجز موعد"
                  : en
                    ? "Book appointment"
                    : "Prendre rendez-vous"}
            </span>
          </button>
        </div>
      )}

      {modalState.open && !isExample && (
        <AvsBookingModal
          locale={locale}
          avs={avs}
          freeSlots={freeSlots}
          linkedChildren={linkedChildren}
          initialDate={effectiveSelectedDate}
          initialTimeSlot={effectiveSelectedSlot}
          initialMeetingType={meetingType}
          specialistRates={specialist}
          wizardMode={modalState.wizardMode}
          isOpen
          onSlotChange={(next) => {
            setMeetingType(next.meetingType);
            setSelectedDate(next.date);
            setSelectedSlot(next.slot);
          }}
          onClose={() => setModalState((prev) => ({ ...prev, open: false }))}
        />
      )}
    </>
  );
}
