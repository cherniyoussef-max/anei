import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { and, desc, eq, ne } from "drizzle-orm";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { db } from "@/server/db";
import { avsBookingRequests } from "@/server/db/schema";
import { getPractitionerProfile } from "@/server/practitioners/profile";
import { BookingNotifications } from "@/components/practitioner/BookingNotifications";
import {
  PractitionerDashboardClient,
  type PractitionerBookingItem,
} from "@/components/practitioner/PractitionerDashboardClient";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const ar = locale === "ar";
  return {
    title: ar ? "لوحة تحكم الممارس والأخصائي | ANEI" : "Espace Praticien & Consultations | ANEI",
    description: ar
      ? "إدارة مواعيد الاستشارات الحضورية والجلسات المرئية ومتابعة الأتعاب."
      : "Gestion des rendez-vous en cabinet et téléconsultations ANEI.",
  };
}

import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/shell/PageHeader";

export default async function PractitionerDashboardPage({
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
          title={ar ? "الاستشارات والمواعيد" : "Consultations & rendez-vous"}
          description={
            ar
              ? "إدارة مواعيد الاستشارات الحضورية والجلسات المرئية ومتابعة الأتعاب."
              : "Gestion des rendez-vous en cabinet et téléconsultations ANEI."
          }
        />
        <EmptyState
          locale={locale}
          icon="user"
          title={ar ? "ملف الأخصائي في الدليل الوطني قيد التفعيل" : "Fiche annuaire praticien en attente d’activation"}
          description={
            ar
              ? "تظهر طلبات الاستشارة هنا بمجرد ربط حسابك بملف ممارس معتمد. أرسل أو تتبّع طلب الاعتماد أو تواصل مع فريق ANEI لإتمام الربط."
              : "Vos consultations apparaîtront ici dès que votre compte sera rattaché à une fiche praticien agréée. Déposez ou suivez votre candidature, ou contactez l’équipe ANEI."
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

  const rawBookings = await db
    .select({
      id: avsBookingRequests.id,
      parentName: avsBookingRequests.parentName,
      parentPhone: avsBookingRequests.parentPhone,
      parentEmail: avsBookingRequests.parentEmail,
      parentLocation: avsBookingRequests.parentLocation,
      childName: avsBookingRequests.childName,
      childAge: avsBookingRequests.childAge,
      needDescription: avsBookingRequests.needDescription,
      requestedDate: avsBookingRequests.requestedDate,
      requestedTimeSlot: avsBookingRequests.requestedTimeSlot,
      meetingType: avsBookingRequests.meetingType,
      paymentMode: avsBookingRequests.paymentMode,
      paymentStatus: avsBookingRequests.paymentStatus,
      platformCommissionPercent: avsBookingRequests.platformCommissionPercent,
      amountMillimes: avsBookingRequests.amountMillimes,
      netPractitionerPayoutMillimes: avsBookingRequests.netPractitionerPayoutMillimes,
      status: avsBookingRequests.status,
      practitionerNotes: avsBookingRequests.practitionerNotes,
      cancellationReason: avsBookingRequests.cancellationReason,
      cancelledAt: avsBookingRequests.cancelledAt,
      cancelledByRole: avsBookingRequests.cancelledByRole,
      refundAmountMillimes: avsBookingRequests.refundAmountMillimes,
      practitionerKeptMillimes: avsBookingRequests.practitionerKeptMillimes,
      platformKeptMillimes: avsBookingRequests.platformKeptMillimes,
      createdAt: avsBookingRequests.createdAt,
    })
    .from(avsBookingRequests)
    .where(and(eq(avsBookingRequests.avsProfileId, profile.id), ne(avsBookingRequests.status, "AWAITING_PAYMENT")))
    .orderBy(desc(avsBookingRequests.requestedDate));

  const initialBookings: PractitionerBookingItem[] = rawBookings.map((b) => ({
    id: b.id,
    parentName: b.parentName,
    parentPhone: b.parentPhone,
    parentEmail: b.parentEmail,
    parentLocation: b.parentLocation,
    childName: b.childName,
    childAge: b.childAge,
    needDescription: b.needDescription,
    requestedDate: b.requestedDate,
    requestedTimeSlot: b.requestedTimeSlot,
    meetingType: b.meetingType,
    paymentMode: b.paymentMode,
    paymentStatus: b.paymentStatus,
    platformCommissionPercent: b.platformCommissionPercent,
    amountMillimes: b.amountMillimes,
    netPractitionerPayoutMillimes: b.netPractitionerPayoutMillimes,
    status: b.status,
    practitionerNotes: b.practitionerNotes,
    cancellationReason: b.cancellationReason,
    cancelledAt: b.cancelledAt,
    cancelledByRole: b.cancelledByRole,
    refundAmountMillimes: b.refundAmountMillimes,
    practitionerKeptMillimes: b.practitionerKeptMillimes,
    platformKeptMillimes: b.platformKeptMillimes,
    createdAt: b.createdAt,
  }));

  return (
    <>
      <BookingNotifications userId={session.user.id} locale={locale} workspace="specialist" />
    <div className="w-full space-y-6">
      <PractitionerDashboardClient
        locale={locale}
        profile={{
          id: profile.id,
          displayName: profile.displayName,
          directoryType: profile.directoryType,
          category: profile.category,
          cityFr: profile.cityFr,
          cityAr: profile.cityAr,
          governorateFr: profile.governorateFr,
          governorateAr: profile.governorateAr,
          contactPhone: profile.contactPhone,
          whatsappPhone: profile.whatsappPhone,
          showPhonePublicly: profile.showPhonePublicly,
          inPersonPriceMillimes: profile.inPersonPriceMillimes,
          onlineVisioPriceMillimes: profile.onlineVisioPriceMillimes,
          consultationDurationMinutes: profile.consultationDurationMinutes,
          workplaceName: profile.workplaceName,
          workplaceAddress: profile.workplaceAddress,
          bioFr: profile.bioFr,
          bioAr: profile.bioAr,
          availabilityStatusLabel: profile.availabilityStatusLabel,
          acceptedModalities: profile.acceptedModalities,
          availableLocationsText: profile.availableLocationsText,
          weeklySchedule: profile.weeklySchedule as Record<string, { enabled: boolean; slots: string[] }>,
        }}
        initialBookings={initialBookings}
      />
    </div>
    </>
  );
}
