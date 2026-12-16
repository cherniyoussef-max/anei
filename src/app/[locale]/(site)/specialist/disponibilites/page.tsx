import { notFound } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import {
  computeFreeSlots,
  getPractitionerAvailability,
  getPractitionerProfile,
} from "@/server/practitioners/profile";
import {
  addDaysIso,
  getTunisNowParts,
  type AcceptedModalities,
  type AvailabilityStatusLabel,
  type ExceptionReason,
  type PractitionerModality,
} from "@/server/practitioners/availability-math";
import { PractitionerAvailabilityManager } from "@/components/practitioner/PractitionerAvailabilityManager";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const ar = locale === "ar";
  return {
    title: ar ? "التوافر والمواعيد · مساحة الأخصائي | ANEI" : "Disponibilités · Espace Spécialiste | ANEI",
  };
}

export default async function SpecialistAvailabilityPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await requireActivePersona(locale, "SPECIALIST");

  const profile = await getPractitionerProfile({
    userId: session.user.id,
    directoryType: "SPECIALIST",
  });

  if (!profile) {
    return (
      <div className="max-w-3xl mx-auto py-12 px-4 text-center space-y-4" dir={ar ? "rtl" : "ltr"}>
        <h1 className="text-2xl font-bold text-[#0B172A]">
          {ar ? "ملف الأخصائي غير مكتمل بعد" : "Profil praticien non associé"}
        </h1>
        <p className="text-sm text-[#68758A]">
          {ar
            ? "هذا الفضاء مخصص للأخصائيين المعتمدين في الدليل الوطني."
            : "Votre fiche annuaire praticien sera disponible après activation par l’équipe ANEI."}
        </p>
        <Link
          href={`/${locale}/specialist`}
          className="inline-flex min-h-[44px] items-center justify-center rounded-[9px] bg-[#2559D6] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1745B8]"
        >
          {ar ? "العودة إلى لوحة التحكم" : "Retour à l’espace spécialiste"}
        </Link>
      </div>
    );
  }

  const { dateIso: today } = getTunisNowParts();
  const [availability, previewSlots] = await Promise.all([
    getPractitionerAvailability(profile.id),
    computeFreeSlots(profile.id, today, addDaysIso(today, 7)),
  ]);

  const initialRules = (availability?.effectiveRules ?? []).map((r) => ({
    id: r.id,
    weekday: r.weekday,
    startMinute: r.startMinute,
    endMinute: r.endMinute,
    slotMinutes: r.slotMinutes,
    modality: r.modality,
    active: r.active,
  }));

  const initialExceptions = (availability?.exceptions ?? []).map((e) => ({
    id: e.id,
    startDate: e.startDate,
    endDate: e.endDate,
    allDay: e.allDay,
    startMinute: e.startMinute,
    endMinute: e.endMinute,
    reason: e.reason as ExceptionReason,
    modality: (e.modality as PractitionerModality | null) ?? null,
    labelFr: e.labelFr,
    labelAr: e.labelAr,
  }));

  return (
    <PractitionerAvailabilityManager
      locale={locale}
      directoryType="SPECIALIST"
      profile={{
        id: profile.id,
        displayName: profile.displayName,
        slug: profile.slug,
        availabilityStatusLabel: (profile.availabilityStatusLabel || "IMMEDIATE_FULL_TIME") as AvailabilityStatusLabel,
        acceptedModalities: (profile.acceptedModalities || "BOTH") as AcceptedModalities,
        availableLocationsText: profile.availableLocationsText || "",
        consultationDurationMinutes: profile.consultationDurationMinutes || 45,
      }}
      initialRules={initialRules}
      initialExceptions={initialExceptions}
      initialPreviewSlots={previewSlots}
      tunisTodayIso={today}
    />
  );
}
