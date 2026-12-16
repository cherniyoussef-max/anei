"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Building2,
  CalendarDays,
  CalendarOff,
  CheckCircle2,
  Clock3,
  ExternalLink,
  Home,
  MapPin,
  Plus,
  Sparkles,
  Trash2,
  Video,
} from "lucide-react";
import type { Locale } from "@/types";
import type {
  AvailabilityStatusLabel,
  AcceptedModalities,
  ExceptionReason,
  FreeSlot,
  PractitionerModality,
} from "@/server/practitioners/availability-math";

export interface AvailabilityRuleItem {
  id?: string;
  weekday: number;
  startMinute: number;
  endMinute: number;
  slotMinutes: number;
  modality: PractitionerModality;
  active: boolean;
}

export interface AvailabilityExceptionItem {
  id: string;
  startDate: string;
  endDate: string;
  allDay: boolean;
  startMinute: number | null;
  endMinute: number | null;
  reason: ExceptionReason;
  modality: PractitionerModality | null;
  labelFr: string | null;
  labelAr: string | null;
}

export interface PractitionerAvailabilityManagerProps {
  locale: Locale;
  directoryType: "AVS" | "SPECIALIST";
  profile: {
    id: string;
    displayName: string;
    slug: string | null;
    availabilityStatusLabel: AvailabilityStatusLabel;
    acceptedModalities: AcceptedModalities;
    availableLocationsText: string;
    consultationDurationMinutes: number;
  };
  initialRules: AvailabilityRuleItem[];
  initialExceptions: AvailabilityExceptionItem[];
  initialPreviewSlots: FreeSlot[];
  tunisTodayIso: string;
}

const WEEKDAYS_ORDERED = [
  { weekday: 1, fr: "Lundi", ar: "الإثنين" },
  { weekday: 2, fr: "Mardi", ar: "الثلاثاء" },
  { weekday: 3, fr: "Mercredi", ar: "الأربعاء" },
  { weekday: 4, fr: "Jeudi", ar: "الخميس" },
  { weekday: 5, fr: "Vendredi", ar: "الجمعة" },
  { weekday: 6, fr: "Samedi", ar: "السبت" },
  { weekday: 0, fr: "Dimanche", ar: "الأحد" },
] as const;

const PRESET_RANGES = [
  { id: "morning", startMinute: 8 * 60 + 30, endMinute: 12 * 60, labelFr: "Matin (08:30–12:00)", labelAr: "صباحًا (08:30–12:00)", timeText: "08:30–12:00" },
  { id: "afternoon", startMinute: 14 * 60, endMinute: 17 * 60 + 30, labelFr: "Après-midi (14:00–17:30)", labelAr: "بعد الظهر (14:00–17:30)", timeText: "14:00–17:30" },
  { id: "evening", startMinute: 17 * 60 + 30, endMinute: 19 * 60 + 30, labelFr: "Fin de journée (17:30–19:30)", labelAr: "مساءً (17:30–19:30)", timeText: "17:30–19:30" },
] as const;

const MODALITY_META: Record<
  PractitionerModality,
  { fr: string; ar: string; badgeClass: string; Icon: typeof MapPin }
> = {
  IN_PERSON: {
    fr: "Cabinet / Sur place",
    ar: "حضوري",
    badgeClass: "bg-[#EFF4FF] text-[#1745B8] border-[#C9D8FA]",
    Icon: MapPin,
  },
  ONLINE: {
    fr: "En ligne (Visio)",
    ar: "عن بعد (فيديو)",
    badgeClass: "bg-[#EAF6F1] text-[#14765A] border-[#B8E3D3]",
    Icon: Video,
  },
  HOME: {
    fr: "À domicile",
    ar: "بالمنزل",
    badgeClass: "bg-[#F6F3EE] text-[#7C4A15] border-[#E4D6C3]",
    Icon: Home,
  },
  SCHOOL: {
    fr: "À l’école",
    ar: "بالمدرسة",
    badgeClass: "bg-[#F1F4F8] text-[#2D3A4F] border-[#C9D2DF]",
    Icon: Building2,
  },
};

function fmtMin(minute: number): string {
  const hh = String(Math.floor(minute / 60)).padStart(2, "0");
  const mm = String(minute % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function parseHHMM(val: string): number | null {
  const m = val.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 24 || mm < 0 || mm >= 60) {
    return null;
  }
  const total = hh * 60 + mm;
  return total >= 0 && total <= 1440 ? total : null;
}

function addDays(dateIso: string, delta: number): string {
  const d = new Date(`${dateIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function PractitionerAvailabilityManager({
  locale,
  directoryType,
  profile,
  initialRules,
  initialExceptions,
  initialPreviewSlots,
  tunisTodayIso,
}: PractitionerAvailabilityManagerProps) {
  const ar = locale === "ar";
  const dateLocale = ar ? "ar-TN" : "fr-TN";

  const [availabilityStatusLabel, setAvailabilityStatusLabel] = useState<AvailabilityStatusLabel>(
    profile.availabilityStatusLabel,
  );
  const [acceptedModalities, setAcceptedModalities] = useState<AcceptedModalities>(
    profile.acceptedModalities,
  );
  const [availableLocationsText, setAvailableLocationsText] = useState(profile.availableLocationsText);
  const [slotMinutes, setSlotMinutes] = useState<number>(profile.consultationDurationMinutes || (directoryType === "SPECIALIST" ? 45 : 60));

  const [rules, setRules] = useState<AvailabilityRuleItem[]>(initialRules);
  const [exceptions, setExceptions] = useState<AvailabilityExceptionItem[]>(initialExceptions);
  const [previewSlots, setPreviewSlots] = useState<FreeSlot[]>(initialPreviewSlots);

  // Quick-add / custom range form state
  const [quickModality, setQuickModality] = useState<PractitionerModality>(
    profile.acceptedModalities === "ONLINE_ONLY" ? "ONLINE" : "IN_PERSON",
  );
  const [customWeekday, setCustomWeekday] = useState<number>(1);
  const [customStartTime, setCustomStartTime] = useState("09:00");
  const [customEndTime, setCustomEndTime] = useState("12:00");
  const [customModality, setCustomModality] = useState<PractitionerModality>(
    profile.acceptedModalities === "ONLINE_ONLY" ? "ONLINE" : "IN_PERSON",
  );
  const [ruleError, setRuleError] = useState("");

  // Save weekly schedule state
  const [savingRules, setSavingRules] = useState(false);
  const [rulesFeedback, setRulesFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  // Exception form state
  const [excStartDate, setExcStartDate] = useState(addDays(tunisTodayIso, 1));
  const [excEndDate, setExcEndDate] = useState(addDays(tunisTodayIso, 1));
  const [excAllDay, setExcAllDay] = useState(true);
  const [excStartTime, setExcStartTime] = useState("09:00");
  const [excEndTime, setExcEndTime] = useState("13:00");
  const [excReason, setExcReason] = useState<ExceptionReason>("HOLIDAY");
  const [excModality, setExcModality] = useState<"ALL" | PractitionerModality>("ALL");
  const [excLabel, setExcLabel] = useState("");
  const [savingException, setSavingException] = useState(false);
  const [deletingExceptionId, setDeletingExceptionId] = useState<string | null>(null);
  const [excFeedback, setExcFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  // Preview filter
  const [previewModalityFilter, setPreviewModalityFilter] = useState<"ALL" | PractitionerModality>("ALL");

  const availableModalitiesForProfile: PractitionerModality[] = useMemo(() => {
    if (directoryType === "AVS") {
      return ["IN_PERSON", "ONLINE", "HOME", "SCHOOL"];
    }
    return ["IN_PERSON", "ONLINE", "HOME", "SCHOOL"];
  }, [directoryType]);

  function hasOverlap(candidate: { weekday: number; modality: PractitionerModality; startMinute: number; endMinute: number }): boolean {
    return rules.some(
      (r) =>
        r.active &&
        r.weekday === candidate.weekday &&
        r.modality === candidate.modality &&
        candidate.startMinute < r.endMinute &&
        candidate.endMinute > r.startMinute,
    );
  }

  function addRuleRange(candidate: {
    weekday: number;
    modality: PractitionerModality;
    startMinute: number;
    endMinute: number;
    slotMinutes: number;
  }) {
    setRuleError("");
    setRulesFeedback(null);

    if (candidate.endMinute <= candidate.startMinute) {
      setRuleError(
        ar
          ? "يجب أن يكون وقت النهاية بعد وقت البداية."
          : "L’heure de fin doit être postérieure à l’heure de début.",
      );
      return;
    }
    if (candidate.endMinute - candidate.startMinute < candidate.slotMinutes) {
      setRuleError(
        ar
          ? `يجب أن تغطي الفترة مدة حصة واحدة على الأقل (${candidate.slotMinutes} دقيقة).`
          : `La plage doit couvrir au moins une séance (${candidate.slotMinutes} min).`,
      );
      return;
    }
    if (hasOverlap(candidate)) {
      setRuleError(
        ar
          ? "توجد فترة متداخلة لنفس اليوم ونفس الصيغة."
          : "Cette plage chevauche une disponibilité existante pour le même jour et la même modalité.",
      );
      return;
    }

    setRules((prev) =>
      [
        ...prev,
        {
          weekday: candidate.weekday,
          startMinute: candidate.startMinute,
          endMinute: candidate.endMinute,
          slotMinutes: candidate.slotMinutes,
          modality: candidate.modality,
          active: true,
        },
      ].sort((a, b) =>
        a.weekday !== b.weekday
          ? a.weekday - b.weekday
          : a.startMinute !== b.startMinute
            ? a.startMinute - b.startMinute
            : a.modality.localeCompare(b.modality),
      ),
    );
  }

  function handleCustomAdd(e: React.FormEvent) {
    e.preventDefault();
    const startMinute = parseHHMM(customStartTime);
    const endMinute = parseHHMM(customEndTime);
    if (startMinute === null || endMinute === null) {
      setRuleError(ar ? "صيغة الوقت غير صالحة." : "Format horaire invalide.");
      return;
    }
    addRuleRange({
      weekday: customWeekday,
      modality: customModality,
      startMinute,
      endMinute,
      slotMinutes,
    });
  }

  function removeRuleAt(indexInFullList: number) {
    setRuleError("");
    setRulesFeedback(null);
    setRules((prev) => prev.filter((_, idx) => idx !== indexInFullList));
  }

  async function handleSaveWeeklyRules() {
    setSavingRules(true);
    setRulesFeedback(null);
    setRuleError("");

    try {
      const res = await fetch("/api/practitioner/availability", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profileId: profile.id,
          directoryType,
          availabilityStatusLabel,
          acceptedModalities,
          availableLocationsText,
          consultationDurationMinutes: slotMinutes,
          rules: rules.map((r) => ({
            weekday: r.weekday,
            startMinute: r.startMinute,
            endMinute: r.endMinute,
            slotMinutes: r.slotMinutes,
            modality: r.modality,
            timezone: "Africa/Tunis",
            active: r.active,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (data.error === "OVERLAPPING_AVAILABILITY_RULES") {
          throw new Error(
            ar
              ? "توجد فترات متداخلة لنفس اليوم ونفس الصيغة."
              : "Deux plages horaires se chevauchent pour le même jour et la même modalité.",
          );
        }
        throw new Error(data.message || data.error || "Erreur");
      }

      setRules(data.rules ?? []);
      setPreviewSlots(data.previewSlots ?? []);
      setRulesFeedback({
        kind: "success",
        text: ar
          ? "تم حفظ جدول التوافر الأسبوعي وتحديث المواعيد المتاحة."
          : "Grille hebdomadaire enregistrée et créneaux publics mis à jour.",
      });
    } catch (err: unknown) {
      setRulesFeedback({
        kind: "error",
        text:
          err instanceof Error
            ? err.message
            : ar
              ? "تعذر حفظ التوافر."
              : "Impossible d’enregistrer les disponibilités.",
      });
    } finally {
      setSavingRules(false);
    }
  }

  async function handleAddException(e: React.FormEvent) {
    e.preventDefault();
    setSavingException(true);
    setExcFeedback(null);

    try {
      const startMinute = excAllDay ? null : parseHHMM(excStartTime);
      const endMinute = excAllDay ? null : parseHHMM(excEndTime);
      if (!excAllDay && (startMinute === null || endMinute === null || endMinute <= startMinute)) {
        throw new Error(
          ar
            ? "يرجى تحديد وقت بداية ونهاية صالحين للاستثناء."
            : "Veuillez indiquer une plage horaire valide pour l’exception.",
        );
      }
      if (excEndDate < excStartDate) {
        throw new Error(
          ar
            ? "تاريخ النهاية يجب أن يكون بعد تاريخ البداية."
            : "La date de fin doit être postérieure ou égale à la date de début.",
        );
      }

      const res = await fetch("/api/practitioner/availability/exceptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profileId: profile.id,
          directoryType,
          startDate: excStartDate,
          endDate: excEndDate,
          allDay: excAllDay,
          startMinute,
          endMinute,
          reason: excReason,
          modality: excModality === "ALL" ? null : excModality,
          labelFr: !ar && excLabel.trim() ? excLabel.trim() : null,
          labelAr: ar && excLabel.trim() ? excLabel.trim() : null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.message || data.error || "Erreur");
      }

      setExceptions((prev) =>
        [...prev, data.exception].sort((a, b) => a.startDate.localeCompare(b.startDate)),
      );
      setPreviewSlots(data.previewSlots ?? []);
      setExcLabel("");
      setExcFeedback({
        kind: "success",
        text: ar ? "تمت إضافة الاستثناء وتحديث المواعيد." : "Exception ajoutée et aperçu mis à jour.",
      });
    } catch (err: unknown) {
      setExcFeedback({
        kind: "error",
        text:
          err instanceof Error
            ? err.message
            : ar
              ? "تعذر إضافة الاستثناء."
              : "Impossible d’ajouter cette exception.",
      });
    } finally {
      setSavingException(false);
    }
  }

  async function handleDeleteException(id: string) {
    setDeletingExceptionId(id);
    setExcFeedback(null);
    try {
      const res = await fetch(
        `/api/practitioner/availability/exceptions/${encodeURIComponent(id)}?profileId=${encodeURIComponent(profile.id)}&directoryType=${encodeURIComponent(directoryType)}`,
        { method: "DELETE" },
      );
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Erreur");
      }
      setExceptions((prev) => prev.filter((item) => item.id !== id));
      setPreviewSlots(data.previewSlots ?? []);
      setExcFeedback({
        kind: "success",
        text: ar ? "تم حذف الاستثناء." : "Exception supprimée.",
      });
    } catch {
      setExcFeedback({
        kind: "error",
        text: ar ? "تعذر حذف الاستثناء." : "Impossible de supprimer l’exception.",
      });
    } finally {
      setDeletingExceptionId(null);
    }
  }

  // Group next 7 days starting from tunisTodayIso
  const next7DaysPreview = useMemo(() => {
    const filtered =
      previewModalityFilter === "ALL"
        ? previewSlots
        : previewSlots.filter((s) => s.modality === previewModalityFilter);

    return Array.from({ length: 7 }, (_, i) => {
      const dateIso = addDays(tunisTodayIso, i);
      const d = new Date(`${dateIso}T12:00:00Z`);
      const slots = filtered.filter((s) => s.date === dateIso);
      return {
        dateIso,
        weekdayLabel: d.toLocaleDateString(dateLocale, { weekday: "long", timeZone: "Africa/Tunis" }),
        shortDateLabel: d.toLocaleDateString(dateLocale, { day: "numeric", month: "short", timeZone: "Africa/Tunis" }),
        slots,
      };
    });
  }, [previewSlots, previewModalityFilter, tunisTodayIso, dateLocale]);

  const publicProfileHref = profile.slug
    ? directoryType === "SPECIALIST"
      ? `/${locale}/specialistes/${profile.slug}`
      : `/${locale}/avs/${profile.slug}`
    : null;

  return (
    <div className="space-y-6" dir={ar ? "rtl" : "ltr"}>
      {/* Header */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#DFE5EE] pb-5">
        <div className="space-y-1">
          <span className="text-xs font-bold uppercase tracking-wider text-[#2559D6]">
            {directoryType === "SPECIALIST"
              ? ar
                ? "مساحة الأخصائي · الجدول الزمني"
                : "Espace Spécialiste · Agenda"
              : ar
                ? "مساحة مرافق الحياة المدرسية · الجدول الزمني"
                : "Espace AVS · Agenda"}
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-[#0B172A] sm:text-3xl">
            {ar ? "إدارة التوافر والمواعيد" : "Gestion des disponibilités"}
          </h1>
          <p className="text-sm text-[#68758A] max-w-2xl">
            {ar ? (
              <>
                اضبط فترات عملك الأسبوعية حسب الصيغة، وأضف العطل والاستثناءات بتوقيت تونس{" "}
                <bdi dir="ltr" className="whitespace-nowrap">(Africa/Tunis)</bdi>.
              </>
            ) : (
              <>
                Configurez vos plages horaires hebdomadaires par modalité et vos jours d’absence à l’heure de Tunis{" "}
                <bdi dir="ltr" className="whitespace-nowrap">(Africa/Tunis)</bdi>.
              </>
            )}
          </p>
        </div>

        {publicProfileHref && (
          <Link
            href={publicProfileHref}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[9px] border border-[#C9D2DF] bg-white px-4 py-2 text-sm font-semibold text-[#0B172A] transition-colors duration-150 hover:bg-[#F1F4F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
          >
            <span>{ar ? "معاينة ملفي العام" : "Voir ma fiche publique"}</span>
            <ExternalLink size={16} aria-hidden="true" />
          </Link>
        )}
      </header>

      {/* General status & modality bar */}
      <section
        aria-labelledby="availability-general-heading"
        className="rounded-[12px] border border-[#DFE5EE] bg-white p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="availability-general-heading" className="text-base font-bold text-[#0B172A]">
              {ar ? "الإعدادات العامة للاستقبال" : "Paramètres généraux de réception"}
            </h2>
            <p className="text-xs text-[#68758A]">
              {ar
                ? "تُحدّد هذه الإعدادات حالة ملفك في الدليل وصيغ اللقاء المقبولة."
                : "Ces réglages contrôlent votre statut dans l’annuaire et la durée par défaut d’une séance."}
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold border ${
              availabilityStatusLabel === "UNAVAILABLE"
                ? "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]"
                : "bg-[#EAF6F1] text-[#14765A] border-[#B8E3D3]"
            }`}
          >
            <Clock3 size={14} aria-hidden="true" />
            <span>
              {availabilityStatusLabel === "UNAVAILABLE"
                ? ar
                  ? "غير متاح مؤقتًا"
                  : "Indisponible temporairement"
                : ar
                  ? "الحجز مفعّل"
                  : "Ouvert aux réservations"}
            </span>
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <label htmlFor="avail-status-select" className="block text-xs font-semibold text-[#2D3A4F]">
              {ar ? "حالة التوافر" : "Statut de disponibilité"}
            </label>
            <select
              id="avail-status-select"
              value={availabilityStatusLabel}
              onChange={(e) => setAvailabilityStatusLabel(e.target.value as AvailabilityStatusLabel)}
              className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A] focus:border-[#2559D6] focus:outline-2 focus:outline-offset-1 focus:outline-[#2559D6]"
            >
              <option value="IMMEDIATE_FULL_TIME">
                {ar ? "متاح فورًا (دوام كامل)" : "Disponible (Temps plein)"}
              </option>
              <option value="WEEKDAYS">{ar ? "أيام الأسبوع" : "Jours de semaine"}</option>
              <option value="WEEKENDS_AND_EVENINGS">
                {ar ? "المساء ونهاية الأسبوع" : "Soirées & Week-ends"}
              </option>
              <option value="UNAVAILABLE">{ar ? "غير متاح حاليًا" : "Indisponible"}</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="avail-modalities-select" className="block text-xs font-semibold text-[#2D3A4F]">
              {ar ? "صيغ المقابلة المقبولة" : "Modalités acceptées"}
            </label>
            <select
              id="avail-modalities-select"
              value={acceptedModalities}
              onChange={(e) => setAcceptedModalities(e.target.value as AcceptedModalities)}
              className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A] focus:border-[#2559D6] focus:outline-2 focus:outline-offset-1 focus:outline-[#2559D6]"
            >
              <option value="BOTH">{ar ? "حضوري وعن بعد" : "Présentiel & En ligne"}</option>
              <option value="IN_PERSON_ONLY">{ar ? "حضوري فقط" : "Présentiel uniquement"}</option>
              <option value="ONLINE_ONLY">{ar ? "عن بعد فقط" : "En ligne uniquement"}</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="avail-duration-select" className="block text-xs font-semibold text-[#2D3A4F]">
              {ar ? "مدة الحصة الافتراضية" : "Durée d’un créneau"}
            </label>
            <select
              id="avail-duration-select"
              value={slotMinutes}
              onChange={(e) => setSlotMinutes(Number(e.target.value))}
              className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A] focus:border-[#2559D6] focus:outline-2 focus:outline-offset-1 focus:outline-[#2559D6]"
            >
              <option value={30}>{ar ? "30 دقيقة" : "30 min"}</option>
              <option value={45}>{ar ? "45 دقيقة" : "45 min"}</option>
              <option value={60}>{ar ? "60 دقيقة" : "60 min"}</option>
              <option value={90}>{ar ? "90 دقيقة" : "90 min"}</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="avail-locations-input" className="block text-xs font-semibold text-[#2D3A4F]">
              {ar ? "مناطق التنقل / العيادة" : "Zones d’intervention / Cabinet"}
            </label>
            <input
              id="avail-locations-input"
              type="text"
              value={availableLocationsText}
              onChange={(e) => setAvailableLocationsText(e.target.value)}
              maxLength={500}
              placeholder={ar ? "مثال: تونس، أريانة، المرسى" : "Ex : Grand Tunis, La Marsa"}
              className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A] placeholder:text-[#68758A] focus:border-[#2559D6] focus:outline-2 focus:outline-offset-1 focus:outline-[#2559D6]"
            />
          </div>
        </div>
      </section>

      {/* Weekly Grid */}
      <section
        aria-labelledby="weekly-grid-heading"
        className="rounded-[12px] border border-[#DFE5EE] bg-white p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 id="weekly-grid-heading" className="text-lg font-bold text-[#0B172A]">
              {ar ? "الجدول الأسبوعي للفترات" : "Grille hebdomadaire des créneaux"}
            </h2>
            <p className="text-xs text-[#68758A]">
              {ar
                ? "اضغط لإضافة فترة سريعة أو أنشئ فترة مخصصة لكل يوم ولكل صيغة."
                : "Ajoutez des plages en un geste ou définissez une plage personnalisée par jour et modalité."}
            </p>
          </div>

          {/* Quick-tap modality selector */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[#2D3A4F]">
              {ar ? "صيغة الإضافة السريعة:" : "Modalité d’ajout rapide :"}
            </span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={ar ? "صيغة الإضافة السريعة" : "Modalité d’ajout rapide"}>
              {availableModalitiesForProfile.map((mod) => {
                const meta = MODALITY_META[mod];
                const ModIcon = meta.Icon;
                const active = quickModality === mod;
                return (
                  <button
                    key={mod}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setQuickModality(mod)}
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] border px-2.5 py-1.5 text-xs font-semibold transition-colors duration-150 active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2559D6] ${
                      active
                        ? "border-[#2559D6] bg-[#2559D6] text-white"
                        : "border-[#DFE5EE] bg-[#F6F8FB] text-[#2D3A4F] hover:bg-[#EDF1F7]"
                    }`}
                  >
                    <ModIcon size={14} aria-hidden="true" />
                    <span>{ar ? meta.ar : meta.fr}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Custom range builder */}
        <form
          onSubmit={handleCustomAdd}
          className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-4 space-y-3"
        >
          <div className="text-xs font-bold uppercase tracking-wider text-[#2D3A4F]">
            {ar ? "إضافة فترة مخصصة" : "Ajouter une plage horaire personnalisée"}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
            <div className="space-y-1">
              <label htmlFor="rule-weekday" className="block text-xs font-medium text-[#2D3A4F]">
                {ar ? "اليوم" : "Jour"}
              </label>
              <select
                id="rule-weekday"
                value={customWeekday}
                onChange={(e) => setCustomWeekday(Number(e.target.value))}
                className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A]"
              >
                {WEEKDAYS_ORDERED.map((d) => (
                  <option key={d.weekday} value={d.weekday}>
                    {ar ? d.ar : d.fr}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="rule-modality" className="block text-xs font-medium text-[#2D3A4F]">
                {ar ? "الصيغة" : "Modalité"}
              </label>
              <select
                id="rule-modality"
                value={customModality}
                onChange={(e) => setCustomModality(e.target.value as PractitionerModality)}
                className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A]"
              >
                {availableModalitiesForProfile.map((mod) => (
                  <option key={mod} value={mod}>
                    {ar ? MODALITY_META[mod].ar : MODALITY_META[mod].fr}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="rule-start" className="block text-xs font-medium text-[#2D3A4F]">
                {ar ? "من الساعة" : "De"}
              </label>
              <input
                id="rule-start"
                type="time"
                dir="ltr"
                value={customStartTime}
                onChange={(e) => setCustomStartTime(e.target.value)}
                className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm tabular-nums text-[#0B172A]"
                required
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="rule-end" className="block text-xs font-medium text-[#2D3A4F]">
                {ar ? "إلى الساعة" : "À"}
              </label>
              <input
                id="rule-end"
                type="time"
                dir="ltr"
                value={customEndTime}
                onChange={(e) => setCustomEndTime(e.target.value)}
                className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm tabular-nums text-[#0B172A]"
                required
              />
            </div>

            <button
              type="submit"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] bg-[#0B172A] px-4 py-2 text-sm font-semibold text-white transition-transform duration-150 hover:bg-[#172844] active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
            >
              <Plus size={16} aria-hidden="true" />
              <span>{ar ? "إضافة الفترة" : "Ajouter"}</span>
            </button>
          </div>

          {ruleError && (
            <p role="alert" className="flex items-center gap-2 text-xs font-semibold text-[#B91C1C]">
              <AlertCircle size={14} aria-hidden="true" />
              <span>{ruleError}</span>
            </p>
          )}
        </form>

        {/* 7-day rows */}
        <div className="divide-y divide-[#DFE5EE] rounded-[10px] border border-[#DFE5EE] overflow-hidden">
          {WEEKDAYS_ORDERED.map((day) => {
            const dayRules = rules
              .map((r, originalIdx) => ({ r, originalIdx }))
              .filter(({ r }) => r.weekday === day.weekday && r.active);

            return (
              <div
                key={day.weekday}
                data-weekday={day.weekday}
                className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between bg-white"
              >
                <div className="flex items-center justify-between lg:w-44 shrink-0">
                  <div>
                    <h3 className="text-sm font-bold text-[#0B172A]">{ar ? day.ar : day.fr}</h3>
                    <span className="text-xs text-[#68758A]">
                      {dayRules.length > 0
                        ? ar
                          ? `${dayRules.length} فترة`
                          : `${dayRules.length} plage${dayRules.length > 1 ? "s" : ""}`
                        : ar
                          ? "يوم راحة"
                          : "Fermé"}
                    </span>
                  </div>
                </div>

                <div className="flex-1 flex flex-wrap items-center gap-2 min-w-0">
                  {dayRules.map(({ r, originalIdx }) => {
                    const meta = MODALITY_META[r.modality];
                    const ModIcon = meta.Icon;
                    const rangeText = `${fmtMin(r.startMinute)}–${fmtMin(r.endMinute)}`;
                    return (
                      <div
                        key={`${r.weekday}-${r.modality}-${r.startMinute}-${r.endMinute}-${originalIdx}`}
                        className={`inline-flex items-center gap-2 rounded-[8px] border ps-3 pe-1 py-1 text-xs font-semibold ${meta.badgeClass}`}
                      >
                        <ModIcon size={13} aria-hidden="true" className="shrink-0" />
                        <span className="whitespace-nowrap">{ar ? meta.ar : meta.fr}</span>
                        <span dir="ltr" className="tabular-nums font-bold whitespace-nowrap">
                          {rangeText}
                        </span>
                        <span dir="ltr" className="text-[11px] opacity-80 tabular-nums whitespace-nowrap">
                          ({r.slotMinutes}m)
                        </span>
                        <button
                          type="button"
                          onClick={() => removeRuleAt(originalIdx)}
                          aria-label={
                            ar
                              ? `حذف فترة ${rangeText} ليوم ${day.ar}`
                              : `Supprimer la plage ${rangeText} du ${day.fr}`
                          }
                          className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[6px] hover:bg-black/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2559D6]"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}

                  {/* Quick preset chips */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {PRESET_RANGES.map((preset) => {
                      const alreadyAdded = rules.some(
                        (r) =>
                          r.active &&
                          r.weekday === day.weekday &&
                          r.modality === quickModality &&
                          preset.startMinute < r.endMinute &&
                          preset.endMinute > r.startMinute,
                      );
                      if (alreadyAdded) return null;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() =>
                            addRuleRange({
                              weekday: day.weekday,
                              modality: quickModality,
                              startMinute: preset.startMinute,
                              endMinute: preset.endMinute,
                              slotMinutes,
                            })
                          }
                          className="inline-flex min-h-[38px] items-center rounded-[8px] border border-dashed border-[#C9D2DF] bg-[#F6F8FB] px-2.5 py-1 text-xs font-medium text-[#2D3A4F] transition-colors duration-150 hover:border-[#2559D6] hover:text-[#2559D6] active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2559D6]"
                        >
                          <span dir="ltr" className="inline-flex items-center gap-1 whitespace-nowrap">
                            <Plus size={12} aria-hidden="true" />
                            <span className="tabular-nums">{preset.timeText}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pt-2">
          <div aria-live="polite" className="min-h-[24px]">
            {rulesFeedback && (
              <p
                role="status"
                className={`inline-flex items-center gap-1.5 text-sm font-semibold ${
                  rulesFeedback.kind === "success" ? "text-[#14765A]" : "text-[#B91C1C]"
                }`}
              >
                {rulesFeedback.kind === "success" ? (
                  <CheckCircle2 size={16} aria-hidden="true" />
                ) : (
                  <AlertCircle size={16} aria-hidden="true" />
                )}
                <span>{rulesFeedback.text}</span>
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={savingRules}
            onClick={handleSaveWeeklyRules}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[9px] bg-[#2559D6] px-6 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1745B8] disabled:opacity-60 active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
          >
            <CalendarDays size={16} aria-hidden="true" />
            <span>
              {savingRules
                ? ar
                  ? "جارٍ الحفظ..."
                  : "Enregistrement..."
                : ar
                  ? "حفظ التوافر الأسبوعي"
                  : "Enregistrer les disponibilités"}
            </span>
          </button>
        </div>
      </section>

      {/* Exceptions + 7-Day Free Slots Preview */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Exceptions List & Form */}
        <section
          aria-labelledby="exceptions-heading"
          className="lg:col-span-6 rounded-[12px] border border-[#DFE5EE] bg-white p-5 sm:p-6 space-y-5"
        >
          <div>
            <h2 id="exceptions-heading" className="text-lg font-bold text-[#0B172A]">
              {ar ? "العطل والاستثناءات" : "Jours fériés & exceptions"}
            </h2>
            <p className="text-xs text-[#68758A]">
              {ar
                ? "أغلق يومًا أو فترة محددة (عطلة، إجازة) أو أضف فتحًا استثنائيًا."
                : "Bloquez un jour férié ou une absence, ou ouvrez une plage exceptionnelle."}
            </p>
          </div>

          <form onSubmit={handleAddException} className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="exc-reason" className="block text-xs font-medium text-[#2D3A4F]">
                  {ar ? "النوع" : "Type"}
                </label>
                <select
                  id="exc-reason"
                  value={excReason}
                  onChange={(e) => setExcReason(e.target.value as ExceptionReason)}
                  className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A]"
                >
                  <option value="HOLIDAY">{ar ? "عطلة رسمية" : "Jour férié / Congé"}</option>
                  <option value="UNAVAILABLE">{ar ? "غير متاح" : "Indisponibilité"}</option>
                  <option value="EXTRA">{ar ? "فتح استثنائي" : "Ouverture exceptionnelle"}</option>
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="exc-modality" className="block text-xs font-medium text-[#2D3A4F]">
                  {ar ? "الصيغة المعنية" : "Modalité concernée"}
                </label>
                <select
                  id="exc-modality"
                  value={excModality}
                  onChange={(e) => setExcModality(e.target.value as "ALL" | PractitionerModality)}
                  className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A]"
                >
                  <option value="ALL">{ar ? "كل الصيغ" : "Toutes les modalités"}</option>
                  {availableModalitiesForProfile.map((mod) => (
                    <option key={mod} value={mod}>
                      {ar ? MODALITY_META[mod].ar : MODALITY_META[mod].fr}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="exc-start-date" className="block text-xs font-medium text-[#2D3A4F]">
                  {ar ? "من تاريخ" : "Date de début"}
                </label>
                <input
                  id="exc-start-date"
                  type="date"
                  dir="ltr"
                  value={excStartDate}
                  onChange={(e) => {
                    setExcStartDate(e.target.value);
                    if (e.target.value > excEndDate) setExcEndDate(e.target.value);
                  }}
                  className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm tabular-nums text-[#0B172A]"
                  required
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="exc-end-date" className="block text-xs font-medium text-[#2D3A4F]">
                  {ar ? "إلى تاريخ" : "Date de fin"}
                </label>
                <input
                  id="exc-end-date"
                  type="date"
                  dir="ltr"
                  min={excStartDate}
                  value={excEndDate}
                  onChange={(e) => setExcEndDate(e.target.value)}
                  className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm tabular-nums text-[#0B172A]"
                  required
                />
              </div>
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <input
                id="exc-all-day"
                type="checkbox"
                checked={excAllDay}
                onChange={(e) => setExcAllDay(e.target.checked)}
                className="h-5 w-5 rounded border-[#C9D2DF] text-[#2559D6] focus:ring-[#2559D6]"
              />
              <label htmlFor="exc-all-day" className="text-sm font-medium text-[#0B172A]">
                {ar ? "طوال اليوم" : "Toute la journée"}
              </label>
            </div>

            {!excAllDay && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="exc-start-time" className="block text-xs font-medium text-[#2D3A4F]">
                    {ar ? "من الساعة" : "De"}
                  </label>
                  <input
                    id="exc-start-time"
                    type="time"
                    dir="ltr"
                    value={excStartTime}
                    onChange={(e) => setExcStartTime(e.target.value)}
                    className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm tabular-nums text-[#0B172A]"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="exc-end-time" className="block text-xs font-medium text-[#2D3A4F]">
                    {ar ? "إلى الساعة" : "À"}
                  </label>
                  <input
                    id="exc-end-time"
                    type="time"
                    dir="ltr"
                    value={excEndTime}
                    onChange={(e) => setExcEndTime(e.target.value)}
                    className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm tabular-nums text-[#0B172A]"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="exc-label" className="block text-xs font-medium text-[#2D3A4F]">
                {ar ? "ملاحظة / سبب (اختياري)" : "Libellé (optionnel)"}
              </label>
              <input
                id="exc-label"
                type="text"
                maxLength={160}
                value={excLabel}
                onChange={(e) => setExcLabel(e.target.value)}
                placeholder={ar ? "مثال: عطلة مدرسية أو مؤتمر" : "Ex : Congé annuel, séminaire"}
                className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A] placeholder:text-[#68758A]"
              />
            </div>

            <button
              type="submit"
              disabled={savingException}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] bg-[#0B172A] px-4 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#172844] disabled:opacity-60 active:scale-[0.98] motion-reduce:transition-none"
            >
              <Plus size={16} aria-hidden="true" />
              <span>
                {savingException
                  ? ar
                    ? "جارٍ الإضافة..."
                    : "Ajout en cours..."
                  : ar
                    ? "إضافة الاستثناء"
                    : "Ajouter l’exception"}
              </span>
            </button>

            {excFeedback && (
              <p
                role="status"
                aria-live="polite"
                className={`flex items-center gap-1.5 text-xs font-semibold ${
                  excFeedback.kind === "success" ? "text-[#14765A]" : "text-[#B91C1C]"
                }`}
              >
                {excFeedback.kind === "success" ? (
                  <CheckCircle2 size={14} aria-hidden="true" />
                ) : (
                  <AlertCircle size={14} aria-hidden="true" />
                )}
                <span>{excFeedback.text}</span>
              </p>
            )}
          </form>

          {/* Existing exceptions */}
          {exceptions.length === 0 ? (
            <div className="rounded-[10px] border border-dashed border-[#DFE5EE] p-6 text-center space-y-1">
              <CalendarOff size={20} className="mx-auto text-[#68758A]" aria-hidden="true" />
              <p className="text-sm font-semibold text-[#0B172A]">
                {ar ? "لا توجد استثناءات مبرمجة" : "Aucune exception enregistrée"}
              </p>
              <p className="text-xs text-[#68758A]">
                {ar
                  ? "ستظهر هنا العطل وأيام الغياب المضافة."
                  : "Vos jours fériés, congés ou ouvertures exceptionnelles apparaîtront ici."}
              </p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {exceptions.map((exc) => {
                const reasonBadge =
                  exc.reason === "EXTRA"
                    ? {
                        cls: "bg-[#EAF6F1] text-[#14765A] border-[#B8E3D3]",
                        label: ar ? "فتح استثنائي" : "Ouverture extra",
                        Icon: Sparkles,
                      }
                    : exc.reason === "HOLIDAY"
                      ? {
                          cls: "bg-[#FEF7EC] text-[#B45309] border-[#FDE68A]",
                          label: ar ? "عطلة" : "Jour férié",
                          Icon: CalendarOff,
                        }
                      : {
                          cls: "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]",
                          label: ar ? "غير متاح" : "Indisponible",
                          Icon: CalendarOff,
                        };
                const ReasonIcon = reasonBadge.Icon;
                const labelText = (ar ? exc.labelAr || exc.labelFr : exc.labelFr || exc.labelAr) ?? "";

                return (
                  <li
                    key={exc.id}
                    className="flex items-center justify-between gap-3 rounded-[10px] border border-[#DFE5EE] bg-white p-3.5"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${reasonBadge.cls}`}
                        >
                          <ReasonIcon size={12} aria-hidden="true" />
                          <span>{reasonBadge.label}</span>
                        </span>
                        <span dir="ltr" className="text-xs font-bold tabular-nums text-[#0B172A]">
                          {exc.startDate === exc.endDate
                            ? exc.startDate
                            : `${exc.startDate} → ${exc.endDate}`}
                        </span>
                        {!exc.allDay && exc.startMinute != null && exc.endMinute != null && (
                          <span dir="ltr" className="text-xs tabular-nums text-[#68758A]">
                            {fmtMin(exc.startMinute)}–{fmtMin(exc.endMinute)}
                          </span>
                        )}
                      </div>
                      {(labelText || exc.modality) && (
                        <p className="text-xs text-[#68758A] truncate">
                          {labelText}
                          {labelText && exc.modality ? " · " : ""}
                          {exc.modality ? (ar ? MODALITY_META[exc.modality].ar : MODALITY_META[exc.modality].fr) : ""}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={deletingExceptionId === exc.id}
                      onClick={() => handleDeleteException(exc.id)}
                      aria-label={ar ? `حذف الاستثناء ${exc.startDate}` : `Supprimer l’exception du ${exc.startDate}`}
                      className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[8px] border border-[#DFE5EE] text-[#B91C1C] transition-colors duration-150 hover:bg-[#FEF2F2] disabled:opacity-50"
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Next 7 Days Preview */}
        <section
          aria-labelledby="preview-7days-heading"
          className="lg:col-span-6 rounded-[12px] border border-[#DFE5EE] bg-white p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 id="preview-7days-heading" className="text-lg font-bold text-[#0B172A]">
                {ar ? "معاينة المواعيد الحرة (7 أيام القادمة)" : "Aperçu des 7 prochains jours"}
              </h2>
              <p className="text-xs text-[#68758A]">
                {ar
                  ? "المواعيد المتاحة فعليًا بعد خصم العطل والحجوزات المؤكدة."
                  : "Créneaux réellement réservables (règles − exceptions − réservations)."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label={ar ? "تصفية المعاينة حسب الصيغة" : "Filtrer l’aperçu par modalité"}>
            <button
              type="button"
              aria-pressed={previewModalityFilter === "ALL"}
              onClick={() => setPreviewModalityFilter("ALL")}
              className={`min-h-[36px] rounded-[8px] border px-3 text-xs font-semibold ${
                previewModalityFilter === "ALL"
                  ? "border-[#2559D6] bg-[#2559D6] text-white"
                  : "border-[#DFE5EE] bg-[#F6F8FB] text-[#2D3A4F]"
              }`}
            >
              {ar ? "الكل" : "Toutes"}
            </button>
            {availableModalitiesForProfile.map((mod) => (
              <button
                key={mod}
                type="button"
                aria-pressed={previewModalityFilter === mod}
                onClick={() => setPreviewModalityFilter(mod)}
                className={`min-h-[36px] rounded-[8px] border px-3 text-xs font-semibold ${
                  previewModalityFilter === mod
                    ? "border-[#2559D6] bg-[#2559D6] text-white"
                    : "border-[#DFE5EE] bg-[#F6F8FB] text-[#2D3A4F]"
                }`}
              >
                {ar ? MODALITY_META[mod].ar : MODALITY_META[mod].fr}
              </button>
            ))}
          </div>

          <div className="space-y-2.5" data-testid="availability-7day-preview">
            {next7DaysPreview.map((day) => (
              <div
                key={day.dateIso}
                className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#0B172A] capitalize">
                    {day.weekdayLabel} · <bdi dir="ltr">{day.shortDateLabel}</bdi>
                  </span>
                  <span className="text-xs font-semibold text-[#68758A]">
                    {day.slots.length > 0
                      ? ar
                        ? `${day.slots.length} موعد`
                        : `${day.slots.length} créneau${day.slots.length > 1 ? "x" : ""}`
                      : ar
                        ? "مغلق"
                        : "Aucun"}
                  </span>
                </div>

                {day.slots.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {day.slots.map((slot) => {
                      const meta = MODALITY_META[slot.modality];
                      return (
                        <span
                          key={`${slot.date}-${slot.startTime}-${slot.modality}`}
                          className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-1 text-xs font-semibold ${meta.badgeClass}`}
                        >
                          <span dir="ltr" className="tabular-nums font-bold">
                            {slot.startTime}
                          </span>
                          <span className="text-[11px] opacity-85">
                            {ar ? meta.ar : meta.fr}
                          </span>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
