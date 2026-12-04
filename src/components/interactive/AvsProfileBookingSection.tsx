"use client";

import { useState } from "react";
import { CalendarDays, Clock3, MapPin, Video } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import type { Locale } from "@/types";
import { AvsBookingModal } from "@/components/interactive/AvsBookingModal";

export type AvsProfileBookingSectionProps = {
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

export function AvsProfileBookingSection({ locale, avs }: AvsProfileBookingSectionProps) {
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

  // 7 next days
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setUTCDate(today.getUTCDate() + i + 1);
    const dayOfWeek = String(d.getUTCDay());
    const dayConfig = schedule?.[dayOfWeek];
    const isDayActive = dayConfig !== undefined ? dayConfig.enabled : d.getUTCDay() !== 0;
    const daySlots = dayConfig?.slots && dayConfig.slots.length > 0 ? dayConfig.slots : SLOTS;

    return {
      iso: d.toISOString().split("T")[0],
      dayName: d.toLocaleDateString(dateLocale, { weekday: "short", timeZone: "Africa/Tunis" }),
      dateText: d.toLocaleDateString(dateLocale, { day: "numeric", month: "numeric", timeZone: "Africa/Tunis" }),
      fullDate: d.toLocaleDateString(dateLocale, { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Tunis" }),
      isEnabled: isDayActive && !isUnavailable,
      slots: daySlots,
    };
  });

  const firstAvailableDay = days.find((d) => d.isEnabled) || days[0];
  const [selectedDate, setSelectedDate] = useState(firstAvailableDay.iso);
  const currentDayConfig = days.find((d) => d.iso === selectedDate) || firstAvailableDay;
  const availableSlotsForDay = currentDayConfig.slots;
  const [selectedSlot, setSelectedSlot] = useState(availableSlotsForDay[0] || SLOTS[1]);

  const [meetingType, setMeetingType] = useState<"IN_PERSON" | "ONLINE">(
    modalities === "ONLINE_ONLY" ? "ONLINE" : "IN_PERSON"
  );
  const [isModalOpen, setIsModalOpen] = useState(false);
  const canBook = currentDayConfig.isEnabled && availableSlotsForDay.includes(selectedSlot) && (showInPerson || showOnline);
  const modeLabel = meetingType === "ONLINE"
    ? ar ? "عن بعد (فيديو)" : "En ligne (Visioconférence)"
    : ar ? "على عين المكان" : "Sur place (Présentiel)";

  function handleDateSelect(dateIso: string) {
    setSelectedDate(dateIso);
    const dayObj = days.find((d) => d.iso === dateIso);
    if (dayObj && dayObj.slots.length > 0) {
      if (!dayObj.slots.includes(selectedSlot)) {
        setSelectedSlot(dayObj.slots[0]);
      }
    }
  }

  return (
    <section className="avs-booking-widget anei-avs-booking" id="avs-rendezvous" aria-labelledby="avs-booking-title">
      <header>
        <div className="anei-avs-booking-title">
          <span aria-hidden="true"><CalendarDays size={21} /></span>
          <h2 id="avs-booking-title">{ar ? "حجز موعد" : "Planifier une rencontre"}</h2>
        </div>
        <p>{ar ? "اختر صيغة اللقاء والموعد المناسب لك." : "Choisissez le format et le créneau qui vous conviennent."}</p>
        {!isUnavailable && avs.availability && <p className="anei-avs-availability"><Clock3 size={16} aria-hidden="true" />{avs.availability}</p>}
        {avs.availableLocationsText && <p className="anei-avs-location"><MapPin size={16} aria-hidden="true" />{avs.availableLocationsText}</p>}
      </header>
      {days.some(day => day.isEnabled) && (showInPerson || showOnline) ? (
        <>
          <fieldset>
            <legend>{ar ? "١. صيغة اللقاء" : "1. Format de la rencontre"}</legend>
            <div className="anei-avs-meeting-options">
              {showInPerson && (
                <button type="button" aria-pressed={meetingType === "IN_PERSON"} onClick={() => setMeetingType("IN_PERSON")}>
                  <MapPin size={17} aria-hidden="true" /> {ar ? "على عين المكان" : "Sur place (Présentiel)"}
                </button>
              )}
              {showOnline && (
                <button type="button" aria-pressed={meetingType === "ONLINE"} onClick={() => setMeetingType("ONLINE")}>
                  <Video size={17} aria-hidden="true" /> {ar ? "عن بعد (فيديو)" : "En ligne (Visioconférence)"}
                </button>
              )}
            </div>
          </fieldset>

          <fieldset>
            <legend>{ar ? "٢. تاريخ اللقاء" : "2. Date de la rencontre"}</legend>
            <div className="anei-avs-date-options">
              {days.map((day) => (
                <button key={day.iso} type="button" disabled={!day.isEnabled} aria-pressed={selectedDate === day.iso} aria-label={day.fullDate} onClick={() => handleDateSelect(day.iso)}>
                  <span>{day.dayName}</span><strong>{day.dateText}</strong>
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend>{ar ? "٣. التوقيت (بتوقيت تونس)" : "3. Horaire (heure de Tunis)"}</legend>
            <div className="anei-avs-time-options">
              {availableSlotsForDay.map((slot) => (
                <button key={slot} type="button" dir="ltr" aria-pressed={selectedSlot === slot} onClick={() => setSelectedSlot(slot)}>
                  {slot}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="anei-avs-booking-review">
            <div aria-live="polite" className="anei-avs-selected-slot">
              <span>{modeLabel}</span>
              <strong>{currentDayConfig.fullDate} · <bdi dir="ltr">{selectedSlot}</bdi></strong>
            </div>
            <button type="button" className="anei-avs-primary" disabled={!canBook} onClick={() => setIsModalOpen(true)}>
              <CalendarDays size={18} aria-hidden="true" />
              {ar ? "متابعة الحجز" : "Prendre ce rendez-vous"}
            </button>
          </div>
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

      {isModalOpen && (
        <AvsBookingModal
          locale={locale}
          avs={avs}
          initialDate={selectedDate}
          initialTimeSlot={`${selectedSlot} - 1h`}
          initialMeetingType={meetingType}
          lockSelection
          isOpen
          onClose={() => setIsModalOpen(false)}
        />
      )}
    </section>
  );
}
