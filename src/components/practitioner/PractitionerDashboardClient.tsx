"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarDays, CheckCircle2, Video, Building2, AlertTriangle, X } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/shell/PageHeader";
import { SpaceStatRow } from "@/components/spaces/SpaceStatRow";
import { SegmentedFilter } from "@/components/spaces/SegmentedFilter";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatAccessiblePrice } from "@/lib/formatters";
import { isPractitionerPendingBookingStatus } from "@/server/practitioners/availability-math";
import type { Locale } from "@/types";

function isAfterSlotStartTunis(requestedDate: string, requestedTimeSlot: string): boolean {
  const match = requestedTimeSlot.match(/(\d{1,2}):(\d{2})/);
  if (!match) return false;
  const slotMin = Number(match[1]) * 60 + Number(match[2]);
  const now = new Date();
  const dateFmt = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Tunis" }).format(now);
  if (dateFmt > requestedDate) return true;
  if (dateFmt < requestedDate) return false;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Tunis",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return hour * 60 + minute >= slotMin;
}

export interface PractitionerBookingItem {
  id: string;
  parentName: string;
  parentPhone: string;
  parentEmail: string;
  parentLocation?: string | null;
  childName: string;
  childAge: number | null;
  needDescription: string;
  requestedDate: string;
  requestedTimeSlot: string;
  meetingType: string;
  paymentMode: string;
  paymentStatus: string;
  platformCommissionPercent: number;
  amountMillimes: number;
  netPractitionerPayoutMillimes: number;
  status: string;
  practitionerNotes?: string | null;
  cancellationReason?: string | null;
  cancelledAt?: Date | string | null;
  cancelledByRole?: string | null;
  refundAmountMillimes?: number | null;
  practitionerKeptMillimes?: number | null;
  platformKeptMillimes?: number | null;
  createdAt: Date | string;
}

export type PractitionerDashboardClientProps = {
  locale: Locale;
  profile: {
    id: string;
    displayName: string;
    directoryType: string;
    category: string | null;
    cityFr: string;
    cityAr: string;
    governorateFr: string;
    governorateAr: string;
    contactPhone: string | null;
    whatsappPhone: string | null;
    showPhonePublicly: boolean;
    inPersonPriceMillimes: number;
    onlineVisioPriceMillimes: number;
    consultationDurationMinutes: number;
    workplaceName: string | null;
    workplaceAddress: string | null;
    bioFr: string;
    bioAr: string;
    availabilityStatusLabel?: string;
    acceptedModalities?: string;
    availableLocationsText?: string;
    weeklySchedule?: Record<string, { enabled: boolean; slots: string[] }>;

  };
  initialBookings: PractitionerBookingItem[];
};

const DEFAULT_WEEKLY_SCHEDULE: Record<string, { enabled: boolean; slots: string[] }> = {
  "1": { enabled: true, slots: ["09:00", "10:30", "14:00", "15:30", "17:00"] },
  "2": { enabled: true, slots: ["09:00", "10:30", "14:00", "15:30", "17:00"] },
  "3": { enabled: true, slots: ["09:00", "10:30", "14:00", "15:30", "17:00"] },
  "4": { enabled: true, slots: ["09:00", "10:30", "14:00", "15:30", "17:00"] },
  "5": { enabled: true, slots: ["09:00", "10:30", "14:00", "15:30", "17:00"] },
  "6": { enabled: true, slots: ["09:00", "10:30", "12:00"] },
  "0": { enabled: false, slots: ["09:00", "10:30", "14:00"] },
};

const DAYS_ORDER = [
  { key: "1", fr: "Lundi", ar: "الإثنين" },
  { key: "2", fr: "Mardi", ar: "الثلاثاء" },
  { key: "3", fr: "Mercredi", ar: "الأربعاء" },
  { key: "4", fr: "Jeudi", ar: "الخميس" },
  { key: "5", fr: "Vendredi", ar: "الجمعة" },
  { key: "6", fr: "Samedi", ar: "السبت" },
  { key: "0", fr: "Dimanche", ar: "الأحد" },
];

const PRESET_SLOTS = [
  "08:30",
  "09:00",
  "09:30",
  "10:00",
  "10:30",
  "11:00",
  "11:30",
  "14:00",
  "14:30",
  "15:00",
  "15:30",
  "16:00",
  "16:30",
  "17:00",
  "17:30",
  "18:00",
];

export function PractitionerDashboardClient({
  locale,
  profile,
  initialBookings,
}: PractitionerDashboardClientProps) {
  const ar = locale === "ar";
  const [activeTab, setActiveTab] = useState<"bookings" | "availability" | "profile">("bookings");
  const [bookings, setBookings] = useState<PractitionerBookingItem[]>(initialBookings);

  // Profile Form state
  const [contactPhone, setContactPhone] = useState(profile.contactPhone || "+216 ");
  const [whatsappPhone, setWhatsappPhone] = useState(profile.whatsappPhone || "+216 ");
  const [showPhonePublicly, setShowPhonePublicly] = useState(profile.showPhonePublicly);
  const [inPersonPriceTnd, setInPersonPriceTnd] = useState(Math.round(profile.inPersonPriceMillimes / 1000));
  const [onlinePriceTnd, setOnlinePriceTnd] = useState(Math.round(profile.onlineVisioPriceMillimes / 1000));
  const [workplaceName, setWorkplaceName] = useState(profile.workplaceName || "");
  const [workplaceAddress, setWorkplaceAddress] = useState(profile.workplaceAddress || "");
  const [bioFr, setBioFr] = useState(profile.bioFr || "");
  const [bioAr, setBioAr] = useState(profile.bioAr || "");

  // Availability & Weekly Schedule State
  const [availabilityStatusLabel, setAvailabilityStatusLabel] = useState<string>(
    profile.availabilityStatusLabel || "IMMEDIATE_FULL_TIME"
  );
  const [acceptedModalities, setAcceptedModalities] = useState<string>(
    profile.acceptedModalities || "BOTH"
  );
  const [availableLocationsText, setAvailableLocationsText] = useState<string>(
    profile.availableLocationsText || ""
  );
  const [weeklySchedule, setWeeklySchedule] = useState<Record<string, { enabled: boolean; slots: string[] }>>(
    profile.weeklySchedule && Object.keys(profile.weeklySchedule).length > 0
      ? profile.weeklySchedule
      : DEFAULT_WEEKLY_SCHEDULE
  );

  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState("");
  const [savingAvailability, setSavingAvailability] = useState(false);
  const [availabilityMsg, setAvailabilityMsg] = useState("");
  const [bookingError, setBookingError] = useState("");
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [cancelTargetBooking, setCancelTargetBooking] = useState<PractitionerBookingItem | null>(null);
  const [cancelReasonInput, setCancelReasonInput] = useState("");
  const [cancelDialogError, setCancelDialogError] = useState("");
  const [noShowTargetBooking, setNoShowTargetBooking] = useState<PractitionerBookingItem | null>(null);

  // Financial Metrics
  const completedBookings = bookings.filter((b) => b.status === "COMPLETED");
  const inPersonCount = bookings.filter((b) => b.meetingType === "IN_PERSON" || b.paymentMode === "PAY_ON_SITE").length;
  const onlineVisioCount = bookings.filter((b) => b.meetingType === "ONLINE" || b.meetingType === "ONLINE_VISIO").length;

  const pendingBookings = bookings.filter((b) => isPractitionerPendingBookingStatus(b.status));

  async function handleBookingAction(bookingId: string, action: "CONFIRM" | "DECLINE" | "COMPLETE") {
    setBookingError("");
    setActionLoadingId(bookingId);
    try {
      const res = await fetch(`/api/practitioner/bookings/${bookingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error);
      setBookings(previous => previous.map(booking => booking.id === bookingId ? { ...booking, status: data.booking.status } : booking));
    } catch {
      setBookingError(ar ? "تعذّر تحديث الموعد. أعد تحميل الصفحة وحاول مجددًا." : "Le rendez-vous n’a pas pu être mis à jour. Actualisez la page et réessayez.");
    } finally {
      setActionLoadingId(null);
    }
  }

  async function handleConfirmPractitionerCancel() {
    if (!cancelTargetBooking) return;
    const reason = cancelReasonInput.trim();
    if (!reason) {
      setCancelDialogError(ar ? "يرجى ذكر سبب الإلغاء." : "Veuillez indiquer un motif d'annulation.");
      return;
    }
    setCancelDialogError("");
    setActionLoadingId(cancelTargetBooking.id);
    try {
      const res = await fetch(`/api/practitioner/bookings/${cancelTargetBooking.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "CANCEL", reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "CANCEL_FAILED");
      setBookings((prev) =>
        prev.map((item) =>
          item.id === cancelTargetBooking.id
            ? {
                ...item,
                status: "CANCELLED",
                paymentStatus: data.booking?.paymentStatus ?? item.paymentStatus,
                cancellationReason: "PRACTITIONER",
                cancelledByRole: "PRACTITIONER",
                practitionerNotes: reason,
                refundAmountMillimes: data.booking?.refundAmountMillimes ?? item.refundAmountMillimes,
                practitionerKeptMillimes: 0,
                platformKeptMillimes: 0,
                netPractitionerPayoutMillimes: 0,
              }
            : item,
        ),
      );
      setCancelTargetBooking(null);
      setCancelReasonInput("");
    } catch {
      setCancelDialogError(ar ? "تعذّر إلغاء الموعد." : "Impossible d'annuler ce rendez-vous.");
    } finally {
      setActionLoadingId(null);
    }
  }

  async function handleConfirmNoShow() {
    if (!noShowTargetBooking) return;
    setBookingError("");
    setActionLoadingId(noShowTargetBooking.id);
    try {
      const res = await fetch(`/api/practitioner/bookings/${noShowTargetBooking.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "NO_SHOW" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "NO_SHOW_FAILED");
      setBookings((prev) =>
        prev.map((item) =>
          item.id === noShowTargetBooking.id
            ? {
                ...item,
                status: "COMPLETED",
                cancellationReason: "NO_SHOW",
                cancelledByRole: "PRACTITIONER",
                refundAmountMillimes: 0,
              }
            : item,
        ),
      );
      setNoShowTargetBooking(null);
    } catch {
      setBookingError(ar ? "تعذّر تسجيل الغياب." : "Impossible d'enregistrer l'absence pour ce rendez-vous.");
    } finally {
      setActionLoadingId(null);
    }
  }

  async function handleProfileSave(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setProfileMsg("");

    try {
      const res = await fetch("/api/practitioner/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contactPhone: contactPhone.trim() !== "+216" ? contactPhone : null,
          whatsappPhone: whatsappPhone.trim() !== "+216" ? whatsappPhone : null,
          showPhonePublicly,
          inPersonPriceMillimes: inPersonPriceTnd * 1000,
          onlineVisioPriceMillimes: onlinePriceTnd * 1000,
          workplaceName: workplaceName || null,
          workplaceAddress: workplaceAddress || null,
          bioFr,
          bioAr,
        }),
      });

      const json = await res.json();
      if (res.ok && json.ok) {
        setProfileMsg(ar ? "تم حفظ التعديلات بنجاح." : "Profil et tarifs mis à jour avec succès.");
      } else {
        setProfileMsg(json.message || "Erreur de sauvegarde");
      }
    } catch {
      setProfileMsg("Erreur réseau");
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleAvailabilitySave(e: React.FormEvent) {
    e.preventDefault();
    setSavingAvailability(true);
    setAvailabilityMsg("");

    try {
      const res = await fetch("/api/practitioner/availability", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          availabilityStatusLabel,
          acceptedModalities,
          availableLocationsText,
          weeklySchedule,
          contactPhone: contactPhone.trim() !== "+216" ? contactPhone : null,
          whatsappPhone: whatsappPhone.trim() !== "+216" ? whatsappPhone : null,
        }),
      });

      const json = await res.json();
      if (res.ok && json.ok) {
        setAvailabilityMsg(
          ar ? "تم حفظ وتحديث جدول المواعيد والمناطق بنجاح." : "Disponibilités et zones d'intervention enregistrées avec succès."
        );
      } else {
        setAvailabilityMsg(json.message || json.error || "Erreur de sauvegarde");
      }
    } catch {
      setAvailabilityMsg("Erreur réseau");
    } finally {
      setSavingAvailability(false);
    }
  }

  function toggleDay(dayKey: string) {
    setWeeklySchedule((prev) => {
      const current = prev[dayKey] || { enabled: false, slots: [] };
      return {
        ...prev,
        [dayKey]: {
          ...current,
          enabled: !current.enabled,
        },
      };
    });
  }

  function removeSlot(dayKey: string, slotToRemove: string) {
    setWeeklySchedule((prev) => {
      const current = prev[dayKey] || { enabled: true, slots: [] };
      return {
        ...prev,
        [dayKey]: {
          ...current,
          slots: current.slots.filter((s) => s !== slotToRemove),
        },
      };
    });
  }

  function addSlot(dayKey: string, slotToAdd: string) {
    if (!slotToAdd) return;
    setWeeklySchedule((prev) => {
      const current = prev[dayKey] || { enabled: true, slots: [] };
      if (current.slots.includes(slotToAdd)) return prev;
      const newSlots = [...current.slots, slotToAdd].sort();
      return {
        ...prev,
        [dayKey]: {
          ...current,
          enabled: true,
          slots: newSlots,
        },
      };
    });
  }

  return (
    <div className="space-y-6" dir={ar ? "rtl" : "ltr"}>
      {bookingError && (
        <p role="alert" className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] p-3 text-sm text-[#B91C1C]">
          {bookingError}
        </p>
      )}

      <PageHeader
        locale={locale}
        eyebrow={
          profile.directoryType === "SPECIALIST"
            ? ar
              ? "فضاء الأخصائي · الاستشارات"
              : "Espace spécialiste · Consultations"
            : ar
              ? "فضاء المرافق المدرسي · الاستشارات"
              : "Espace AVS · Consultations"
        }
        title={profile.displayName}
        description={
          ar
            ? "إدارة طلبات الاستشارات الحضورية وعن بعد."
            : "Consultez vos demandes de rendez-vous en cabinet et à distance."
        }
        secondaryAction={{
          label: ar ? "معاينة ملفي في الدليل" : "Voir ma fiche publique",
          href: `/${locale}/${profile.directoryType === "SPECIALIST" ? "specialistes" : "avs"}`,
          icon: <Icon name="user" size={14} />,
        }}
      />

      <SpaceStatRow
        stats={[
          {
            key: "inperson",
            icon: Building2,
            label: ar ? "الحصص بالعيادة" : "Séances Cabinet",
            value: inPersonCount,
            sub: ar ? "0% اقتطاع" : "0% commission ANEI",
          },
          {
            key: "online",
            icon: Video,
            label: ar ? "استشارات مرئية" : "Téléconsultations",
            value: onlineVisioCount,
          },
          {
            key: "completed",
            icon: CheckCircle2,
            label: ar ? "الجلسات المكتملة" : "Séances terminées",
            value: completedBookings.length,
          },
        ]}
        emptyHint={{
          text: ar
            ? "لا توجد حجوزات مسجلة حتى الآن. تأكد من إعداد توافرك الأسبوعي."
            : "Aucune consultation enregistrée pour le moment. Pensez à configurer vos disponibilités.",
          actionLabel: ar ? "ضبط التوافر" : "Mes disponibilités",
          actionHref: `/${locale}/${profile.directoryType === "SPECIALIST" ? "specialist/disponibilites" : "avs/espace/disponibilites"}`,
        }}
      />

      {/* Pending Requests Alert Banner */}
      {pendingBookings.length > 0 && (
        <div className="bg-amber-50/90 border border-amber-200 rounded-[12px] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-[10px] bg-amber-600 text-white flex items-center justify-center shrink-0">
              <Icon name="calendar" size={18} />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-amber-950">
                {ar
                  ? `لديك ${pendingBookings.length} طلب موعد جديد بانتظار تأكيدكم`
                  : `Vous avez ${pendingBookings.length} demande(s) de rendez-vous en attente`}
              </h3>
              <p className="text-xs text-amber-900 mt-0.5">
                {ar
                  ? "يرجى تأكيد أو رفض المواعيد حتى يتم إشعار العائلة وتجهيز رابط الاستشارة أو استقبالهم بالعيادة."
                  : "Veuillez valider ou refuser les demandes afin de notifier immédiatement les familles."}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab("bookings")}
            className="min-h-[44px] py-2 px-4 rounded-[8px] bg-amber-700 hover:bg-amber-800 active:scale-[0.97] text-white text-xs font-semibold transition-all shrink-0 self-start sm:self-auto"
          >
            {ar ? "معاينة الطلبات الآن" : "Traiter les demandes"}
          </button>
        </div>
      )}

      <SegmentedFilter
        items={[
          {
            key: "bookings",
            label: ar ? "المواعيد والحجوزات" : "Rendez-vous & Consultations",
            count: bookings.length,
          },
          {
            key: "availability",
            label: ar ? "المواعيد والمناطق" : "Disponibilités & Lieux",
          },
          {
            key: "profile",
            label: ar ? "بيانات الملف والأسعار" : "Profil & Tarifs",
          },
        ]}
        activeKey={activeTab}
        onSelect={(k) => setActiveTab(k as "bookings" | "availability" | "profile")}
        ariaLabel={ar ? "أقسام الاستشارات" : "Sections consultations"}
        mobileMode="scroll"
      />

      {/* Tab 1: Bookings List */}
      {activeTab === "bookings" && (
        <div className="space-y-4">
          {bookings.length === 0 ? (
            <EmptyState
              locale={locale}
              icon={CalendarDays}
              title={ar ? "لا توجد حجوزات مواعيد بعد" : "Aucun rendez-vous pour le moment"}
              description={
                ar
                  ? "ستظهر هنا كافة طلبات الأولياء فور حجز موعد عبر ملفك في الدليل الوطني."
                  : "Les demandes de consultations des familles apparaîtront ici en temps réel."
              }
              action={{
                label: ar ? "ضبط جدول التوافر" : "Configurer mes disponibilités",
                href: `/${locale}/${profile.directoryType === "SPECIALIST" ? "specialist/disponibilites" : "avs/espace/disponibilites"}`,
              }}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {bookings.filter((booking) => booking.status !== "AWAITING_PAYMENT").map((booking) => {
                const isOnline = booking.meetingType === "ONLINE" || booking.meetingType === "ONLINE_VISIO";
                const isCompleted = booking.status === "COMPLETED";
                const isNoShow = isCompleted && booking.cancellationReason === "NO_SHOW";
                const isDeclined = booking.status === "DECLINED";
                const isCancelled = booking.status === "CANCELLED";
                const isExpiredTimeout = isCancelled && booking.cancellationReason === "PAYMENT_TIMEOUT";
                const isConfirmed = booking.status === "CONFIRMED";
                const isPending = isPractitionerPendingBookingStatus(booking.status);
                const isLoading = actionLoadingId === booking.id;
                const paymentPending = booking.paymentStatus === "PENDING_PAYMENT";
                const isPaidBooking =
                  booking.paymentMode === "PLATFORM_ESCROW" && booking.amountMillimes > 0 && !paymentPending;
                const canMarkNoShow =
                  isConfirmed && isPaidBooking && isAfterSlotStartTunis(booking.requestedDate, booking.requestedTimeSlot);
                const displayPayoutMillimes =
                  isCancelled || isNoShow
                    ? (booking.practitionerKeptMillimes ?? booking.netPractitionerPayoutMillimes ?? booking.amountMillimes)
                    : (booking.netPractitionerPayoutMillimes ?? booking.amountMillimes);

                return (
                  <div
                    key={booking.id}
                    data-testid={`practitioner-booking-${booking.id}`}
                    className={`bg-white rounded-2xl border shadow-xs p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-5 transition-all ${
                      isPending ? "border-amber-300 ring-1 ring-amber-200/60" : "border-slate-200/90"
                    }`}
                  >
                    <div className="space-y-2 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${ar ? "" : "uppercase tracking-wider"} bg-slate-100 text-slate-800 border border-slate-200`}>
                          <bdi dir="ltr">{booking.requestedDate} · {booking.requestedTimeSlot}</bdi>
                        </span>

                        {isOnline ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-[#082D55] border border-blue-200">
                            <Icon name="video" size={11} />
                            <span>{ar ? "عن بعد (فيديو)" : "Téléconsultation Visio"}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <Icon name="map" size={11} />
                            <span>{ar ? "حضوري بالعيادة" : "Au Cabinet (Présentiel)"}</span>
                          </span>
                        )}

                        {isPending ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                            <span>{ar ? "في انتظار تأكيدكم" : "En attente de confirmation"}</span>
                          </span>
                        ) : isConfirmed ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-900 border border-blue-200">
                            {ar ? "موعد مؤكد" : "Confirmé"}
                          </span>
                        ) : isNoShow ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-900 border border-rose-200">
                            {ar ? "غياب مسجل (No-show)" : "Absence signalée (no-show)"}
                          </span>
                        ) : isCompleted ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-200">
                            {ar ? "منتهية ومصروفة" : "Séance effectuée"}
                          </span>
                        ) : isCancelled ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-800 border border-rose-200">
                            {isExpiredTimeout
                              ? ar ? "منتهي الصلاحية، غير مدفوع" : "Expiré, non payé"
                              : booking.cancellationReason === "FAMILY_LATE"
                                ? ar ? "ملغى (< 24 ساعة · مستحق محفوظ)" : "Annulé (< 24h · part conservée)"
                                : booking.cancelledByRole === "PRACTITIONER"
                                  ? ar ? "ملغى من طرفكم" : "Annulé par vous"
                                  : ar ? "ملغى من طرف العائلة" : "Annulé par la famille"}
                          </span>
                        ) : isDeclined ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                            {ar ? "مرفوض" : "Refusé"}
                          </span>
                        ) : null}
                      </div>

                      <div>
                        <h4 className="text-base font-bold text-slate-900">
                          {booking.childName}{" "}
                          {booking.childAge
                            ? ar
                              ? <> (<bdi dir="ltr">{booking.childAge}</bdi> سنوات)</>
                              : `(${booking.childAge} ans)`
                            : ""}
                        </h4>
                        <div className="text-xs text-slate-600 flex flex-wrap items-center gap-3 mt-1.5">
                          <span>
                            <strong>{ar ? "الولي : " : "Parent : "}</strong>
                            {booking.parentName}
                          </span>
                          <span>
                            <strong>{ar ? "الهاتف : " : "Tél : "}</strong>
                            <a href={`tel:${booking.parentPhone}`} className="text-emerald-700 hover:underline font-bold" dir="ltr">
                              <bdi dir="ltr">{booking.parentPhone}</bdi>
                            </a>
                          </span>
                          <span>
                            <strong>{ar ? "البريد : " : "Email : "}</strong>
                            <a href={`mailto:${booking.parentEmail}`} className="text-blue-700 hover:underline">
                              {booking.parentEmail}
                            </a>
                          </span>
                          {booking.parentLocation && (
                            <span>
                              <strong>{ar ? "الموقع : " : "Lieu : "}</strong>
                              <span className="text-slate-800">{booking.parentLocation}</span>
                            </span>
                          )}
                        </div>
                      </div>

                      <p className="text-xs text-slate-600 bg-slate-50/70 p-2.5 rounded-xl border border-slate-100 line-clamp-2">
                        {booking.needDescription}
                      </p>
                      {isCancelled && booking.practitionerNotes && (
                        <p className="text-xs text-rose-800 bg-rose-50/70 px-2.5 py-1.5 rounded-lg border border-rose-100">
                          <strong>{ar ? "السبب : " : "Motif : "}</strong>
                          {booking.practitionerNotes}
                        </p>
                      )}
                    </div>

                    {/* Financial details & Action Buttons */}
                    <div className="flex flex-col sm:flex-row md:flex-col items-start md:items-end justify-between gap-3 shrink-0 pt-3 md:pt-0 border-t md:border-t-0 border-slate-100">
                      <div className="text-end">
                        <div className="text-xs text-slate-500">
                          {booking.paymentMode === "PAY_ON_SITE"
                            ? ar ? "طلب مباشر (AVS)" : "Demande directe (AVS)"
                            : isCancelled && booking.paymentStatus === "REFUNDED_TO_PARENT"
                              ? ar ? "تم استرداد المبلغ للعائلة" : "Remboursé à la famille"
                              : isCancelled && booking.paymentStatus === "PARTIALLY_REFUNDED"
                                ? ar ? "استرداد 50٪ · مستحق 50٪" : "Remboursé 50 % · Part conservée"
                                : isCancelled && booking.paymentStatus === "REFUND_PENDING"
                                  ? ar ? "جارٍ استرداد المبلغ" : "Remboursement en cours"
                                  : ar ? "مدفوع عبر ClicToPay" : "Payé via la plateforme"}
                        </div>
                        <div className="text-base font-bold text-slate-900">
                          {isCancelled && displayPayoutMillimes === 0
                            ? ar ? "0,000 د.ت" : "0,000 TND"
                            : formatAccessiblePrice(displayPayoutMillimes, locale)}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {/* Actions for PENDING requests */}
                        {isPending && (
                          <>
                            <button
                              type="button"
                              disabled={isLoading || paymentPending}
                              onClick={() => handleBookingAction(booking.id, "CONFIRM")}
                              className="min-h-[44px] py-2 px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs flex items-center gap-1.5 transition-all disabled:opacity-50"
                            >
                              <Icon name="check" size={13} />
                              <span>{ar ? "تأكيد الموعد" : "Confirmer ce rendez-vous"}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isLoading}
                              onClick={() => handleBookingAction(booking.id, "DECLINE")}
                              className="min-h-[44px] py-2 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold rounded-xl transition-all disabled:opacity-50"
                            >
                              <Icon name="close" size={13} />
                              <span>{ar ? "رفض" : "Refuser"}</span>
                            </button>
                            <button
                              type="button"
                              data-testid={`practitioner-cancel-${booking.id}`}
                              disabled={isLoading}
                              onClick={() => {
                                setCancelTargetBooking(booking);
                                setCancelReasonInput("");
                                setCancelDialogError("");
                              }}
                              className="min-h-[44px] py-2 px-3 bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 text-xs font-semibold rounded-xl transition-all disabled:opacity-50"
                            >
                              <span>{ar ? "إلغاء" : "Annuler"}</span>
                            </button>
                          </>
                        )}

                        {/* Actions for CONFIRMED requests */}
                        {isConfirmed && (
                          <>
                            <button
                              type="button"
                              disabled={isLoading}
                              onClick={() => handleBookingAction(booking.id, "COMPLETE")}
                              className="min-h-[44px] py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-2xs flex items-center gap-1.5 transition-all disabled:opacity-50"
                            >
                              <Icon name="check" size={13} />
                              <span>{ar ? "تأكيد إتمام الحصة" : "Séance effectuée"}</span>
                            </button>
                            {canMarkNoShow && (
                              <button
                                type="button"
                                data-testid={`practitioner-noshow-${booking.id}`}
                                disabled={isLoading}
                                onClick={() => setNoShowTargetBooking(booking)}
                                className="min-h-[44px] py-2 px-3 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-semibold rounded-xl transition-all disabled:opacity-50"
                              >
                                <span>{ar ? "غائب" : "Absent"}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              data-testid={`practitioner-cancel-${booking.id}`}
                              disabled={isLoading}
                              onClick={() => {
                                setCancelTargetBooking(booking);
                                setCancelReasonInput("");
                                setCancelDialogError("");
                              }}
                              className="min-h-[44px] py-2 px-3 bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 text-xs font-semibold rounded-xl transition-all disabled:opacity-50"
                            >
                              <span>{ar ? "إلغاء" : "Annuler"}</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Availability & Schedule Management */}
      {activeTab === "availability" && (
        <form onSubmit={handleAvailabilitySave} className="bg-white rounded-3xl border border-slate-200/90 shadow-xs p-6 sm:p-8 space-y-6">
          <div className="border-b border-slate-100 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold text-slate-900">
                {ar ? "إدارة التوفر وجدول المواعيد الأسبوعي والمناطق" : "Gestion des Disponibilités & Planning Hebdomadaire"}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {ar
                  ? "حدد أوقات استقبال المرضى والتلاميذ، وصيغ التدخل (حضوري أو عن بعد)، ومناطق الخدمة."
                  : "Configurez votre statut, vos modalités d'intervention, vos créneaux réguliers et zones couvertes."}
              </p>
            </div>
            <Link
              href={`/${locale}/specialist/disponibilites`}
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#2559D6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1745B8]"
            >
              <span>{ar ? "إدارة الجدول والعطل" : "Ouvrir l’agenda complet & jours fériés"}</span>
            </Link>
          </div>

          {availabilityMsg && (
            <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-[#082D55] text-xs font-bold">
              {availabilityMsg}
            </div>
          )}

          {/* Availability Status & Modalities */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                {ar ? "حالة التوفر الحالية" : "Statut de disponibilité"}
              </label>
              <select
                value={availabilityStatusLabel}
                onChange={(e) => setAvailabilityStatusLabel(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#082D55]"
              >
                <option value="IMMEDIATE_FULL_TIME">
                  {ar ? "متاح فوراً (وقت كامل)" : "Disponible immédiatement (Temps plein)"}
                </option>
                <option value="WEEKDAYS">
                  {ar ? "خلال أيام الأسبوع فقط (الإثنين إلى الجمعة)" : "En semaine uniquement (Lundi au Vendredi)"}
                </option>
                <option value="WEEKENDS_AND_EVENINGS">
                  {ar ? "عطلات نهاية الأسبوع والأمسيات" : "Soirs & Week-ends uniquement"}
                </option>
                <option value="UNAVAILABLE">
                  {ar ? "غير متاح حالياً (مغلق مؤقتاً أمام الحجوزات)" : "Non disponible actuellement (Fermé aux nouveaux RDV)"}
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                {ar ? "صيغ الاستشارة المقبولة" : "Modalités d'intervention acceptées"}
              </label>
              <select
                value={acceptedModalities}
                onChange={(e) => setAcceptedModalities(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#082D55]"
              >
                <option value="BOTH">
                  {ar ? "حضوري بالعيادة وعن بعد (كلاهما)" : "Présentiel en cabinet & Téléconsultation Visio (Les deux)"}
                </option>
                <option value="IN_PERSON_ONLY">
                  {ar ? "حضوري بالعيادة فقط" : "Présentiel en cabinet uniquement"}
                </option>
                <option value="ONLINE_ONLY">
                  {ar ? "استشارة عن بعد فقط" : "Téléconsultation Visio uniquement"}
                </option>
              </select>
            </div>
          </div>

          {/* Intervention Locations */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
              {ar ? "المناطق والمدن والمدارس المغطاة للتدخل" : "Villes, délégations et écoles couvertes pour les interventions"}
            </label>
            <input
              type="text"
              value={availableLocationsText}
              onChange={(e) => setAvailableLocationsText(e.target.value)}
              placeholder={ar ? "تونس الكبرى، أريانة، المرسى، المدارس الشريكة..." : "Ex: Grand Tunis, Ariana, La Marsa, Écoles partenaires de la région..."}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#082D55]"
            />
          </div>

          {/* Weekly Schedule Planner */}
          <div className="space-y-4 pt-2">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h4 className="text-sm font-bold text-slate-900 uppercase tracking-wider">
                {ar ? "الجدول الأسبوعي للفتحات الزمنية" : "Créneaux horaires par jour de la semaine"}
              </h4>
              <span className="text-xs text-slate-500">
                {ar ? "الفتحات تظهر مباشرة في صفحة ملفكم" : "Ces créneaux alimentent le widget de prise de rendez-vous"}
              </span>
            </div>

            <div className="space-y-3">
              {DAYS_ORDER.map((d) => {
                const dayConfig = weeklySchedule[d.key] || { enabled: false, slots: [] };
                return (
                  <div
                    key={d.key}
                    className={`p-4 rounded-2xl border transition-all ${
                      dayConfig.enabled ? "bg-slate-50/70 border-slate-200" : "bg-white border-slate-100 opacity-60"
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          id={`day-${d.key}`}
                          checked={dayConfig.enabled}
                          onChange={() => toggleDay(d.key)}
                          className="w-4 h-4 rounded text-[#082D55] focus:ring-[#082D55]"
                        />
                        <label htmlFor={`day-${d.key}`} className="text-xs font-bold text-slate-900 cursor-pointer">
                          {ar ? d.ar : d.fr}
                        </label>
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                          dayConfig.enabled ? "bg-emerald-50 text-emerald-800 border border-emerald-200" : "bg-slate-100 text-slate-500"
                        }`}>
                          {dayConfig.enabled ? (ar ? "نشط ومتاح" : "Actif") : (ar ? "مغلق / راحة" : "Inactif")}
                        </span>
                      </div>

                      {dayConfig.enabled && (
                        <div className="flex items-center gap-1.5">
                          <label className="text-[11px] text-slate-500">
                            {ar ? "إضافة توقيت سريع :" : "Ajout rapide :"}
                          </label>
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              if (e.target.value) {
                                addSlot(d.key, e.target.value);
                                e.target.value = "";
                              }
                            }}
                            className="text-[11px] py-1 px-2 rounded-lg bg-white border border-slate-200 text-slate-700"
                          >
                            <option value="">{ar ? "+ اختر ساعة" : "+ Créneau"}</option>
                            {PRESET_SLOTS.filter((s) => !dayConfig.slots.includes(s)).map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>

                    {dayConfig.enabled && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {dayConfig.slots.length === 0 ? (
                          <span className="text-[11px] text-slate-400 italic">
                            {ar ? "لا توجد فتحات محددة لهذا اليوم. أضف créneau من القائمة أعلاه." : "Aucun créneau configuré pour ce jour."}
                          </span>
                        ) : (
                          dayConfig.slots.map((slot) => (
                            <span
                              key={slot}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold text-[#082D55] shadow-2xs"
                            >
                              <span>{slot}</span>
                              <button
                                type="button"
                                onClick={() => removeSlot(d.key, slot)}
                                className="text-slate-400 hover:text-rose-600 transition-colors"
                                title={ar ? "حذف" : "Supprimer"}
                              >
                                ×
                              </button>
                            </span>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 flex items-center justify-end">
            <button
              type="submit"
              disabled={savingAvailability}
              className="py-2.5 px-6 bg-[#082D55] hover:bg-[#0E3B6C] text-white text-xs font-bold rounded-xl shadow-xs transition-all flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#082D55] disabled:opacity-50"
            >
              <Icon name="check" size={14} />
              <span>
                {savingAvailability
                  ? ar ? "جاري الحفظ..." : "Enregistrement en cours..."
                  : ar ? "حفظ جدول المواعيد والمناطق" : "Enregistrer mes disponibilités"}
              </span>
            </button>
          </div>
        </form>
      )}

      {/* Tab 3: Profile & Tariffs Self-Service */}
      {activeTab === "profile" && (
        <form onSubmit={handleProfileSave} className="bg-white rounded-3xl border border-slate-200/90 shadow-xs p-6 sm:p-8 space-y-6">
          <div className="border-b border-slate-100 pb-4">
            <h3 className="text-lg font-bold text-slate-900">
              {ar ? "إعدادات الملف المهني والتسعيرة" : "Paramètres de votre profil public & Tarification"}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {ar
                ? "تحكم في رقم هاتفك المنشور، والأسعار المعتمدة للاستشارات الحضورية وعن بعد."
                : "Ajustez vos coordonnées professionnelles, visibilité publique et honoraires."}
            </p>
          </div>

          {profileMsg && (
            <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-[#082D55] text-xs font-bold">
              {profileMsg}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                {ar ? "الهاتف المهني" : "Téléphone pro"}
              </label>
              <input
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#082D55]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                {ar ? "واتساب العيادة" : "WhatsApp professionnel"}
              </label>
              <input
                type="tel"
                value={whatsappPhone}
                onChange={(e) => setWhatsappPhone(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#082D55]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                {ar ? "سعر الاستشارة بالعيادة (DT) — 0% عمولة" : "Tarif Séance Cabinet (DT) — 0% frais ANEI"}
              </label>
              <input
                type="number"
                min={0}
                value={inPersonPriceTnd}
                onChange={(e) => setInPersonPriceTnd(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#082D55]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                {ar ? "سعر الاستشارة المرئية (د.ت)" : "Tarif de téléconsultation (DT)"}
              </label>
              <input
                type="number"
                min={0}
                value={onlinePriceTnd}
                onChange={(e) => setOnlinePriceTnd(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#082D55]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                {ar ? "اسم العيادة / المركز" : "Nom du cabinet / centre"}
              </label>
              <input
                type="text"
                value={workplaceName}
                onChange={(e) => setWorkplaceName(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#082D55]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                {ar ? "العنوان الفعلي" : "Adresse physique"}
              </label>
              <input
                type="text"
                value={workplaceAddress}
                onChange={(e) => setWorkplaceAddress(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#082D55]"
              />
            </div>
          </div>

          <div className="pt-2 flex items-center gap-2">
            <input
              type="checkbox"
              id="showPhonePubliclyUser"
              checked={showPhonePublicly}
              onChange={(e) => setShowPhonePublicly(e.target.checked)}
              className="rounded text-[#082D55] focus:ring-[#082D55]"
            />
            <label htmlFor="showPhonePubliclyUser" className="text-xs text-slate-700">
              {ar
                ? "إظهار رقم الهاتف وواتساب مباشرة على بطاقتي في الدليل الوطني"
                : "Afficher directement mon numéro de téléphone et WhatsApp sur ma fiche publique"}
            </label>
          </div>

          <div className="space-y-3 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                {ar ? "النبذة المهنية (بالفرنسية)" : "Présentation & Bio (Français)"}
              </label>
              <textarea
                rows={3}
                value={bioFr}
                onChange={(e) => setBioFr(e.target.value)}
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#082D55]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                {ar ? "النبذة المهنية (بالعربية)" : "Présentation & Bio (Arabe)"}
              </label>
              <textarea
                rows={3}
                value={bioAr}
                onChange={(e) => setBioAr(e.target.value)}
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#082D55]"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 flex items-center justify-end">
            <button
              type="submit"
              disabled={savingProfile}
              className="py-2.5 px-6 bg-[#082D55] hover:bg-[#0E3B6C] text-white text-xs font-bold rounded-xl shadow-xs transition-all flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#082D55] disabled:opacity-50"
            >
              <Icon name="check" size={14} />
              <span>{savingProfile ? (ar ? "جاري الحفظ..." : "Enregistrement...") : (ar ? "حفظ التغييرات" : "Enregistrer les modifications")}</span>
            </button>
          </div>
        </form>
      )}

      {cancelTargetBooking && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="prac-cancel-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
        >
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-lg w-full border border-slate-200 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-700 border border-rose-200">
                  <AlertTriangle size={20} />
                </div>
                <div>
                  <h3 id="prac-cancel-modal-title" className="font-bold text-base text-[#0B172A]">
                    {ar ? "إلغاء الموعد" : "Annuler ce rendez-vous"}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {cancelTargetBooking.parentName} · <bdi dir="ltr">{cancelTargetBooking.requestedDate} · {cancelTargetBooking.requestedTimeSlot}</bdi>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCancelTargetBooking(null)}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label={ar ? "إغلاق" : "Fermer"}
              >
                <X size={18} />
              </button>
            </div>

            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs sm:text-sm text-amber-950">
              {ar
                ? "تنبيه: يؤدي الإلغاء من طرف المختص إلى استرداد 100٪ من المبلغ للعائلة تلقائياً، ويتم إشعارها مباشرة."
                : "Attention : l'annulation par le praticien déclenche un remboursement intégral (100 %) à la famille et lui notifie ce motif."}
            </div>

            <div>
              <label htmlFor="prac-cancel-reason" className="block text-xs font-bold text-slate-700 mb-1.5">
                {ar ? "سبب الإلغاء (إجباري) *" : "Motif d'annulation (obligatoire) *"}
              </label>
              <textarea
                id="prac-cancel-reason"
                rows={3}
                maxLength={500}
                required
                value={cancelReasonInput}
                onChange={(e) => setCancelReasonInput(e.target.value)}
                placeholder={ar ? "اذكر سبب تعذّر الموعد للعائلة…" : "Indiquez à la famille la raison de l'annulation…"}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#2559D6] focus:outline-none"
              />
            </div>

            {cancelDialogError && (
              <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-800 m-0">
                {cancelDialogError}
              </p>
            )}

            <div className="flex flex-wrap justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setCancelTargetBooking(null)}
                className="min-h-[44px] rounded-full border border-slate-300 bg-white px-5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {ar ? "رجوع" : "Retour"}
              </button>
              <button
                type="button"
                data-testid="confirm-practitioner-cancel-btn"
                disabled={actionLoadingId === cancelTargetBooking.id}
                onClick={handleConfirmPractitionerCancel}
                className="min-h-[44px] rounded-full bg-rose-700 px-5 py-2 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50"
              >
                {actionLoadingId === cancelTargetBooking.id
                  ? ar ? "جارٍ الإلغاء…" : "Annulation…"
                  : ar ? "تأكيد الإلغاء" : "Confirmer l'annulation"}
              </button>
            </div>
          </div>
        </div>
      )}

      {noShowTargetBooking && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="prac-noshow-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
        >
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-md w-full border border-slate-200 shadow-2xl space-y-5">
            <h3 id="prac-noshow-modal-title" className="font-bold text-base text-[#0B172A]">
              {ar ? "تأكيد غياب العائلة عن الموعد" : "Signaler l'absence du patient"}
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed m-0">
              {ar
                ? `هل تؤكد أن العائلة لم تحضر في موعد ${noShowTargetBooking.requestedDate} (${noShowTargetBooking.requestedTimeSlot})؟ سيتم تسجيل الموعد كـ "غائب" دون استرداد المبلغ.`
                : `Confirmez-vous l'absence au rendez-vous du ${noShowTargetBooking.requestedDate} (${noShowTargetBooking.requestedTimeSlot}) ? Le rendez-vous sera clôturé sans remboursement (0 %).`}
            </p>
            <div className="flex flex-wrap justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setNoShowTargetBooking(null)}
                className="min-h-[44px] rounded-full border border-slate-300 bg-white px-5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {ar ? "إلغاء" : "Annuler"}
              </button>
              <button
                type="button"
                data-testid="confirm-practitioner-noshow-btn"
                disabled={actionLoadingId === noShowTargetBooking.id}
                onClick={handleConfirmNoShow}
                className="min-h-[44px] rounded-full bg-amber-700 px-5 py-2 text-xs font-bold text-white hover:bg-amber-800 disabled:opacity-50"
              >
                {actionLoadingId === noShowTargetBooking.id
                  ? ar ? "جارٍ التسجيل…" : "Enregistrement…"
                  : ar ? "تأكيد الغياب" : "Confirmer l'absence"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
