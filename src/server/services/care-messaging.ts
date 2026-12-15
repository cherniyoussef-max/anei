import { and, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/server/db";
import {
  auditLogs,
  careConversation,
  careConversationParticipant,
  careMessage,
  parentStudentLink,
  personaMembership,
  specialistStudentAssignment,
} from "@/server/db/schema";
import {
  accessibleParentLinkVerificationStatuses,
  verifiedParentLinkVerificationStatuses,
} from "@/modules/relationships/domain/permissions";
import { dispatchCareNotification } from "@/server/services/care-notifications";
import { acquireFamilyPairLock } from "@/server/services/relationships";
import { sanitizePlainText as sanitizePlainTextCore } from "@/lib/security/plain-text";

export type SendCareMessageInput = {
  callerUserId: string;
  conversationId: string;
  content: string;
  metadata?: Record<string, unknown>;
};

export type SendCareMessageResult =
  | { kind: "ok"; messageId: string }
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "conversation_read_only" }
  | { kind: "invalid_content" };

/**
 * Strips HTML markup and control characters to ensure safe plain text.
 */
export function sanitizePlainText(input: string): string {
  return sanitizePlainTextCore(input);
}

/**
 * Sends a secure plain text message within an active care conversation.
 * Enforces caller membership, active persona, and active parent link INSIDE
 * the write transaction (serialized with concurrent parent-link revocation via
 * pg_advisory_xact_lock) so no message can ever persist after revocation commits,
 * and enforces verified family links on new care relationships.
 */
export async function sendCareMessage(
  input: SendCareMessageInput,
): Promise<SendCareMessageResult> {
  const sanitized = sanitizePlainText(input.content);
  if (!sanitized || sanitized.length === 0 || sanitized.length > 4000) {
    return { kind: "invalid_content" };
  }

  let notifyQueue: Array<{ recipientUserId: string; href: string }> = [];

  const txResult = await db.transaction(async (tx): Promise<SendCareMessageResult> => {
    const [conversation] = await tx
      .select({
        id: careConversation.id,
        status: careConversation.status,
        studentUserId: careConversation.studentUserId,
        specialistUserId: careConversation.specialistUserId,
        requiresVerifiedParent: specialistStudentAssignment.requiresVerifiedParent,
      })
      .from(careConversation)
      .innerJoin(
        specialistStudentAssignment,
        eq(specialistStudentAssignment.id, careConversation.careRelationshipId),
      )
      .where(eq(careConversation.id, input.conversationId))
      .limit(1);

    if (!conversation) {
      return { kind: "not_found" };
    }

    const allowedVerificationStatuses = conversation.requiresVerifiedParent
      ? [...verifiedParentLinkVerificationStatuses]
      : [...accessibleParentLinkVerificationStatuses];

    const [participant] = await tx
      .select({
        role: careConversationParticipant.role,
      })
      .from(careConversationParticipant)
      .where(
        and(
          eq(careConversationParticipant.conversationId, input.conversationId),
          eq(careConversationParticipant.userId, input.callerUserId),
        ),
      )
      .limit(1);

    if (!participant) {
      return { kind: "forbidden" };
    }

    if (participant.role === "PARENT") {
      // Serialize with concurrent revokeParentStudentLink / respondToParentLinkInvitation
      await acquireFamilyPairLock(tx, input.callerUserId, conversation.studentUserId);

      const [parentPersona] = await tx
        .select({ id: personaMembership.id })
        .from(personaMembership)
        .where(
          and(
            eq(personaMembership.userId, input.callerUserId),
            eq(personaMembership.persona, "PARENT"),
            eq(personaMembership.status, "ACTIVE"),
          ),
        )
        .limit(1);

      const [activeLink] = await tx
        .select({ id: parentStudentLink.id })
        .from(parentStudentLink)
        .where(
          and(
            eq(parentStudentLink.parentUserId, input.callerUserId),
            eq(parentStudentLink.studentUserId, conversation.studentUserId),
            eq(parentStudentLink.status, "ACTIVE"),
            inArray(parentStudentLink.verificationStatus, allowedVerificationStatuses),
          ),
        )
        .limit(1);

      if (!parentPersona || !activeLink) {
        return { kind: "forbidden" };
      }
    } else if (participant.role === "SPECIALIST") {
      const [specPersona] = await tx
        .select({ id: personaMembership.id })
        .from(personaMembership)
        .where(
          and(
            eq(personaMembership.userId, input.callerUserId),
            eq(personaMembership.persona, "SPECIALIST"),
            eq(personaMembership.status, "ACTIVE"),
          ),
        )
        .limit(1);

      if (!specPersona || conversation.specialistUserId !== input.callerUserId) {
        return { kind: "forbidden" };
      }
    } else {
      return { kind: "forbidden" };
    }

    // Re-read conversation status cleanly inside tx before writing
    const [freshConv] = await tx
      .select({ status: careConversation.status, studentUserId: careConversation.studentUserId })
      .from(careConversation)
      .where(eq(careConversation.id, input.conversationId))
      .limit(1);

    if (!freshConv) {
      return { kind: "not_found" };
    }
    if (freshConv.status === "READ_ONLY") {
      return { kind: "conversation_read_only" };
    }

    const now = new Date();
    const [created] = await tx
      .insert(careMessage)
      .values({
        conversationId: input.conversationId,
        senderUserId: input.callerUserId,
        content: sanitized,
        status: "SENT",
        metadata: input.metadata ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await tx
      .update(careConversation)
      .set({
        lastMessageAt: now,
        updatedAt: now,
      })
      .where(eq(careConversation.id, input.conversationId));

    await tx
      .update(careConversationParticipant)
      .set({ lastReadAt: now })
      .where(
        and(
          eq(careConversationParticipant.conversationId, input.conversationId),
          eq(careConversationParticipant.userId, input.callerUserId),
        ),
      );

    // Filter eligible notification recipients inside the same transaction
    const otherParticipants = await tx
      .select({
        userId: careConversationParticipant.userId,
        role: careConversationParticipant.role,
        mutedAt: careConversationParticipant.mutedAt,
      })
      .from(careConversationParticipant)
      .where(
        and(
          eq(careConversationParticipant.conversationId, input.conversationId),
          ne(careConversationParticipant.userId, input.callerUserId),
        ),
      );

    const stagedNotifications: Array<{ recipientUserId: string; href: string }> = [];
    for (const recipient of otherParticipants) {
      if (recipient.mutedAt) continue;
      if (recipient.role === "PARENT") {
        const [activeParentPersona] = await tx
          .select({ id: personaMembership.id })
          .from(personaMembership)
          .where(
            and(
              eq(personaMembership.userId, recipient.userId),
              eq(personaMembership.persona, "PARENT"),
              eq(personaMembership.status, "ACTIVE"),
            ),
          )
          .limit(1);
        const [activeRecipientLink] = await tx
          .select({ id: parentStudentLink.id })
          .from(parentStudentLink)
          .where(
            and(
              eq(parentStudentLink.parentUserId, recipient.userId),
              eq(parentStudentLink.studentUserId, freshConv.studentUserId),
              eq(parentStudentLink.status, "ACTIVE"),
              inArray(parentStudentLink.verificationStatus, allowedVerificationStatuses),
            ),
          )
          .limit(1);
        if (!activeParentPersona || !activeRecipientLink) {
          continue;
        }
      }

      stagedNotifications.push({
        recipientUserId: recipient.userId,
        href:
          recipient.role === "SPECIALIST"
            ? `/specialist/messages/${input.conversationId}`
            : `/parent/messages/${input.conversationId}`,
      });
    }
    notifyQueue = stagedNotifications;

    await tx.insert(auditLogs).values({
      actorUserId: input.callerUserId,
      action: "care.message.send",
      entityType: "care_message",
      entityId: created.id,
      metadata: {
        conversationId: input.conversationId,
      },
    });

    return { kind: "ok", messageId: created.id };
  });

  if (txResult.kind === "ok" && notifyQueue.length > 0) {
    for (const item of notifyQueue) {
      try {
        await dispatchCareNotification({
          recipientUserId: item.recipientUserId,
          type: "CARE_MESSAGE_RECEIVED",
          titleFr: "Nouveau message de suivi",
          titleAr: "رسالة متابعة جديدة",
          bodyFr: "Vous avez reçu un nouveau message dans votre espace de suivi.",
          bodyAr: "لقد تلقيتم رسالة جديدة في مساحة المتابعة والرعاية.",
          href: item.href,
        });
      } catch {
        // Non-blocking notification failure never breaks persisted message
      }
    }
  }

  return txResult;
}

/**
 * Marks all incoming messages in a conversation as read by the caller.
 */
export async function markCareConversationRead(
  callerUserId: string,
  conversationId: string,
): Promise<{ ok: boolean }> {
  const [participant] = await db
    .select({ id: careConversationParticipant.id })
    .from(careConversationParticipant)
    .where(
      and(
        eq(careConversationParticipant.conversationId, conversationId),
        eq(careConversationParticipant.userId, callerUserId),
      ),
    )
    .limit(1);

  if (!participant) return { ok: false };

  const now = new Date();

  await db.transaction(async (tx) => {
    await tx
      .update(careConversationParticipant)
      .set({ lastReadAt: now })
      .where(
        and(
          eq(careConversationParticipant.conversationId, conversationId),
          eq(careConversationParticipant.userId, callerUserId),
        ),
      );

    await tx
      .update(careMessage)
      .set({ status: "READ", updatedAt: now })
      .where(
        and(
          eq(careMessage.conversationId, conversationId),
          ne(careMessage.senderUserId, callerUserId),
          ne(careMessage.status, "READ"),
        ),
      );
  });

  return { ok: true };
}
