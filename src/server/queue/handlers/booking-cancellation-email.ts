import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { avsBookingRequests, avsProfiles, user } from "@/server/db/schema";
import {
  parseOutboxPayload,
  type BookingCancellationEmailPayload,
} from "@/server/queue/event-types";
import type { OutboxHandler } from "@/server/queue/handler-types";
import {
  categorizeMailError,
  sendBookingCancellationEmail,
} from "@/server/services/mailer";

export const bookingCancellationEmailHandler: OutboxHandler<BookingCancellationEmailPayload> = {
  eventType: "BOOKING_CANCELLATION_EMAIL",
  parsePayload: (raw) => parseOutboxPayload("BOOKING_CANCELLATION_EMAIL", raw),
  async handle(_event, payload) {
    const [row] = await db
      .select({
        booking: avsBookingRequests,
        profileName: avsProfiles.displayName,
        profileUserId: avsProfiles.userId,
        directoryType: avsProfiles.directoryType,
        profileEmail: avsProfiles.email,
      })
      .from(avsBookingRequests)
      .innerJoin(avsProfiles, eq(avsProfiles.id, avsBookingRequests.avsProfileId))
      .where(eq(avsBookingRequests.id, payload.bookingId))
      .limit(1);

    if (!row) {
      return {
        outcome: "NON_RETRYABLE",
        error: { code: "BOOKING_NOT_FOUND", message: "Booking is unavailable" },
      };
    }

    const { booking } = row;
    let toEmail = booking.parentEmail;
    let recipientName = booking.parentName;
    let otherPartyName = row.profileName;

    if (payload.recipientRole === "PRACTITIONER") {
      const [pracUser] = row.profileUserId
        ? await db
            .select({ email: user.email, name: user.name })
            .from(user)
            .where(eq(user.id, row.profileUserId))
            .limit(1)
        : [undefined];
      toEmail = pracUser?.email || row.profileEmail || "";
      recipientName = pracUser?.name || row.profileName;
      otherPartyName = booking.parentName;
    }

    if (!toEmail) {
      return {
        outcome: "NON_RETRYABLE",
        error: { code: "RECIPIENT_NOT_FOUND", message: "Recipient email is unavailable" },
      };
    }

    const isPaid =
      booking.paymentMode === "PLATFORM_ESCROW" &&
      booking.refundAmountMillimes !== null &&
      booking.practitionerKeptMillimes !== null;

    try {
      await sendBookingCancellationEmail({
        to: toEmail,
        recipientName,
        recipientRole: payload.recipientRole,
        kind: payload.kind,
        otherPartyName,
        childName: booking.childName,
        requestedDate: String(booking.requestedDate),
        requestedTimeSlot: String(booking.requestedTimeSlot),
        directoryType: row.directoryType,
        isPaid,
        refundAmountMillimes: booking.refundAmountMillimes ?? 0,
        practitionerKeptMillimes: booking.practitionerKeptMillimes ?? 0,
        reason: booking.practitionerNotes ?? null,
        paymentStatus: booking.paymentStatus,
        locale: payload.locale,
      });
      return { outcome: "SUCCEEDED" };
    } catch (error) {
      const category = categorizeMailError(error);
      const retryable = category === "TIMEOUT" || category === "CONNECTION_REFUSED" || category === "DNS_ERROR";
      return {
        outcome: retryable ? "RETRYABLE" : "NON_RETRYABLE",
        error: {
          code: category,
          message: "Failed to dispatch booking cancellation email",
        },
      };
    }
  },
  async onTerminalFailure() {
    // Outbox table already records terminal failure status and metadata.
  },
};
