import { notFound } from "next/navigation";
import type { Metadata } from "next";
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
import { PageHeader } from "@/components/shell/PageHeader";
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
      <div className="space-y-6" dir={ar ? "rtl" : "ltr"}>
        <PageHeader
          locale={locale}
          eyebrow={ar ? "مساحة الأخصائي" : "Espace Spécialiste"}
          title={ar ? "التوافر والمواعيد" : "Disponibilités & créneaux"}
        />
        <EmptyState
          locale={locale}
          icon="calendar"
          title={ar ? "ملف الأخصائي في الدليل الوطني قيد التفعيل" : "Fiche annuaire praticien en attente d’activation"}
          description={
            ar
              ? "لتفعيل جدول المواعيد، يجب ربط حسابك بملف ممارس معتمد: أرسل طلب اعتمادك أو تتبّع حالته، أو تواصل مع فريق ANEI لإتمام الربط."
              : "Pour ouvrir vos créneaux de disponibilité, votre compte doit être rattaché à une fiche praticien validée : déposez ou suivez votre candidature, ou contactez l’équipe ANEI pour associer votre fiche."
          }
          action={{
            label: ar ? "تقديم أو تتبّع طلب الاعتماد" : "Déposer / suivre ma candidature",
            href: `/${locale}/dashboard/candidature`,
          }}
          secondaryAction={{
            label: ar ? "التواصل مع فريق ANEI" : "Contacter l’équipe ANEI",
            href: `/${locale}/contact`,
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
