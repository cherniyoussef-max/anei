import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { avsBookingRequests, avsProfiles, notifications, personaMembership, user } from "@/server/db/schema";
import { hasActivePersona } from "@/server/queries/personas";
import { getSession } from "@/server/auth/session";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import {
  computeFreeSlots,
  getPractitionerProfile,
} from "@/server/practitioners/profile";
import { BLOCKING_BOOKING_STATUSES, getTunisNowParts } from "@/server/practitioners/availability-math";
import { computeBookingHoldExpiry, expireBookingHoldsTx } from "@/server/practitioners/booking-holds";
import {
  computeBookingAmounts,
  getBookingCommissionPercent,
  resolveSpecialistBaseMillimes,
} from "@/lib/booking-pricing";

const bookingSchema = z.object({
  avsProfileId: z.string().min(1).max(64),
  parentName: z.string().trim().min(2).max(120).optional(),
  parentPhone: z.string().trim().min(6).max(30),
  parentLocation: z.string().trim().max(120).optional(),
  childName: z.string().trim().min(2).max(120),
  childAge: z.coerce.number().int().min(1).max(30).optional(),
  schoolName: z.string().trim().max(160).optional().default(""),
  needDescription: z.string().trim().min(5).max(3000),
  interventionDomain: z.string().trim().max(100).optional().default(""),
  requestedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date format (YYYY-MM-DD)"),
  requestedTimeSlot: z.string().trim().min(3).max(50),
  meetingType: z.enum(["IN_PERSON", "ONLINE", "HOME", "ONLINE_VISIO"]).default("IN_PERSON"),
  notes: z.string().trim().max(1000).optional().default(""),
  paymentMethod: z.enum(["CARD_ESCROW", "CLICTOPAY", "PAY_ON_SITE"]).default("CARD_ESCROW"),
  locale: z.enum(["fr", "ar", "en"]).default("fr"),
});

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ ok: false, error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }
  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;

  // Enforce authentication: parent MUST have an account and be logged in
  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json(
      {
        ok: false,
        error: "AUTH_REQUIRED",
        message: "Veuillez créer un compte ou vous connecter pour envoyer une demande de rendez-vous.",
      },
      { status: 401 }
    );
  }

  if (await isImpersonationActive(await headers())) {
    return NextResponse.json({ ok: false, error: "MUTATION_BLOCKED_IN_IMPERSONATION" }, { status: 403 });
  }

  const rate = await consumeRateLimit(`avs-booking:${session.user.id}`, 10, 3600);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  const body = await readLimitedJson(request).catch(() => null);
  const parsed = bookingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "INVALID_INPUT", issues: parsed.error.flatten() }, { status: 400 });
  }

  // Check target AVS or Specialist profile exists and is visible via unified service
  const profile = await getPractitionerProfile({ id: parsed.data.avsProfileId });
  if (!profile || !profile.visible || profile.verificationStatus === "SUSPENDED") {
    return NextResponse.json({ ok: false, error: "AVS_NOT_FOUND" }, { status: 404 });
  }

  const isOnline = parsed.data.meetingType === "ONLINE" || parsed.data.meetingType === "ONLINE_VISIO";
  const isSpecialist = profile.directoryType === "SPECIALIST";
  const practitionerId = profile.userId;
  const persona = isSpecialist ? "SPECIALIST" : "AVS";
  if (!practitionerId || practitionerId === session.user.id) {
    return NextResponse.json({ ok: false, error: "PRACTITIONER_UNAVAILABLE" }, { status: 409 });
  }
  const { requestedDate, requestedTimeSlot, meetingType } = parsed.data;
  const { dateIso: today } = getTunisNowParts();
  const date = new Date(`${requestedDate}T12:00:00Z`);
  const slot = requestedTimeSlot.match(/^([01]\d|2[0-3]):[0-5]\d/)?.[0];
  const storedSlot = isSpecialist ? `${slot} (${profile.consultationDurationMinutes || 45}m)` : `${slot} - 1h`;
  const validDate = Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === requestedDate && requestedDate > today;
  const validMode = (!isSpecialist || meetingType !== "HOME")
    && (isOnline ? profile.acceptedModalities !== "IN_PERSON_ONLY" : profile.acceptedModalities !== "ONLINE_ONLY");
  if (!validDate || !slot || requestedTimeSlot !== storedSlot || !validMode || profile.availabilityStatusLabel === "UNAVAILABLE") {
    return NextResponse.json({ ok: false, error: "SLOT_UNAVAILABLE" }, { status: 422 });
  }
  const targetModality = isOnline ? "ONLINE" : meetingType === "HOME" ? "HOME" : "IN_PERSON";
  // Releasing overdue payment holds first guarantees slot checks reflect true active reservations.
  const daySlots = await computeFreeSlots(profile.id, requestedDate, requestedDate, targetModality);
  const matchingSlot =
    daySlots.find((s) => s.startTime === slot) ??
    (meetingType === "HOME"
      ? (await computeFreeSlots(profile.id, requestedDate, requestedDate, "IN_PERSON")).find((s) => s.startTime === slot)
      : undefined);

  const [alreadyBooked] = await db
    .select({ id: avsBookingRequests.id })
    .from(avsBookingRequests)
    .where(
      and(
        eq(avsBookingRequests.avsProfileId, profile.id),
        eq(avsBookingRequests.requestedDate, requestedDate),
        sql`left(${avsBookingRequests.requestedTimeSlot}, 5) = ${slot}`,
        inArray(avsBookingRequests.status, [...BLOCKING_BOOKING_STATUSES]),
      ),
    )
    .limit(1);
  if (alreadyBooked) {
    return NextResponse.json(
      { ok: false, error: "SLOT_ALREADY_BOOKED", message: "Ce créneau horaire est déjà réservé pour cette date." },
      { status: 409 },
    );
  }
  if (!matchingSlot) {
    return NextResponse.json({ ok: false, error: "SLOT_UNAVAILABLE" }, { status: 422 });
  }

  // Specialists always use online checkout via ClicToPay (15% platform fee); AVS keeps the request-only flow.
  const onSite = !isSpecialist;
  const avsFallbackRate = profile.hourlyRateMillimes > 0 ? profile.hourlyRateMillimes : isOnline ? 35000 : 40000;
  const avsPayoutMillimes = isSpecialist
    ? resolveSpecialistBaseMillimes(profile, meetingType)
    : avsFallbackRate;
  const { platformCommissionPercent, platformFeeMillimes, totalAmountMillimes } = computeBookingAmounts(
    avsPayoutMillimes,
    getBookingCommissionPercent(isSpecialist),
  );
  const paymentMode = onSite ? "PAY_ON_SITE" : "PLATFORM_ESCROW";
  const paymentStatus = onSite ? "PAY_ON_SITE" : "PENDING_PAYMENT";
  const initialStatus = isSpecialist ? "AWAITING_PAYMENT" : "AWAITING_PRACTITIONER_CONFIRMATION";

  const parentName = parsed.data.parentName || session.user.name || "Parent";
  const parentEmail = session.user.email;

  let booking: typeof avsBookingRequests.$inferSelect | "unavailable" | null;
  try {
    booking = await db.transaction(async (tx) => {
      const now = new Date();
      const [membership] = await tx.select({ status: personaMembership.status }).from(personaMembership)
        .where(and(eq(personaMembership.userId, practitionerId), eq(personaMembership.persona, persona))).for("share");
      if (membership?.status !== "ACTIVE") return "unavailable" as const;
      // Serialize across legacy duration strings for the same practitioner and day.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`booking:${profile.id}:${requestedDate}`}, 0))`);
      // Expire overdue payment holds inside the same advisory lock before checking conflicts or inserting.
      await expireBookingHoldsTx(tx, {
        now,
        avsProfileId: profile.id,
        requestedDate,
      });
      const [existing] = await tx.select({ id: avsBookingRequests.id }).from(avsBookingRequests)
        .where(and(
          eq(avsBookingRequests.avsProfileId, profile.id), eq(avsBookingRequests.requestedDate, requestedDate),
          sql`left(${avsBookingRequests.requestedTimeSlot}, 5) = ${slot}`,
          inArray(avsBookingRequests.status, [...BLOCKING_BOOKING_STATUSES]),
        )).limit(1);
      if (existing) return null;

      const holdExpiresAt = isSpecialist ? computeBookingHoldExpiry(now) : null;
      const [inserted] = await tx
      .insert(avsBookingRequests)
      .values({
        avsProfileId: parsed.data.avsProfileId,
        parentUserId: session.user.id,
        parentName,
        parentEmail,
        parentPhone: parsed.data.parentPhone,
        parentLocation: parsed.data.parentLocation || null,
        childName: parsed.data.childName,
        childAge: parsed.data.childAge ?? null,
        schoolName: parsed.data.schoolName || null,
        needDescription: parsed.data.needDescription,
        interventionDomain: parsed.data.interventionDomain || null,
        requestedDate: parsed.data.requestedDate,
        requestedTimeSlot: storedSlot,
        meetingType: parsed.data.meetingType,
        status: initialStatus,
        holdExpiresAt,
        notes: parsed.data.notes || null,
        amountMillimes: totalAmountMillimes,
        platformFeeMillimes,
        avsPayoutMillimes,
        paymentMode,
        platformCommissionPercent,
        netPractitionerPayoutMillimes: avsPayoutMillimes,
        escrowStatus: "NOT_APPLICABLE",
        paymentStatus,
        paymentMethod: onSite ? "PAY_ON_SITE" : "AWAITING_PROVIDER",
      })
      .returning();
      // Only notify the practitioner immediately for AVS requests or once specialist payment is confirmed.
      if (!isSpecialist) {
        const [owner] = await tx.select({ locale: user.locale }).from(user).where(eq(user.id, practitionerId));
        const locale = owner?.locale === "ar" ? "ar" : "fr";
        await tx.insert(notifications).values({
          userId: practitionerId,
          type: "booking_requested",
          title: locale === "ar" ? "طلب موعد جديد" : "Nouvelle demande de rendez-vous",
          body: locale === "ar" ? "راجع الطلب في مساحة المواعيد." : "Consultez la demande dans votre espace de rendez-vous.",
          href: `/${locale}/avs/espace`,
        });
      }
      return inserted;
    });
  } catch (err: unknown) {
    const dbErr = err as { code?: string; message?: string; cause?: { code?: string } };
    if (dbErr?.cause?.code === "23505" || dbErr?.code === "23505" || dbErr?.message?.includes("avs_booking_slot_unique")) {
      return NextResponse.json(
        { ok: false, error: "SLOT_ALREADY_BOOKED", message: "Ce créneau horaire est déjà réservé pour cette date." },
        { status: 409 }
      );
    }
    throw err;
  }

  if (booking === "unavailable") {
    return NextResponse.json({ ok: false, error: "PRACTITIONER_UNAVAILABLE" }, { status: 409 });
  }
  if (!booking) {
    return NextResponse.json({ ok: false, error: "SLOT_ALREADY_BOOKED" }, { status: 409 });
  }

  return NextResponse.json(
    {
      ok: true,
      booking: {
        id: booking.id,
        avsProfileId: booking.avsProfileId,
        avsName: profile.displayName,
        requestedDate: booking.requestedDate,
        requestedTimeSlot: booking.requestedTimeSlot,
        status: booking.status,
        paymentStatus,
        holdExpiresAt: booking.holdExpiresAt ? booking.holdExpiresAt.toISOString() : null,
        escrow: null,
      },
    },
    { status: 201 }
  );
}

export async function GET() {
  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Check if user is an AVS or Specialist practitioner
  const avsProfile = await getPractitionerProfile({ userId: session.user.id });

  if (avsProfile && await hasActivePersona(session.user.id, avsProfile.directoryType === "SPECIALIST" ? "SPECIALIST" : "AVS")) {
    const requests = await db
      .select({
        id: avsBookingRequests.id,
        parentName: avsBookingRequests.parentName,
        parentEmail: avsBookingRequests.parentEmail,
        parentPhone: avsBookingRequests.parentPhone,
        childName: avsBookingRequests.childName,
        childAge: avsBookingRequests.childAge,
        schoolName: avsBookingRequests.schoolName,
        needDescription: avsBookingRequests.needDescription,
        requestedDate: avsBookingRequests.requestedDate,
        requestedTimeSlot: avsBookingRequests.requestedTimeSlot,
        meetingType: avsBookingRequests.meetingType,
        status: avsBookingRequests.status,
        amountMillimes: avsBookingRequests.amountMillimes,
        platformFeeMillimes: avsBookingRequests.platformFeeMillimes,
        avsPayoutMillimes: avsBookingRequests.avsPayoutMillimes,
        paymentStatus: avsBookingRequests.paymentStatus,
        paymentReference: avsBookingRequests.paymentReference,
        createdAt: avsBookingRequests.createdAt,
      })
      .from(avsBookingRequests)
      .where(and(eq(avsBookingRequests.avsProfileId, avsProfile.id), ne(avsBookingRequests.status, "AWAITING_PAYMENT")))
      .orderBy(desc(avsBookingRequests.createdAt));

    return NextResponse.json({ ok: true, role: avsProfile.directoryType, requests });
  }

  // Otherwise return parent's requests with Escrow details
  const parentRequests = await db
    .select({
      id: avsBookingRequests.id,
      avsProfileId: avsBookingRequests.avsProfileId,
      avsName: avsProfiles.displayName,
      avsSpecialty: avsProfiles.specialtyFr,
      childName: avsBookingRequests.childName,
      requestedDate: avsBookingRequests.requestedDate,
      requestedTimeSlot: avsBookingRequests.requestedTimeSlot,
      meetingType: avsBookingRequests.meetingType,
      status: avsBookingRequests.status,
      amountMillimes: avsBookingRequests.amountMillimes,
      platformFeeMillimes: avsBookingRequests.platformFeeMillimes,
      avsPayoutMillimes: avsBookingRequests.avsPayoutMillimes,
      paymentStatus: avsBookingRequests.paymentStatus,
      paymentReference: avsBookingRequests.paymentReference,
      paidAt: avsBookingRequests.paidAt,
      createdAt: avsBookingRequests.createdAt,
    })
    .from(avsBookingRequests)
    .innerJoin(avsProfiles, eq(avsBookingRequests.avsProfileId, avsProfiles.id))
    .where(eq(avsBookingRequests.parentUserId, session.user.id))
    .orderBy(desc(avsBookingRequests.createdAt));

  return NextResponse.json({ ok: true, role: "PARENT", requests: parentRequests });
}
