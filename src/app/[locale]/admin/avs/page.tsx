import { notFound } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { isLocale } from "@/lib/i18n";
import { requireAnyAdminPermission } from "@/server/auth/session";
import { hasAdminPermission } from "@/modules/admin/domain/permissions";
import { db } from "@/server/db";
import { avsBookingRequests, avsProfiles } from "@/server/db/schema";
import { listAllPractitionersAdmin } from "@/server/practitioners/profile";
import { getPractitionerCancellationCounts30Days } from "@/server/practitioners/booking-cancellation";
import { AdminAvsManager } from "@/components/admin/AdminAvsManager";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminFooter } from "@/modules/admin/components/AdminFooter";

export const dynamic = "force-dynamic";

export default async function AdminAvsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const session = await requireAnyAdminPermission(locale, ["verification.manage", "relationships.manage"]);
  const canManageProfiles = hasAdminPermission(String(session.user.role), "verification.manage", session.adminStaffRoles);
  const canManageBookings = hasAdminPermission(String(session.user.role), "relationships.manage", session.adminStaffRoles);

  const [profiles, bookings, cancellationCounts30d] = await Promise.all([
    canManageProfiles ? listAllPractitionersAdmin() : Promise.resolve([]),
    canManageBookings
      ? db
          .select({
            id: avsBookingRequests.id,
            avsProfileId: avsBookingRequests.avsProfileId,
            parentUserId: avsBookingRequests.parentUserId,
            parentName: avsBookingRequests.parentName,
            parentEmail: avsBookingRequests.parentEmail,
            parentPhone: avsBookingRequests.parentPhone,
            parentLocation: avsBookingRequests.parentLocation,
            childName: avsBookingRequests.childName,
            childAge: avsBookingRequests.childAge,
            schoolName: avsBookingRequests.schoolName,
            needDescription: avsBookingRequests.needDescription,
            interventionDomain: avsBookingRequests.interventionDomain,
            requestedDate: avsBookingRequests.requestedDate,
            requestedTimeSlot: avsBookingRequests.requestedTimeSlot,
            meetingType: avsBookingRequests.meetingType,
            status: avsBookingRequests.status,
            notes: avsBookingRequests.notes,
            amountMillimes: avsBookingRequests.amountMillimes,
            platformFeeMillimes: avsBookingRequests.platformFeeMillimes,
            avsPayoutMillimes: avsBookingRequests.avsPayoutMillimes,
            paymentStatus: avsBookingRequests.paymentStatus,
            paymentMethod: avsBookingRequests.paymentMethod,
            paymentReference: avsBookingRequests.paymentReference,
            paidAt: avsBookingRequests.paidAt,
            paymentMode: avsBookingRequests.paymentMode,
            platformCommissionPercent: avsBookingRequests.platformCommissionPercent,
            netPractitionerPayoutMillimes: avsBookingRequests.netPractitionerPayoutMillimes,
            liveSessionId: avsBookingRequests.liveSessionId,
            practitionerNotes: avsBookingRequests.practitionerNotes,
            escrowStatus: avsBookingRequests.escrowStatus,
            escrowReleasedAt: avsBookingRequests.escrowReleasedAt,
            refundedAt: avsBookingRequests.refundedAt,
            holdExpiresAt: avsBookingRequests.holdExpiresAt,
            cancellationReason: avsBookingRequests.cancellationReason,
            cancelledAt: avsBookingRequests.cancelledAt,
            cancelledByUserId: avsBookingRequests.cancelledByUserId,
            cancelledByRole: avsBookingRequests.cancelledByRole,
            refundAmountMillimes: avsBookingRequests.refundAmountMillimes,
            practitionerKeptMillimes: avsBookingRequests.practitionerKeptMillimes,
            platformKeptMillimes: avsBookingRequests.platformKeptMillimes,
            createdAt: avsBookingRequests.createdAt,
            updatedAt: avsBookingRequests.updatedAt,
            avsName: avsProfiles.displayName,
            avsSpecialty: avsProfiles.specialtyFr,
          })
          .from(avsBookingRequests)
          .innerJoin(avsProfiles, eq(avsBookingRequests.avsProfileId, avsProfiles.id))
          .orderBy(desc(avsBookingRequests.createdAt))
      : Promise.resolve([]),
    canManageProfiles ? getPractitionerCancellationCounts30Days() : Promise.resolve({}),
  ]);

  const ar = locale === "ar";

  return (
    <div className="space-y-6">
      <AdminPageHeader
        locale={locale}
        eyebrow={ar ? "إدارة شبكة المرافقة المدرسية" : "Réseau d'accompagnement scolaire"}
        title={ar ? "دليل ومواعيد المرافقين (AVS)" : "Annuaire & Réservations AVS"}
        description={
          ar
            ? "الإشراف على ملفات المرافقين في الدليل الوطني، ومنح شهادة اعتماد ANEI، ومتابعة حجوزات المواعيد بين الأولياء والمرافقين."
            : "Supervision des profils de l'annuaire, attribution des certifications ANEI, et suivi des demandes de rendez-vous parents-AVS."
        }
      />

      <AdminAvsManager
        locale={locale}
        initialProfiles={profiles}
        initialBookings={bookings}
        cancellationCounts30d={cancellationCounts30d}
        canManageProfiles={canManageProfiles}
        canManageBookings={canManageBookings}
      />

      <AdminFooter locale={locale} />
    </div>
  );
}
