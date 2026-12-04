import { and, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { auditLogs, avsBookingRequests, avsProfiles, notifications, personaMembership, user } from "@/server/db/schema";

export type BookingDecision = "CONFIRMED" | "DECLINED" | "COMPLETED";

export async function changePractitionerBooking(input: {
  id: string;
  actorId: string;
  administrative?: boolean;
  status: BookingDecision;
  notes?: string;
}) {
  return db.transaction(async (tx) => {
    const [record] = await tx
      .select({
        booking: avsBookingRequests,
        practitionerId: avsProfiles.userId,
        directoryType: avsProfiles.directoryType,
      })
      .from(avsBookingRequests)
      .innerJoin(avsProfiles, eq(avsProfiles.id, avsBookingRequests.avsProfileId))
      .where(eq(avsBookingRequests.id, input.id))
      .for("update", { of: avsBookingRequests });
    if (!record) return { kind: "missing" as const };

    const { booking, practitionerId, directoryType } = record;
    if (!input.administrative) {
      if (practitionerId !== input.actorId) return { kind: "missing" as const };
      const persona = directoryType === "SPECIALIST" ? "SPECIALIST" : "AVS";
      const [membership] = await tx.select({ status: personaMembership.status }).from(personaMembership)
        .where(and(eq(personaMembership.userId, input.actorId), eq(personaMembership.persona, persona)))
        .for("share");
      if (membership?.status !== "ACTIVE") return { kind: "forbidden" as const };
    }

    if (booking.status === input.status) return { kind: "ok" as const, status: booking.status };
    const awaitingDecision = booking.status === "PENDING" || booking.status === "AWAITING_PRACTITIONER_CONFIRMATION";
    const validTransition = input.status === "COMPLETED" ? booking.status === "CONFIRMED" : awaitingDecision;
    if (!validTransition) return { kind: "invalid_transition" as const };
    // Recommendations or appointment decisions never verify or settle a payment.
    if (input.status === "CONFIRMED" && booking.paymentStatus === "PENDING_PAYMENT") {
      return { kind: "payment_pending" as const };
    }

    await tx.update(avsBookingRequests).set({
      status: input.status,
      practitionerNotes: input.notes,
      updatedAt: new Date(),
    }).where(eq(avsBookingRequests.id, input.id));

    await tx.insert(auditLogs).values({
      actorUserId: input.actorId,
      action: "practitioner.booking.status",
      entityType: "avs_booking_requests",
      entityId: input.id,
      metadata: { fromStatus: booking.status, toStatus: input.status },
    });

    if (booking.parentUserId) {
      const [recipient] = await tx.select({ locale: user.locale }).from(user).where(eq(user.id, booking.parentUserId));
      const locale = recipient?.locale === "ar" ? "ar" : "fr";
      const title = {
        CONFIRMED: { fr: "Rendez-vous confirmé", ar: "تم تأكيد الموعد" },
        DECLINED: { fr: "Demande de rendez-vous refusée", ar: "تم رفض طلب الموعد" },
        COMPLETED: { fr: "Rendez-vous terminé", ar: "اكتمل الموعد" },
      }[input.status][locale];
      await tx.insert(notifications).values({
        userId: booking.parentUserId,
        type: "booking_status",
        title,
        body: locale === "ar" ? "يمكنك الاطلاع على تحديث الطلب في مساحة المواعيد." : "Vous pouvez consulter la mise à jour dans votre espace de rendez-vous.",
        href: `/${locale}/mes-rendez-vous`,
      });
    }

    return { kind: "ok" as const, status: input.status };
  });
}
