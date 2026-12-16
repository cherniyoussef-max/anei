"use client";

import { useState } from "react";
import { CalendarDays, Clock3, MapPin, Video } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import type { Locale } from "@/types";
import { AvsBookingModal } from "@/components/interactive/AvsBookingModal";
import type { FreeSlot } from "@/server/practitioners/availability-math";

export type AvsProfileBookingSectionProps = {
  locale: Locale;
  isExample?: boolean;
  specialist?: { inPersonMillimes: number; onlineMillimes: number; durationMinutes: number };
  freeSlots?: FreeSlot[];
  nextAvailableSlot?: FreeSlot | null;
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
}: AvsProfileBookingSectionProps) {
  const ar = locale === "ar";
  const dateLocale = ar ? "ar-TN" : locale === "en" ? "en-GB" : "fr-TN";
  // Interpret the calendar in Tunisia so server and browser agree on the booking date.
  const tunisiaDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Tunis" }).format(new Date());
  const today = new Date(`${tunisiaDate}T12:00:00Z`);

  const schedule = avs.weeklySchedule;
  const isUnavailable = avs.availabilityStatusLabel === "UNAVAILABLE";
  const modalities = avs.acceptedModalities || "BOTH";
  const showInPerson = modalities === "BOTH" || modalities === "IN_PERSON_ONLY";
  const showOnline = modalities === "BOTH" || modalities === "ONLINE_ONLY";

  // 7 next days (using real computeFreeSlots when provided, else legacy schedule for examples)
  const useComputedSlots = !isExample && Array.isArray(freeSlots);
  const windowDaysMeta = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today);
    d.setUTCDate(today.getUTCDate() + i + 1);
    return { d, iso: d.toISOString().split("T")[0] };
  });
  const windowIsoSet = new Set(windowDaysMeta.map((item) => item.iso));
  const hasInPersonInWindow = useComputedSlots
    ? freeSlots.some((slot) => windowIsoSet.has(slot.date) && slot.modality !== "ONLINE")
    : showInPerson;
  const hasOnlineInWindow = useComputedSlots
    ? freeSlots.some((slot) => windowIsoSet.has(slot.date) && slot.modality === "ONLINE")
    : showOnline;
  const hasAnyComputedSlotInWindow =
    useComputedSlots && !isUnavailable && ((showInPerson && hasInPersonInWindow) || (showOnline && hasOnlineInWindow));

  const [meetingType, setMeetingType] = useState<"IN_PERSON" | "ONLINE">(
    modalities === "ONLINE_ONLY"
      ? "ONLINE"
      : useComputedSlots && !hasInPersonInWindow && hasOnlineInWindow
        ? "ONLINE"
        : "IN_PERSON",
  );

  const days = windowDaysMeta.map(({ d, iso }) => {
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
  });

  const firstAvailableDay = days.find((d) => d.isEnabled) || days[0];
  const [selectedDate, setSelectedDate] = useState(firstAvailableDay.iso);
  const currentDayConfig =
    (days.find((d) => d.iso === selectedDate && d.isEnabled) || firstAvailableDay);
  const availableSlotsForDay = currentDayConfig.slots;
  const [selectedSlot, setSelectedSlot] = useState(availableSlotsForDay[0] || SLOTS[1]);
  const effectiveSelectedSlot = availableSlotsForDay.includes(selectedSlot)
    ? selectedSlot
    : (availableSlotsForDay[0] ?? "");
  const effectiveSelectedDate = currentDayConfig.iso;

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [exampleComplete, setExampleComplete] = useState(false);
  const specialistRate = specialist && (meetingType === "ONLINE" ? specialist.onlineMillimes : specialist.inPersonMillimes);
  const canBook =
    currentDayConfig.isEnabled &&
    Boolean(effectiveSelectedSlot) &&
    availableSlotsForDay.includes(effectiveSelectedSlot) &&
    (showInPerson || showOnline);
  const modeLabel = meetingType === "ONLINE"
    ? ar ? "عن بعد (فيديو)" : "En ligne (Visioconférence)"
    : ar ? "على عين المكان" : "Sur place (Présentiel)";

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
    if (dayObj && dayObj.slots.length > 0) {
      if (!dayObj.slots.includes(selectedSlot)) {
        setSelectedSlot(dayObj.slots[0]);
      }
    }
  }

  return (
    <section className={`avs-booking-widget anei-avs-booking${specialist || isExample ? " specialist-booking-widget" : ""}`} id="avs-rendezvous" aria-labelledby="avs-booking-title">
      <header>
        <div className="anei-avs-booking-title">
          <span aria-hidden="true"><CalendarDays size={21} /></span>
          <h2 id="avs-booking-title">{isExample ? ar ? "تجربة موعد" : "Simuler un rendez-vous" : ar ? "حجز موعد" : "Planifier une rencontre"}</h2>
        </div>
        <p>{isExample
          ? ar ? "هذه تجربة تعليمية. لا يُرسل أي طلب ولا تُجمع بيانات شخصية." : "Cette simulation n’envoie aucune demande et ne collecte aucune donnée personnelle."
          : ar ? "اختر صيغة اللقاء والموعد المناسب لك." : "Choisissez le format et le créneau qui vous conviennent."}</p>
        {!isExample && !isUnavailable && computedNextSlot && nextAvailableDateLabel && (
          <p className="anei-avs-availability" data-testid="next-available-slot">
            <CalendarDays size={16} aria-hidden="true" />
            <span>
              {ar ? "أقرب موعد متاح: " : "Prochaine disponibilité : "}
              <strong>
                {nextAvailableDateLabel} · <bdi dir="ltr">{computedNextSlot.startTime}</bdi>
              </strong>
            </span>
          </p>
        )}
        {!isUnavailable && avs.availability && <p className="anei-avs-availability"><Clock3 size={16} aria-hidden="true" />{avs.availability}</p>}
        {avs.availableLocationsText && <p className="anei-avs-location"><MapPin size={16} aria-hidden="true" />{avs.availableLocationsText}</p>}
      </header>
      {(days.some((day) => day.isEnabled) || hasAnyComputedSlotInWindow) && (showInPerson || showOnline) ? (
        <>
          <fieldset>
            <legend>{ar ? "١. صيغة اللقاء" : "1. Format de la rencontre"}</legend>
            <div className="anei-avs-meeting-options">
              {showInPerson && (
                <button type="button" aria-pressed={meetingType === "IN_PERSON"} onClick={() => { setMeetingType("IN_PERSON"); setExampleComplete(false); }}>
                  <MapPin size={17} aria-hidden="true" /> {ar ? "على عين المكان" : "Sur place (Présentiel)"}
                </button>
              )}
              {showOnline && (
                <button type="button" aria-pressed={meetingType === "ONLINE"} onClick={() => { setMeetingType("ONLINE"); setExampleComplete(false); }}>
                  <Video size={17} aria-hidden="true" /> {ar ? "عن بعد (فيديو)" : "En ligne (Visioconférence)"}
                </button>
              )}
            </div>
          </fieldset>

          {days.some((day) => day.isEnabled) ? (
            <>
              <fieldset>
                <legend>{ar ? "٢. تاريخ اللقاء" : "2. Date de la rencontre"}</legend>
                <div className="anei-avs-date-options">
                  {days.map((day) => (
                    <button key={day.iso} type="button" disabled={!day.isEnabled} aria-pressed={effectiveSelectedDate === day.iso} aria-label={day.fullDate} onClick={() => handleDateSelect(day.iso)}>
                      <span>{day.dayName}</span><strong>{day.dateText}</strong>
                    </button>
                  ))}
                </div>
              </fieldset>

              <fieldset>
                <legend>{ar ? "٣. التوقيت (بتوقيت تونس)" : "3. Horaire (heure de Tunis)"}</legend>
                <div className="anei-avs-time-options">
                  {availableSlotsForDay.map((slot) => (
                    <button key={slot} type="button" dir="ltr" aria-pressed={effectiveSelectedSlot === slot} onClick={() => { setSelectedSlot(slot); setExampleComplete(false); }}>
                      {slot}
                    </button>
                  ))}
                </div>
              </fieldset>
              <div className="anei-avs-booking-review">
                <div aria-live="polite" className="anei-avs-selected-slot">
                  <span>{modeLabel}</span>
                  <strong>{currentDayConfig.fullDate} · <bdi dir="ltr">{effectiveSelectedSlot}</bdi></strong>
                </div>
                {exampleComplete ? (
                  <p role="status" className="anei-avs-no-slots">{ar ? "اكتملت التجربة. لم يُحجز موعد ولم يُخصم أي مبلغ." : "Simulation terminée. Aucun rendez-vous n’a été réservé et aucun paiement n’a été effectué."}</p>
                ) : (
                  <button type="button" className="anei-avs-primary" disabled={!canBook} onClick={() => isExample ? setExampleComplete(true) : setIsModalOpen(true)}>
                    <CalendarDays size={18} aria-hidden="true" />
                    {isExample ? ar ? "إكمال التجربة" : "Terminer la simulation" : ar ? "متابعة الحجز" : "Prendre ce rendez-vous"}
                  </button>
                )}
              </div>
            </>
          ) : (
            <p className="anei-avs-no-slots">
              {ar
                ? "لا توجد مواعيد متاحة لهذه الصيغة. اختر الصيغة الأخرى أعلاه."
                : "Aucun créneau disponible pour ce format. Essayez l’autre format ci-dessus."}
            </p>
          )}
        </>
      ) : (
        <p className="anei-avs-no-slots">{ar ? "لا توجد مواعيد متاحة حاليًا." : "Aucun créneau n’est disponible actuellement."}</p>
      )}

      {(avs.phone || avs.email) && (
        <details className="anei-avs-contact">
          <summary>{ar ? "معلومات الاتصال المباشر" : "Coordonnées de l’accompagnant"}</summary>
          <div>
            {avs.phone && <a href={`tel:${avs.phone}`}><Icon name="phone" size={16} aria-hidden="true" /><bdi dir="ltr">{avs.phone}</bdi></a>}
            {avs.email && <a href={`mailto:${avs.email}`}><Icon name="mail" size={16} aria-hidden="true" /><bdi dir="ltr">{avs.email}</bdi></a>}
          </div>
        </details>
      )}

      {isModalOpen && !isExample && (
        <AvsBookingModal
          locale={locale}
          avs={avs}
          initialDate={effectiveSelectedDate}
          initialTimeSlot={specialist ? `${effectiveSelectedSlot} (${specialist.durationMinutes}m)` : `${effectiveSelectedSlot} - 1h`}
          specialistRateMillimes={specialistRate}
          initialMeetingType={meetingType}
          lockSelection
          isOpen
          onClose={() => setIsModalOpen(false)}
        />
      )}
    </section>
  );
}
