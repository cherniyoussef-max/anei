import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/server/db";
import {
  auditLogs,
  careConversation,
  careConversationParticipant,
  parentStudentLink,
  personaMembership,
  specialistStudentAssignment,
} from "@/server/db/schema";
import {
  accessibleParentLinkVerificationStatuses,
  verifiedParentLinkVerificationStatuses,
} from "@/modules/relationships/domain/permissions";
import { dispatchCareNotification } from "@/server/services/care-notifications";
import {
  isParentAuthorizedForCareAssignment,
} from "@/server/queries/relationships";
import { acquireFamilyPairLock } from "@/server/services/relationships";

export type CareRequestInput = {
  parentUserId: string;
  studentUserId: string;
  specialistUserId: string;
  requestMessage?: string | null;
  consentAccepted: boolean;
  consentVersion?: string;
};

export type CareRequestResult =
  | { kind: "ok"; id: string }
  | { kind: "consent_required" }
  | { kind: "self_assignment" }
  | { kind: "forbidden_student" }
  | { kind: "verification_required" }
  | { kind: "invalid_persona" }
  | { kind: "specialist_not_active" }
  | { kind: "already_exists" };

export type AcceptCareRequestResult =
  | { kind: "ok"; id: string; conversationId: string }
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "authorization_invalidated" }
  | { kind: "invalid_status"; currentStatus: string };

export type DeclineCareRequestResult =
  | { kind: "ok"; id: string }
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "invalid_status"; currentStatus: string };

export type EndCareRelationshipResult =
  | { kind: "ok"; id: string }
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "invalid_status"; currentStatus: string };

/**
 * Parent creates a care request to an active specialist for a verified linked child.
 * Existing LEGACY_UNREVIEWED links keep their established access, whereas opening
 * a new specialist care relationship requires an explicitly verified family link
 * and an active PARENT persona, serialized under the family pair advisory lock.
 */
export async function requestCareRelationship(input: CareRequestInput): Promise<CareRequestResult> {
  if (!input.consentAccepted) {
    return { kind: "consent_required" };
  }

  if (
    input.parentUserId === input.specialistUserId ||
    input.parentUserId === input.studentUserId ||
    input.specialistUserId === input.studentUserId
  ) {
    return { kind: "self_assignment" };
  }

  const sanitizedMessage = input.requestMessage ? input.requestMessage.trim().slice(0, 1000) : null;
  const now = new Date();

  const txResult = await db.transaction(async (tx): Promise<CareRequestResult> => {
    await acquireFamilyPairLock(tx, input.parentUserId, input.studentUserId);

    const personas = await tx
      .select({ userId: personaMembership.userId, persona: personaMembership.persona })
      .from(personaMembership)
      .where(
        and(
          eq(personaMembership.status, "ACTIVE"),
          inArray(personaMembership.userId, [
            input.parentUserId,
            input.studentUserId,
            input.specialistUserId,
          ]),
        ),
      );

    const isParent = personas.some(
      (p) => p.userId === input.parentUserId && p.persona === "PARENT",
    );
    const isStudent = personas.some(
      (p) => p.userId === input.studentUserId && p.persona === "STUDENT",
    );
    if (!isParent || !isStudent) {
      return { kind: "invalid_persona" };
    }

    const [linkRow] = await tx
      .select({ verificationStatus: parentStudentLink.verificationStatus })
      .from(parentStudentLink)
      .where(
        and(
          eq(parentStudentLink.parentUserId, input.parentUserId),
          eq(parentStudentLink.studentUserId, input.studentUserId),
          eq(parentStudentLink.status, "ACTIVE"),
        ),
      )
      .limit(1);

    const isVerifiedLinked =
      Boolean(linkRow) &&
      (verifiedParentLinkVerificationStatuses as readonly string[]).includes(
        linkRow!.verificationStatus,
      );

    if (!isVerifiedLinked) {
      const hasLegacyLink =
        Boolean(linkRow) &&
        (accessibleParentLinkVerificationStatuses as readonly string[]).includes(
          linkRow!.verificationStatus,
        );
      return { kind: hasLegacyLink ? "verification_required" : "forbidden_student" };
    }

    const isSpecialistActive = personas.some(
      (p) => p.userId === input.specialistUserId && p.persona === "SPECIALIST",
    );
    if (!isSpecialistActive) {
      return { kind: "specialist_not_active" };
    }

    const existing = await tx
      .select({ id: specialistStudentAssignment.id, status: specialistStudentAssignment.status })
      .from(specialistStudentAssignment)
      .where(
        and(
          eq(specialistStudentAssignment.specialistUserId, input.specialistUserId),
          eq(specialistStudentAssignment.studentUserId, input.studentUserId),
          inArray(specialistStudentAssignment.status, ["PENDING", "ACTIVE"]),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      return { kind: "already_exists" };
    }

    const [created] = await tx
      .insert(specialistStudentAssignment)
      .values({
        specialistUserId: input.specialistUserId,
        studentUserId: input.studentUserId,
        status: "PENDING",
        createdBy: input.parentUserId,
        requestedByUserId: input.parentUserId,
        requestMessage: sanitizedMessage,
        consentAcceptedAt: now,
        consentVersion: input.consentVersion || "v1.0",
        requiresVerifiedParent: true,
        startDate: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId: input.parentUserId,
      action: "care.relationship.request",
      entityType: "specialist_student_assignment",
      entityId: created.id,
      metadata: {
        specialistUserId: input.specialistUserId,
        studentUserId: input.studentUserId,
        requestedByUserId: input.parentUserId,
      },
    });

    return { kind: "ok", id: created.id };
  });

  if (txResult.kind === "ok") {
    // Notify specialist only after commit (never include message content or child clinical data)
    await dispatchCareNotification({
      recipientUserId: input.specialistUserId,
      type: "CARE_REQUEST_RECEIVED",
      titleFr: "Nouvelle demande de suivi",
      titleAr: "طلب متابعة وتأهيل جديد",
      bodyFr: "Vous avez reçu une nouvelle demande d'accompagnement sur ANEI.",
      bodyAr: "لقد تلقيتم طلب متابعة ورعاية جديد على منصة ANEI.",
      href: "/specialist/demandes",
    }).catch(() => undefined);
  }

  return txResult;
}

/**
 * Specialist accepts a pending care request.
 * Acquires the requesting guardian's family-pair lock and revalidates inside the
 * write transaction that both guardian authority (active PARENT + required link
 * status) and student persona remain valid. Invalidated pending requests are
 * transitioned to CANCELLED cleanly with zero active assignment or conversation.
 * For verified-required relationships, only verified active guardians join the
 * new conversation (LEGACY_UNREVIEWED guardians are excluded).
 */
export async function acceptCareRelationship(
  specialistUserId: string,
  relationshipId: string,
): Promise<AcceptCareRequestResult> {
  const notifyState: {
    target: {
      requestedByUserId: string;
      studentUserId: string;
      requiresVerifiedParent: boolean;
    } | null;
  } = { target: null };

  const txResult = await db.transaction(async (tx): Promise<AcceptCareRequestResult> => {
    const [initial] = await tx
      .select({
        id: specialistStudentAssignment.id,
        specialistUserId: specialistStudentAssignment.specialistUserId,
        studentUserId: specialistStudentAssignment.studentUserId,
        requestedByUserId: specialistStudentAssignment.requestedByUserId,
        status: specialistStudentAssignment.status,
      })
      .from(specialistStudentAssignment)
      .where(eq(specialistStudentAssignment.id, relationshipId))
      .limit(1);

    if (!initial) return { kind: "not_found" };
    if (initial.specialistUserId !== specialistUserId) return { kind: "forbidden" };

    if (initial.requestedByUserId) {
      await acquireFamilyPairLock(tx, initial.requestedByUserId, initial.studentUserId);
    }

    const [existing] = await tx
      .select()
      .from(specialistStudentAssignment)
      .where(eq(specialistStudentAssignment.id, relationshipId))
      .limit(1);

    if (!existing) return { kind: "not_found" };
    if (existing.specialistUserId !== specialistUserId) return { kind: "forbidden" };
    if (existing.status === "CANCELLED") {
      return { kind: "authorization_invalidated" };
    }
    if (existing.status !== "PENDING") {
      return { kind: "invalid_status", currentStatus: existing.status };
    }

    const [specPersona] = await tx
      .select({ id: personaMembership.id })
      .from(personaMembership)
      .where(
        and(
          eq(personaMembership.userId, specialistUserId),
          eq(personaMembership.persona, "SPECIALIST"),
          eq(personaMembership.status, "ACTIVE"),
        ),
      )
      .limit(1);
    if (!specPersona) return { kind: "forbidden" };

    const now = new Date();
    const allowedVerificationStatuses = existing.requiresVerifiedParent
      ? [...verifiedParentLinkVerificationStatuses]
      : [...accessibleParentLinkVerificationStatuses];

    let guardianAuthorityValid = false;
    if (existing.requestedByUserId) {
      const partyPersonas = await tx
        .select({ userId: personaMembership.userId, persona: personaMembership.persona })
        .from(personaMembership)
        .where(
          and(
            eq(personaMembership.status, "ACTIVE"),
            inArray(personaMembership.userId, [existing.requestedByUserId, existing.studentUserId]),
          ),
        );

      const guardianActive = partyPersonas.some(
        (p) => p.userId === existing.requestedByUserId && p.persona === "PARENT",
      );
      const studentActive = partyPersonas.some(
        (p) => p.userId === existing.studentUserId && p.persona === "STUDENT",
      );

      if (guardianActive && studentActive) {
        const [validLink] = await tx
          .select({ id: parentStudentLink.id })
          .from(parentStudentLink)
          .where(
            and(
              eq(parentStudentLink.parentUserId, existing.requestedByUserId),
              eq(parentStudentLink.studentUserId, existing.studentUserId),
              eq(parentStudentLink.status, "ACTIVE"),
              inArray(parentStudentLink.verificationStatus, allowedVerificationStatuses),
            ),
          )
          .limit(1);
        guardianAuthorityValid = Boolean(validLink);
      }
    }

    if (!guardianAuthorityValid) {
      const [cancelled] = await tx
        .update(specialistStudentAssignment)
        .set({
          status: "CANCELLED",
          endDate: now,
          endReason: "GUARDIAN_AUTHORIZATION_INVALID",
          updatedAt: now,
        })
        .where(
          and(
            eq(specialistStudentAssignment.id, relationshipId),
            eq(specialistStudentAssignment.status, "PENDING"),
          ),
        )
        .returning({ id: specialistStudentAssignment.id });

      if (!cancelled) {
        const [latest] = await tx
          .select({ status: specialistStudentAssignment.status })
          .from(specialistStudentAssignment)
          .where(eq(specialistStudentAssignment.id, relationshipId))
          .limit(1);
        if (!latest) return { kind: "not_found" };
        if (latest.status === "CANCELLED") return { kind: "authorization_invalidated" };
        return { kind: "invalid_status", currentStatus: latest.status };
      }

      await tx.insert(auditLogs).values({
        actorUserId: specialistUserId,
        action: "care.relationship.cancelled",
        entityType: "specialist_student_assignment",
        entityId: relationshipId,
        metadata: {
          reason: "GUARDIAN_AUTHORIZATION_INVALID",
          requestedByUserId: existing.requestedByUserId,
          studentUserId: existing.studentUserId,
        },
      });

      return { kind: "authorization_invalidated" };
    }

    const [activated] = await tx
      .update(specialistStudentAssignment)
      .set({
        status: "ACTIVE",
        startDate: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(specialistStudentAssignment.id, relationshipId),
          eq(specialistStudentAssignment.status, "PENDING"),
        ),
      )
      .returning({ id: specialistStudentAssignment.id });

    if (!activated) {
      const [latest] = await tx
        .select({ status: specialistStudentAssignment.status })
        .from(specialistStudentAssignment)
        .where(eq(specialistStudentAssignment.id, relationshipId))
        .limit(1);
      if (!latest) return { kind: "not_found" };
      if (latest.status === "CANCELLED") return { kind: "authorization_invalidated" };
      return { kind: "invalid_status", currentStatus: latest.status };
    }

    let [conversation] = await tx
      .select()
      .from(careConversation)
      .where(eq(careConversation.careRelationshipId, relationshipId))
      .limit(1);

    if (!conversation) {
      const [newConv] = await tx
        .insert(careConversation)
        .values({
          specialistUserId: existing.specialistUserId,
          studentUserId: existing.studentUserId,
          careRelationshipId: relationshipId,
          status: "OPEN",
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      conversation = newConv;

      await tx
        .insert(careConversationParticipant)
        .values({
          conversationId: conversation.id,
          userId: existing.specialistUserId,
          role: "SPECIALIST",
          createdAt: now,
        })
        .onConflictDoNothing();

      // Add only parents meeting the relationship's verification policy inside tx
      const eligibleParents = await tx
        .select({ parentUserId: parentStudentLink.parentUserId })
        .from(parentStudentLink)
        .innerJoin(
          personaMembership,
          and(
            eq(personaMembership.userId, parentStudentLink.parentUserId),
            eq(personaMembership.persona, "PARENT"),
            eq(personaMembership.status, "ACTIVE"),
          ),
        )
        .where(
          and(
            eq(parentStudentLink.studentUserId, existing.studentUserId),
            eq(parentStudentLink.status, "ACTIVE"),
            inArray(parentStudentLink.verificationStatus, allowedVerificationStatuses),
          ),
        );

      for (const parentId of Array.from(new Set(eligibleParents.map((p) => p.parentUserId)))) {
        await tx
          .insert(careConversationParticipant)
          .values({
            conversationId: conversation.id,
            userId: parentId,
            role: "PARENT",
            createdAt: now,
          })
          .onConflictDoNothing();
      }
    }

    await tx.insert(auditLogs).values({
      actorUserId: specialistUserId,
      action: "care.relationship.accept",
      entityType: "specialist_student_assignment",
      entityId: relationshipId,
    });

    if (existing.requestedByUserId) {
      notifyState.target = {
        requestedByUserId: existing.requestedByUserId,
        studentUserId: existing.studentUserId,
        requiresVerifiedParent: existing.requiresVerifiedParent,
      };
    }

    return { kind: "ok", id: relationshipId, conversationId: conversation.id };
  });

  const acceptNotifyTarget = notifyState.target;
  if (
    txResult.kind === "ok" &&
    acceptNotifyTarget &&
    (await isParentAuthorizedForCareAssignment(
      acceptNotifyTarget.requestedByUserId,
      acceptNotifyTarget.studentUserId,
      acceptNotifyTarget.requiresVerifiedParent,
    ))
  ) {
    await dispatchCareNotification({
      recipientUserId: acceptNotifyTarget.requestedByUserId,
      type: "CARE_REQUEST_ACCEPTED",
      titleFr: "Demande de suivi acceptée",
      titleAr: "تم قبول طلب المتابعة",
      bodyFr: "Votre demande de suivi a été acceptée par le spécialiste sur ANEI.",
      bodyAr: "تم قبول طلبكم للمتابعة والتأهيل من قِبل المختص على منصة ANEI.",
      href: "/parent/specialistes",
    }).catch(() => undefined);
  }

  return txResult;
}

/**
 * Specialist declines a pending care request.
 * Competes atomically with acceptCareRelationship and family revocation on the
 * PENDING transition so only the winning transition records an audit event or notification.
 */
export async function declineCareRelationship(
  specialistUserId: string,
  relationshipId: string,
  declineReason?: string | null,
): Promise<DeclineCareRequestResult> {
  const declineNotifyState: {
    target: {
      requestedByUserId: string;
      studentUserId: string;
      requiresVerifiedParent: boolean;
    } | null;
  } = { target: null };

  const txResult = await db.transaction(async (tx): Promise<DeclineCareRequestResult> => {
    const [initial] = await tx
      .select({
        id: specialistStudentAssignment.id,
        specialistUserId: specialistStudentAssignment.specialistUserId,
        studentUserId: specialistStudentAssignment.studentUserId,
        requestedByUserId: specialistStudentAssignment.requestedByUserId,
      })
      .from(specialistStudentAssignment)
      .where(eq(specialistStudentAssignment.id, relationshipId))
      .limit(1);

    if (!initial) return { kind: "not_found" };
    if (initial.specialistUserId !== specialistUserId) return { kind: "forbidden" };

    if (initial.requestedByUserId) {
      await acquireFamilyPairLock(tx, initial.requestedByUserId, initial.studentUserId);
    }

    const [existing] = await tx
      .select()
      .from(specialistStudentAssignment)
      .where(eq(specialistStudentAssignment.id, relationshipId))
      .limit(1);

    if (!existing) return { kind: "not_found" };
    if (existing.specialistUserId !== specialistUserId) return { kind: "forbidden" };
    if (existing.status !== "PENDING") {
      return { kind: "invalid_status", currentStatus: existing.status };
    }

    const now = new Date();
    const sanitizedReason = declineReason ? declineReason.trim().slice(0, 500) : null;

    const [declined] = await tx
      .update(specialistStudentAssignment)
      .set({
        status: "DECLINED",
        declineReason: sanitizedReason,
        endDate: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(specialistStudentAssignment.id, relationshipId),
          eq(specialistStudentAssignment.status, "PENDING"),
        ),
      )
      .returning({ id: specialistStudentAssignment.id });

    if (!declined) {
      const [latest] = await tx
        .select({ status: specialistStudentAssignment.status })
        .from(specialistStudentAssignment)
        .where(eq(specialistStudentAssignment.id, relationshipId))
        .limit(1);
      if (!latest) return { kind: "not_found" };
      return { kind: "invalid_status", currentStatus: latest.status };
    }

    await tx.insert(auditLogs).values({
      actorUserId: specialistUserId,
      action: "care.relationship.decline",
      entityType: "specialist_student_assignment",
      entityId: relationshipId,
      metadata: { reason: sanitizedReason },
    });

    if (existing.requestedByUserId) {
      declineNotifyState.target = {
        requestedByUserId: existing.requestedByUserId,
        studentUserId: existing.studentUserId,
        requiresVerifiedParent: existing.requiresVerifiedParent,
      };
    }

    return { kind: "ok", id: relationshipId };
  });

  const declineNotifyTarget = declineNotifyState.target;
  if (
    txResult.kind === "ok" &&
    declineNotifyTarget &&
    (await isParentAuthorizedForCareAssignment(
      declineNotifyTarget.requestedByUserId,
      declineNotifyTarget.studentUserId,
      declineNotifyTarget.requiresVerifiedParent,
    ))
  ) {
    await dispatchCareNotification({
      recipientUserId: declineNotifyTarget.requestedByUserId,
      type: "CARE_REQUEST_DECLINED",
      titleFr: "Demande de suivi non retenue",
      titleAr: "اعتذار عن قبول طلب المتابعة",
      bodyFr: "Le spécialiste n'a pas pu donner suite à votre demande de prise en charge.",
      bodyAr: "اعتذر المختص عن قبول طلب المتابعة في الوقت الحالي.",
      href: "/parent/specialistes",
    }).catch(() => undefined);
  }

  return txResult;
}

/**
 * Specialist, authorized linked parent, or admin ends an active care relationship.
 * Transitions assignment to ENDED, sets conversation to READ_ONLY, and audits.
 */
export async function endCareRelationship(
  actorUserId: string,
  relationshipId: string,
  endReason?: string | null,
  isAdmin = false,
): Promise<EndCareRelationshipResult> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(specialistStudentAssignment)
      .where(eq(specialistStudentAssignment.id, relationshipId))
      .limit(1);

    if (!existing) return { kind: "not_found" };
    if (existing.status !== "ACTIVE") {
      return { kind: "invalid_status", currentStatus: existing.status };
    }

    let isAuthorized = false;
    let callerRole: "SPECIALIST" | "PARENT" | "ADMIN" = "ADMIN";

    if (isAdmin) {
      isAuthorized = true;
      callerRole = "ADMIN";
    } else if (existing.specialistUserId === actorUserId) {
      isAuthorized = true;
      callerRole = "SPECIALIST";
    } else {
      const isParent = await isParentAuthorizedForCareAssignment(
        actorUserId,
        existing.studentUserId,
        existing.requiresVerifiedParent,
      );
      if (isParent) {
        isAuthorized = true;
        callerRole = "PARENT";
      }
    }

    if (!isAuthorized) return { kind: "forbidden" };

    const now = new Date();
    const sanitizedReason = endReason ? endReason.trim().slice(0, 500) : null;

    await tx
      .update(specialistStudentAssignment)
      .set({
        status: "ENDED",
        endedByUserId: actorUserId,
        endReason: sanitizedReason,
        endDate: now,
        updatedAt: now,
      })
      .where(eq(specialistStudentAssignment.id, relationshipId));

    // Freeze conversation to READ_ONLY
    await tx
      .update(careConversation)
      .set({
        status: "READ_ONLY",
        updatedAt: now,
      })
      .where(eq(careConversation.careRelationshipId, relationshipId));

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "care.relationship.end",
      entityType: "specialist_student_assignment",
      entityId: relationshipId,
      metadata: { callerRole, reason: sanitizedReason },
    });

    if (callerRole === "SPECIALIST") {
      if (
        existing.requestedByUserId &&
        (await isParentAuthorizedForCareAssignment(
          existing.requestedByUserId,
          existing.studentUserId,
          existing.requiresVerifiedParent,
        ))
      ) {
        await dispatchCareNotification({
          recipientUserId: existing.requestedByUserId,
          type: "CARE_RELATIONSHIP_ENDED",
          titleFr: "Suivi terminé",
          titleAr: "انتهاء مسار المتابعة",
          bodyFr: "Le suivi avec votre spécialiste a pris fin sur ANEI.",
          bodyAr: "انتهت فترة المتابعة والتأهيل مع المختص على منصة ANEI.",
          href: "/parent/specialistes",
        });
      }
    } else if (callerRole === "PARENT") {
      await dispatchCareNotification({
        recipientUserId: existing.specialistUserId,
        type: "CARE_RELATIONSHIP_ENDED",
        titleFr: "Suivi terminé",
        titleAr: "انتهاء مسار المتابعة",
        bodyFr: "Un parent a mis fin à une relation de suivi.",
        bodyAr: "قام الولي بإنهاء مسار المتابعة الحالي.",
        href: "/specialist/patients",
      });
    } else {
      await dispatchCareNotification({
        recipientUserId: existing.specialistUserId,
        type: "CARE_RELATIONSHIP_ENDED",
        titleFr: "Suivi terminé par l'administration",
        titleAr: "إغلاق المتابعة من الإدارة",
        bodyFr: "Une relation de suivi a été clôturée par l'administration.",
        bodyAr: "تم إنهاء مسار المتابعة من قِبل إدارة الأكاديمية.",
        href: "/specialist/patients",
      });
      if (
        existing.requestedByUserId &&
        (await isParentAuthorizedForCareAssignment(
          existing.requestedByUserId,
          existing.studentUserId,
          existing.requiresVerifiedParent,
        ))
      ) {
        await dispatchCareNotification({
          recipientUserId: existing.requestedByUserId,
          type: "CARE_RELATIONSHIP_ENDED",
          titleFr: "Suivi terminé par l'administration",
          titleAr: "إغلاق المتابعة من الإدارة",
          bodyFr: "Une relation de suivi a été clôturée par l'administration.",
          bodyAr: "تم إنهاء مسار المتابعة من قِبل إدارة الأكاديمية.",
          href: "/parent/specialistes",
        });
      }
    }

    return { kind: "ok", id: relationshipId };
  });
}
