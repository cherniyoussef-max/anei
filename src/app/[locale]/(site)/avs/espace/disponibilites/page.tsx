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
import { PageHeader } from "@/components/spaces/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const ar = locale === "ar";
  return {
    title: ar ? "التوافر والمواعيد · مساحة AVS | ANEI" : "Disponibilités · Espace AVS | ANEI",
  };
}

export default async function AvsAvailabilityPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await requireActivePersona(locale, "AVS");

  const profile = await getPractitionerProfile({
    userId: session.user.id,
    directoryType: "AVS",
  });

  if (!profile) {
    return (
      <div className="space-y-6" dir={ar ? "rtl" : "ltr"}>
        <PageHeader
          eyebrow={ar ? "مساحة المرافق AVS" : "Espace AVS"}
          title={ar ? "التوافر والمواعيد" : "Disponibilités & créneaux"}
        />
        <EmptyState
          locale={locale}
          icon="calendar"
          title={ar ? "ملف المرافق غير مكتمل بعد" : "Fiche annuaire AVS non initialisée"}
          description={
            ar
              ? "يرجى إكمال بيانات ملفك المهني من لوحة التحكم قبل ضبط جدول المواعيد."
              : "Complétez votre fiche annuaire depuis votre tableau de bord AVS avant de configurer vos disponibilités."
          }
          action={{
            label: ar ? "العودة إلى لوحة التحكم" : "Retour au tableau de bord",
            href: `/${locale}/avs/espace`,
          }}
        />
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
      directoryType="AVS"
      profile={{
        id: profile.id,
        displayName: profile.displayName,
        slug: profile.slug,
        availabilityStatusLabel: (profile.availabilityStatusLabel || "IMMEDIATE_FULL_TIME") as AvailabilityStatusLabel,
        acceptedModalities: (profile.acceptedModalities || "BOTH") as AcceptedModalities,
        availableLocationsText: profile.availableLocationsText || "",
        consultationDurationMinutes: profile.consultationDurationMinutes || 60,
      }}
      initialRules={initialRules}
      initialExceptions={initialExceptions}
      initialPreviewSlots={previewSlots}
      tunisTodayIso={today}
    />
  );
}
