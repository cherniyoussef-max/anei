import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { and, desc, eq } from "drizzle-orm";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { db } from "@/server/db";
import { avsBookingRequests, avsProfiles } from "@/server/db/schema";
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

export default async function PractitionerDashboardPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";

  const session = await requireActivePersona(locale, "SPECIALIST");
  const [profile] = await db
    .select()
    .from(avsProfiles)
    .where(and(eq(avsProfiles.userId, session.user.id), eq(avsProfiles.directoryType, "SPECIALIST")))
    .limit(1);

  if (!profile) {
    return (
      <div className="max-w-4xl mx-auto py-16 px-4 text-center space-y-4" dir={ar ? "rtl" : "ltr"}>
        <div className="w-16 h-16 rounded-2xl bg-amber-50 text-amber-600 mx-auto flex items-center justify-center font-bold text-xl">
          !
        </div>
        <h1 className="text-2xl font-bold text-slate-900">
          {ar ? "لم يتم العثور على ملف مهني معتمد" : "Aucun profil praticien agréé associé"}
        </h1>
        <p className="text-sm text-slate-500 max-w-md mx-auto">
          {ar
            ? "هذا الفضاء مخصص للأخصائيين والمرافقين المعتمدين في الدليل الوطني بعد استكمال مسار التكوين والمصادقة."
            : "Cet espace est réservé aux praticiens et AVS agréés après validation de leur parcours de formation."}
        </p>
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
      createdAt: avsBookingRequests.createdAt,
    })
    .from(avsBookingRequests)
    .where(eq(avsBookingRequests.avsProfileId, profile.id))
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
    createdAt: b.createdAt,
  }));

  return (
    <>
      <BookingNotifications userId={session.user.id} locale={locale} workspace="specialist" />
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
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
