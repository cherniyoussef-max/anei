import crypto from "node:crypto";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/server/db";
import {
  auditLogs,
  avsStudentAssignment,
  parentLinkInvitation,
  parentStudentLink,
  personaMembership,
  specialistStudentAssignment,
  user,
  userProfile,
} from "@/server/db/schema";
import { hasActivePersona } from "@/server/queries/personas";
import { ensureStudentPersonaMembership } from "@/server/services/personas";
import { dispatchCareNotification } from "@/server/services/care-notifications";
import {
  digestsEqual,
  generateInvitationToken,
  hashParentLinkTargetEmail,
  hashParentLinkToken,
} from "@/server/security/invitation-crypto";
import type { ParentLinkStatus, ParentRelationshipType } from "@/modules/relationships/domain/permissions";
import type { Locale } from "@/types";

export const PARENT_LINK_INVITATION_TTL_HOURS = 72;

type DbExecutor = Pick<typeof db, "execute">;

/** Serializes request creation/cancellation on a (parent, normalizedTargetEmailHash) key. */
export async function acquireFamilyRequestLock(
  executor: DbExecutor,
  parentUserId: string,
  targetEmailHash: string,
) {
  const lockKey = `${parentUserId}:${targetEmailHash}`;
  await executor.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('family-req'), hashtext(${lockKey}))`,
  );
}

/**
 * Serializes approval, cancellation, revocation, and parent care message writes
 * on a specific (parentUserId, studentUserId) pair inside the owning transaction.
 */
export async function acquireFamilyPairLock(
  executor: DbExecutor,
  parentUserId: string,
  studentUserId: string,
) {
  const lockKey = `${parentUserId}:${studentUserId}`;
  await executor.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('family-pair'), hashtext(${lockKey}))`,
  );
}

type MutationResult =
  | { kind: "ok"; id: string }
  | { kind: "not_found" }
  | { kind: "invalid_persona" }
  | { kind: "revoked" };

export function maskEmailTarget(email: string): string {
  const [local, domain] = email.trim().toLowerCase().split("@");
  if (!local || !domain) return "***";
  const visible = local.length <= 2 ? local[0] ?? "*" : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

export type NewChildProfileInput = {
  firstName: string;
  lastName: string;
  relationshipType: ParentRelationshipType;
  birthDate?: string;
  schoolName?: string;
  educationLevel?: string;
  specialNeeds?: string;
  notes?: string;
};

export async function createNewChildProfileLink(
  actorUserId: string,
  actorLocale: string | undefined,
  input: NewChildProfileInput,
): Promise<{ kind: "ok"; linkId: string; studentId: string; name: string }> {
  const cleanFirst = input.firstName.trim();
  const cleanLast = input.lastName.trim();
  const fullName = `${cleanFirst} ${cleanLast}`;
  const randomHex = crypto.randomBytes(4).toString("hex");
  const slugPart = cleanFirst.toLowerCase().replace(/[^a-z0-9]/g, "") || "eleve";
  const syntheticEmail = `enfant.${slugPart}.${randomHex}@famille.anei.local`;
  const now = new Date();

  let parsedDate: Date | null = null;
  let birthYear: number | null = null;
  if (input.birthDate) {
    const d = new Date(input.birthDate);
    if (!isNaN(d.getTime())) {
      parsedDate = d;
      birthYear = d.getFullYear();
    }
  }

  return db.transaction(async (tx) => {
    const [createdChild] = await tx
      .insert(user)
      .values({
        name: fullName,
        email: syntheticEmail,
        emailVerified: true,
        role: "USER",
        profileType: "learner",
        locale: actorLocale ?? "fr",
      })
      .returning();

    await tx.insert(userProfile).values({
      userId: createdChild.id,
      firstName: cleanFirst,
      lastName: cleanLast,
      birthDate: parsedDate,
      birthYear,
      institutionName: input.schoolName || null,
      educationLevel: input.educationLevel || null,
      preferredLocale: actorLocale ?? "fr",
      requestedPersona: "STUDENT",
    });

    await tx.insert(personaMembership).values({
      userId: createdChild.id,
      persona: "STUDENT",
      status: "ACTIVE",
      isPrimary: true,
    });

    const [link] = await tx
      .insert(parentStudentLink)
      .values({
        parentUserId: actorUserId,
        studentUserId: createdChild.id,
        relationshipType: input.relationshipType,
        status: "ACTIVE",
        linkOrigin: "NEW_CHILD",
        verificationStatus: "VERIFIED_NEW_CHILD",
        verifiedAt: now,
        verifiedByUserId: actorUserId,
        createdBy: actorUserId,
      })
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "parent.child.link_created",
      entityType: "parent_student_link",
      entityId: link.id,
      metadata: {
        parentUserId: actorUserId,
        studentUserId: createdChild.id,
        relationshipType: input.relationshipType,
        mode: "new",
        previousStatus: null,
        newStatus: "ACTIVE",
        specialNeeds: input.specialNeeds,
        notes: input.notes,
      },
    });

    return {
      kind: "ok",
      linkId: link.id,
      studentId: createdChild.id,
      name: createdChild.name,
    };
  });
}

export type RequestExistingStudentLinkResult =
  | { kind: "accepted_opaque"; dispatched: boolean; replayed?: boolean }
  | { kind: "self_link" }
  | { kind: "already_active" }
  | { kind: "revoked" };

/**
 * Initiates a verified approval invitation to link an existing learner account
 * to the caller's PARENT profile.
 * - Rejects self-links.
 * - Never activates immediately, never mutates the target user's personas
 *   prior to approval, and never exposes whether an unknown email exists.
 * - Blocks retrying a REVOKED link (cannot silently restore withdrawn access).
 * - Deduplicates active PENDING invitations (replays do not create duplicates).
 */
export async function requestExistingStudentLink(input: {
  parentUserId: string;
  parentEmail: string;
  existingStudentEmail: string;
  relationshipType: ParentRelationshipType;
}): Promise<RequestExistingStudentLinkResult> {
  const normalizedTarget = input.existingStudentEmail.trim().toLowerCase();
  const normalizedCaller = input.parentEmail.trim().toLowerCase();

  if (!normalizedTarget || normalizedTarget === normalizedCaller) {
    return { kind: "self_link" };
  }

  const targetEmailHash = hashParentLinkTargetEmail(normalizedTarget);
  const maskedTarget = maskEmailTarget(normalizedTarget);

  let notifyPayload:
    | {
        recipientUserId: string;
        locale: Locale;
      }
    | undefined;

  const outcome = await db.transaction(async (tx): Promise<RequestExistingStudentLinkResult> => {
    await acquireFamilyRequestLock(tx, input.parentUserId, targetEmailHash);
    const now = new Date();
    let insertTime = now;

    const [target] = await tx
      .select({
        id: user.id,
        email: user.email,
        role: user.role,
        locale: user.locale,
      })
      .from(user)
      .where(eq(user.email, normalizedTarget))
      .limit(1);

    const readTargetPending = async () => {
      const [row] = await tx
        .select()
        .from(parentLinkInvitation)
        .where(
          and(
            eq(parentLinkInvitation.parentUserId, input.parentUserId),
            eq(parentLinkInvitation.targetEmailHash, targetEmailHash),
            eq(parentLinkInvitation.status, "PENDING"),
          ),
        )
        .orderBy(desc(parentLinkInvitation.createdAt))
        .limit(1);
      return row;
    };

    if (!target || ["ADMIN", "SUPER_ADMIN"].includes(String(target.role))) {
      const currentTargetPending = await readTargetPending();
      if (currentTargetPending) {
        if (currentTargetPending.expiresAt > now) {
          if (currentTargetPending.relationshipType === input.relationshipType) {
            return { kind: "accepted_opaque", dispatched: false, replayed: true };
          }
          await tx
            .update(parentLinkInvitation)
            .set({
              status: "CANCELLED",
              respondedAt: now,
              respondedByUserId: input.parentUserId,
              updatedAt: now,
            })
            .where(
              and(
                eq(parentLinkInvitation.id, currentTargetPending.id),
                eq(parentLinkInvitation.status, "PENDING"),
              ),
            );
          if (currentTargetPending.parentStudentLinkId) {
            await tx
              .update(parentStudentLink)
              .set({ verificationStatus: "CANCELLED", updatedAt: now })
              .where(
                and(
                  eq(parentStudentLink.id, currentTargetPending.parentStudentLinkId),
                  eq(parentStudentLink.status, "PENDING"),
                ),
              );
          }
          insertTime = new Date(now.getTime() + 1);
        } else {
          await tx
            .update(parentLinkInvitation)
            .set({ status: "EXPIRED", updatedAt: now })
            .where(
              and(
                eq(parentLinkInvitation.id, currentTargetPending.id),
                eq(parentLinkInvitation.status, "PENDING"),
              ),
            );
          insertTime = new Date(now.getTime() + 1);
        }
      }

      const rawToken = generateInvitationToken();
      const tokenHash = hashParentLinkToken(rawToken);
      const expiresAt = new Date(
        insertTime.getTime() + PARENT_LINK_INVITATION_TTL_HOURS * 60 * 60 * 1000,
      );

      await tx.insert(parentLinkInvitation).values({
        parentStudentLinkId: null,
        parentUserId: input.parentUserId,
        studentUserId: null,
        intendedApproverUserId: null,
        targetEmailHash,
        relationshipType: input.relationshipType,
        maskedTarget,
        tokenHash,
        status: "PENDING",
        expiresAt,
        createdAt: insertTime,
        updatedAt: insertTime,
      });

      if (target && ["ADMIN", "SUPER_ADMIN"].includes(String(target.role))) {
        await tx.insert(auditLogs).values({
          actorUserId: input.parentUserId,
          action: "relationship.parentLink.request_ineligible_target",
          entityType: "parent_student_link",
          entityId: target.id,
          metadata: {
            parentUserId: input.parentUserId,
            studentUserId: target.id,
            reason: "privileged_target_excluded",
          },
        });
      }

      return { kind: "accepted_opaque", dispatched: false };
    }

    if (target.id === input.parentUserId) {
      return { kind: "self_link" };
    }

    await acquireFamilyPairLock(tx, input.parentUserId, target.id);

    // Always re-read authoritative link and pending invitation rows AFTER acquiring acquireFamilyPairLock
    // so concurrent learner approval/decline or revocation cannot be overwritten by stale reads.
    const [existingLink] = await tx
      .select()
      .from(parentStudentLink)
      .where(
        and(
          eq(parentStudentLink.parentUserId, input.parentUserId),
          eq(parentStudentLink.studentUserId, target.id),
        ),
      )
      .limit(1);

    const currentTargetPending = await readTargetPending();

    if (existingLink) {
      if (existingLink.status === "ACTIVE") {
        if (currentTargetPending) {
          await tx
            .update(parentLinkInvitation)
            .set({
              status: "CANCELLED",
              respondedAt: now,
              respondedByUserId: input.parentUserId,
              updatedAt: now,
            })
            .where(
              and(
                eq(parentLinkInvitation.id, currentTargetPending.id),
                eq(parentLinkInvitation.status, "PENDING"),
              ),
            );
        }
        return { kind: "already_active" };
      }

      if (existingLink.status === "REVOKED") {
        if (currentTargetPending) {
          await tx
            .update(parentLinkInvitation)
            .set({
              status: "CANCELLED",
              respondedAt: now,
              respondedByUserId: input.parentUserId,
              updatedAt: now,
            })
            .where(
              and(
                eq(parentLinkInvitation.id, currentTargetPending.id),
                eq(parentLinkInvitation.status, "PENDING"),
              ),
            );
        }
        await tx.insert(auditLogs).values({
          actorUserId: input.parentUserId,
          action: "relationship.parentLink.retry_blocked",
          entityType: "parent_student_link",
          entityId: existingLink.id,
          metadata: {
            parentUserId: input.parentUserId,
            studentUserId: target.id,
            previousStatus: "REVOKED",
            newStatus: "REVOKED",
          },
        });
        return { kind: "revoked" };
      }
    }

    let linkId = existingLink?.id;
    if (!linkId) {
      const [created] = await tx
        .insert(parentStudentLink)
        .values({
          parentUserId: input.parentUserId,
          studentUserId: target.id,
          relationshipType: input.relationshipType,
          status: "PENDING",
          linkOrigin: "EXISTING_ACCOUNT",
          verificationStatus: "PENDING_APPROVAL",
          createdBy: input.parentUserId,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: parentStudentLink.id });
      linkId = created!.id;
    }

    // Bind any historical non-pending opaque attempts for this parent/email to the newly created/matched link
    // so history remains anchored per target and hides uniformly once the link is approved or revoked.
    await tx
      .update(parentLinkInvitation)
      .set({
        parentStudentLinkId: linkId,
        studentUserId: target.id,
        intendedApproverUserId: target.id,
      })
      .where(
        and(
          eq(parentLinkInvitation.parentUserId, input.parentUserId),
          eq(parentLinkInvitation.targetEmailHash, targetEmailHash),
          isNull(parentLinkInvitation.parentStudentLinkId),
          ne(parentLinkInvitation.status, "PENDING"),
        ),
      );

    const [currentLinkPending] = await tx
      .select()
      .from(parentLinkInvitation)
      .where(
        and(
          eq(parentLinkInvitation.parentStudentLinkId, linkId),
          eq(parentLinkInvitation.status, "PENDING"),
        ),
      )
      .orderBy(desc(parentLinkInvitation.createdAt))
      .limit(1);

    const activePending = currentTargetPending ?? currentLinkPending;
    if (currentLinkPending && currentTargetPending && currentLinkPending.id !== currentTargetPending.id) {
      await tx
        .update(parentLinkInvitation)
        .set({
          status: currentLinkPending.expiresAt <= now ? "EXPIRED" : "CANCELLED",
          respondedAt: currentLinkPending.expiresAt <= now ? null : now,
          respondedByUserId: currentLinkPending.expiresAt <= now ? null : input.parentUserId,
          updatedAt: now,
        })
        .where(
          and(
            eq(parentLinkInvitation.id, currentLinkPending.id),
            eq(parentLinkInvitation.status, "PENDING"),
          ),
        );
    }

    if (activePending && activePending.expiresAt > now) {
      const alreadyBoundToTarget =
        activePending.parentStudentLinkId === linkId &&
        activePending.intendedApproverUserId === target.id;

      if (alreadyBoundToTarget) {
        if (activePending.relationshipType === input.relationshipType) {
          return { kind: "accepted_opaque", dispatched: false, replayed: true };
        }
        await tx
          .update(parentLinkInvitation)
          .set({
            status: "CANCELLED",
            respondedAt: now,
            respondedByUserId: input.parentUserId,
            updatedAt: now,
          })
          .where(
            and(
              eq(parentLinkInvitation.id, activePending.id),
              eq(parentLinkInvitation.status, "PENDING"),
            ),
          );
        insertTime = new Date(now.getTime() + 1);
      } else if (activePending.relationshipType === input.relationshipType) {
        // An unmatched opaque pending request now has an eligible registered recipient.
        // Reconcile the recipient internally onto the single pending row WITHOUT changing
        // the public requestId, expiry, timestamps, or HTTP retry response.
        const freshRawToken = generateInvitationToken();
        const freshTokenHash = hashParentLinkToken(freshRawToken);

        await tx
          .update(parentLinkInvitation)
          .set({
            parentStudentLinkId: linkId,
            studentUserId: target.id,
            intendedApproverUserId: target.id,
            tokenHash: freshTokenHash,
          })
          .where(
            and(
              eq(parentLinkInvitation.id, activePending.id),
              eq(parentLinkInvitation.status, "PENDING"),
            ),
          );

        await tx
          .update(parentStudentLink)
          .set({
            relationshipType: input.relationshipType,
            verificationStatus: "PENDING_APPROVAL",
            updatedAt: now,
          })
          .where(
            and(
              eq(parentStudentLink.id, linkId),
              eq(parentStudentLink.status, "PENDING"),
            ),
          );

        await tx.insert(auditLogs).values({
          actorUserId: input.parentUserId,
          action: "relationship.parentLink.invitation_created",
          entityType: "parent_student_link",
          entityId: linkId,
          metadata: {
            parentUserId: input.parentUserId,
            studentUserId: target.id,
            invitationId: activePending.id,
            relationshipType: input.relationshipType,
            previousStatus: existingLink?.status ?? null,
            newStatus: "PENDING",
            reconciledFromOpaque: true,
            expiresAt: activePending.expiresAt.toISOString(),
          },
        });

        notifyPayload = {
          recipientUserId: target.id,
          locale: target.locale === "ar" ? "ar" : "fr",
        };

        return { kind: "accepted_opaque", dispatched: true, replayed: true };
      } else {
        await tx
          .update(parentLinkInvitation)
          .set({
            parentStudentLinkId: linkId,
            studentUserId: target.id,
            intendedApproverUserId: target.id,
            status: "CANCELLED",
            respondedAt: now,
            respondedByUserId: input.parentUserId,
            updatedAt: now,
          })
          .where(
            and(
              eq(parentLinkInvitation.id, activePending.id),
              eq(parentLinkInvitation.status, "PENDING"),
            ),
          );
        insertTime = new Date(now.getTime() + 1);
      }
    } else if (activePending && activePending.expiresAt <= now) {
      await tx
        .update(parentLinkInvitation)
        .set({
          parentStudentLinkId: linkId,
          studentUserId: target.id,
          intendedApproverUserId: target.id,
          status: "EXPIRED",
          updatedAt: now,
        })
        .where(
          and(
            eq(parentLinkInvitation.id, activePending.id),
            eq(parentLinkInvitation.status, "PENDING"),
          ),
        );
      insertTime = new Date(now.getTime() + 1);
    }

    if (existingLink) {
      await tx
        .update(parentStudentLink)
        .set({
          relationshipType: input.relationshipType,
          verificationStatus: "PENDING_APPROVAL",
          updatedAt: insertTime,
        })
        .where(
          and(
            eq(parentStudentLink.id, linkId),
            eq(parentStudentLink.status, "PENDING"),
          ),
        );
    }

    const rawToken = generateInvitationToken();
    const tokenHash = hashParentLinkToken(rawToken);
    const expiresAt = new Date(
      insertTime.getTime() + PARENT_LINK_INVITATION_TTL_HOURS * 60 * 60 * 1000,
    );

    const [invitation] = await tx
      .insert(parentLinkInvitation)
      .values({
        parentStudentLinkId: linkId,
        parentUserId: input.parentUserId,
        studentUserId: target.id,
        intendedApproverUserId: target.id,
        targetEmailHash,
        relationshipType: input.relationshipType,
        maskedTarget: maskEmailTarget(target.email),
        tokenHash,
        status: "PENDING",
        expiresAt,
        createdAt: insertTime,
        updatedAt: insertTime,
      })
      .returning({ id: parentLinkInvitation.id });

    await tx.insert(auditLogs).values({
      actorUserId: input.parentUserId,
      action: "relationship.parentLink.invitation_created",
      entityType: "parent_student_link",
      entityId: linkId,
      metadata: {
        parentUserId: input.parentUserId,
        studentUserId: target.id,
        invitationId: invitation!.id,
        relationshipType: input.relationshipType,
        previousStatus: existingLink?.status ?? null,
        newStatus: "PENDING",
        expiresAt: expiresAt.toISOString(),
      },
    });

    notifyPayload = {
      recipientUserId: target.id,
      locale: target.locale === "ar" ? "ar" : "fr",
    };

    return { kind: "accepted_opaque", dispatched: true };
  });

  if (notifyPayload) {
    try {
      await dispatchCareNotification({
        recipientUserId: notifyPayload.recipientUserId,
        type: "CARE_REQUEST_RECEIVED",
        titleFr: "Demande d’accès familial à valider",
        titleAr: "طلب ربط عائلي بانتظار موافقتك",
        bodyFr: "Un compte parent souhaite être associé à votre espace ANEI. Ouvrez votre profil pour vérifier et approuver ou refuser cette demande.",
        bodyAr: "يرغب حساب ولي في الارتباط بحسابك على ANEI. افتح ملفك الشخصي لمراجعة الطلب والموافقة عليه أو رفضه.",
        ctaTextFr: "Examiner la demande",
        ctaTextAr: "مراجعة الطلب",
        href: "/dashboard/profil#family-access",
      });
    } catch {
      // Non-blocking notification failure never breaks pending DB persistence
    }
  }

  return outcome;
}

export type RespondParentLinkInvitationResult =
  | { kind: "ok"; decision: "APPROVE" | "DECLINE"; linkId: string }
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "invalid_token" }
  | { kind: "expired" }
  | { kind: "revoked" }
  | { kind: "invalid_persona" }
  | { kind: "already_resolved"; status: string };

/**
 * Completes or declines a pending parent-link invitation.
 * Serializes with concurrent revocation/cancellation on (parentUserId, studentUserId)
 * and re-reads state inside the lock so a REVOKED link can never be re-activated.
 */
export async function respondToParentLinkInvitation(input: {
  actorUserId: string;
  invitationId: string;
  decision: "APPROVE" | "DECLINE";
  rawToken?: string;
}): Promise<RespondParentLinkInvitationResult> {
  let notifyParentId: string | null = null;
  let notifyDecision: "APPROVE" | "DECLINE" | null = null;

  const result = await db.transaction(async (tx): Promise<RespondParentLinkInvitationResult> => {
    const [initialInv] = await tx
      .select()
      .from(parentLinkInvitation)
      .where(eq(parentLinkInvitation.id, input.invitationId))
      .limit(1);

    if (!initialInv) return { kind: "not_found" };

    if (
      !initialInv.parentStudentLinkId ||
      !initialInv.studentUserId ||
      initialInv.intendedApproverUserId !== input.actorUserId ||
      initialInv.studentUserId !== input.actorUserId
    ) {
      return { kind: "forbidden" };
    }

    await acquireFamilyPairLock(tx, initialInv.parentUserId, initialInv.studentUserId);

    // Re-read authoritative state under the pair lock
    const [inv] = await tx
      .select()
      .from(parentLinkInvitation)
      .where(eq(parentLinkInvitation.id, input.invitationId))
      .limit(1);

    if (!inv || !inv.parentStudentLinkId || !inv.studentUserId || !inv.intendedApproverUserId) {
      return { kind: "not_found" };
    }

    if (inv.intendedApproverUserId !== input.actorUserId || inv.studentUserId !== input.actorUserId) {
      return { kind: "forbidden" };
    }

    if (input.rawToken !== undefined) {
      const providedHash = hashParentLinkToken(input.rawToken);
      if (!digestsEqual(providedHash, inv.tokenHash)) {
        return { kind: "invalid_token" };
      }
    }

    const [link] = await tx
      .select()
      .from(parentStudentLink)
      .where(eq(parentStudentLink.id, inv.parentStudentLinkId))
      .limit(1);

    const now = new Date();
    if (!link || link.status === "REVOKED") {
      if (inv.status === "PENDING") {
        await tx
          .update(parentLinkInvitation)
          .set({ status: "CANCELLED", respondedAt: now, respondedByUserId: input.actorUserId, updatedAt: now })
          .where(
            and(
              eq(parentLinkInvitation.id, inv.id),
              eq(parentLinkInvitation.status, "PENDING"),
            ),
          );
      }
      if (inv.status === "ACCEPTED" || inv.status === "DECLINED") {
        return { kind: "already_resolved", status: inv.status };
      }
      return { kind: "revoked" };
    }

    if (inv.status !== "PENDING") {
      return { kind: "already_resolved", status: inv.status };
    }

    if (inv.expiresAt <= now) {
      await tx
        .update(parentLinkInvitation)
        .set({ status: "EXPIRED", updatedAt: now })
        .where(and(eq(parentLinkInvitation.id, inv.id), eq(parentLinkInvitation.status, "PENDING")));
      await tx
        .update(parentStudentLink)
        .set({ verificationStatus: "EXPIRED", updatedAt: now })
        .where(and(eq(parentStudentLink.id, inv.parentStudentLinkId), eq(parentStudentLink.status, "PENDING")));
      await tx.insert(auditLogs).values({
        actorUserId: input.actorUserId,
        action: "relationship.parentLink.invitation_expired",
        entityType: "parent_student_link",
        entityId: inv.parentStudentLinkId,
        metadata: {
          parentUserId: inv.parentUserId,
          studentUserId: inv.studentUserId,
          invitationId: inv.id,
          previousStatus: "PENDING",
          newStatus: "EXPIRED",
        },
      });
      return { kind: "expired" };
    }

    if (input.decision === "APPROVE") {
      const [parentPersona] = await tx
        .select({ id: personaMembership.id })
        .from(personaMembership)
        .where(
          and(
            eq(personaMembership.userId, inv.parentUserId),
            eq(personaMembership.persona, "PARENT"),
            eq(personaMembership.status, "ACTIVE"),
          ),
        )
        .limit(1);
      if (!parentPersona) {
        return { kind: "invalid_persona" };
      }
    }

    const targetStatus = input.decision === "APPROVE" ? "ACCEPTED" : "DECLINED";
    const [claimed] = await tx
      .update(parentLinkInvitation)
      .set({
        status: targetStatus,
        respondedAt: now,
        respondedByUserId: input.actorUserId,
        updatedAt: now,
      })
      .where(
        and(
          eq(parentLinkInvitation.id, inv.id),
          eq(parentLinkInvitation.status, "PENDING"),
          eq(parentLinkInvitation.intendedApproverUserId, input.actorUserId),
        ),
      )
      .returning();

    if (!claimed) {
      return { kind: "already_resolved", status: "CONCURRENT" };
    }

    if (input.decision === "APPROVE") {
      const [activated] = await tx
        .update(parentStudentLink)
        .set({
          status: "ACTIVE",
          verificationStatus: "VERIFIED_BY_STUDENT",
          verifiedAt: now,
          verifiedByUserId: input.actorUserId,
          updatedAt: now,
        })
        .where(
          and(
            eq(parentStudentLink.id, inv.parentStudentLinkId),
            eq(parentStudentLink.status, "PENDING"),
          ),
        )
        .returning({ id: parentStudentLink.id });

      if (!activated) {
        return { kind: "revoked" };
      }

      await ensureStudentPersonaMembership(tx, inv.studentUserId);

      await tx.insert(auditLogs).values({
        actorUserId: input.actorUserId,
        action: "relationship.parentLink.approved",
        entityType: "parent_student_link",
        entityId: inv.parentStudentLinkId,
        metadata: {
          parentUserId: inv.parentUserId,
          studentUserId: inv.studentUserId,
          invitationId: inv.id,
          previousStatus: link.status,
          newStatus: "ACTIVE",
        },
      });
    } else {
      await tx
        .update(parentStudentLink)
        .set({
          verificationStatus: "DECLINED",
          updatedAt: now,
        })
        .where(and(eq(parentStudentLink.id, inv.parentStudentLinkId), eq(parentStudentLink.status, "PENDING")));

      await tx.insert(auditLogs).values({
        actorUserId: input.actorUserId,
        action: "relationship.parentLink.declined",
        entityType: "parent_student_link",
        entityId: inv.parentStudentLinkId,
        metadata: {
          parentUserId: inv.parentUserId,
          studentUserId: inv.studentUserId,
          invitationId: inv.id,
          previousStatus: link.status,
          newStatus: "DECLINED",
        },
      });
    }

    notifyParentId = inv.parentUserId;
    notifyDecision = input.decision;
    return { kind: "ok", decision: input.decision, linkId: inv.parentStudentLinkId };
  });

  if (result.kind === "ok" && notifyParentId && notifyDecision) {
    try {
      await dispatchCareNotification({
        recipientUserId: notifyParentId,
        type: notifyDecision === "APPROVE" ? "CARE_REQUEST_ACCEPTED" : "CARE_REQUEST_DECLINED",
        titleFr: notifyDecision === "APPROVE" ? "Lien familial approuvé" : "Demande de lien familial refusée",
        titleAr: notifyDecision === "APPROVE" ? "تمت الموافقة على الربط العائلي" : "تم رفض طلب الربط العائلي",
        bodyFr:
          notifyDecision === "APPROVE"
            ? "Une demande d’accès familial a été approuvée dans votre espace parent ANEI."
            : "Une demande de rattachement familial n’a pas été acceptée.",
        bodyAr:
          notifyDecision === "APPROVE"
            ? "تمت الموافقة على طلب الربط العائلي في مساحة الولي الخاصة بك."
            : "لم يتم قبول طلب الربط العائلي.",
        href: "/parent/enfants",
      });
    } catch {
      // Non-blocking
    }
  }

  return result;
}

export type CancelParentLinkInvitationResult =
  | { kind: "ok"; id: string }
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "not_pending"; status: string };

export async function cancelParentLinkInvitation(input: {
  actorUserId: string;
  invitationId: string;
  isAdmin?: boolean;
}): Promise<CancelParentLinkInvitationResult> {
  return db.transaction(async (tx) => {
    const [initialInv] = await tx
      .select()
      .from(parentLinkInvitation)
      .where(eq(parentLinkInvitation.id, input.invitationId))
      .limit(1);

    if (!initialInv) return { kind: "not_found" };

    if (initialInv.targetEmailHash) {
      await acquireFamilyRequestLock(tx, initialInv.parentUserId, initialInv.targetEmailHash);
    }
    if (initialInv.studentUserId) {
      await acquireFamilyPairLock(tx, initialInv.parentUserId, initialInv.studentUserId);
    }

    const [inv] = await tx
      .select()
      .from(parentLinkInvitation)
      .where(eq(parentLinkInvitation.id, input.invitationId))
      .limit(1);

    if (!inv) return { kind: "not_found" };
    if (!input.isAdmin && inv.parentUserId !== input.actorUserId) {
      return { kind: "forbidden" };
    }
    if (inv.status !== "PENDING") {
      return { kind: "not_pending", status: inv.status };
    }

    const now = new Date();
    const [cancelledInv] = await tx
      .update(parentLinkInvitation)
      .set({
        status: "CANCELLED",
        respondedAt: now,
        respondedByUserId: input.actorUserId,
        updatedAt: now,
      })
      .where(
        and(
          eq(parentLinkInvitation.id, inv.id),
          eq(parentLinkInvitation.status, "PENDING"),
        ),
      )
      .returning({ id: parentLinkInvitation.id });

    if (!cancelledInv) {
      return { kind: "not_pending", status: "CONCURRENT" };
    }

    if (inv.parentStudentLinkId) {
      await tx
        .update(parentStudentLink)
        .set({ verificationStatus: "CANCELLED", updatedAt: now })
        .where(and(eq(parentStudentLink.id, inv.parentStudentLinkId), eq(parentStudentLink.status, "PENDING")));
    }

    await tx.insert(auditLogs).values({
      actorUserId: input.actorUserId,
      action: "relationship.parentLink.invitation_cancelled",
      entityType: "parent_student_link",
      entityId: inv.parentStudentLinkId ?? inv.id,
      metadata: {
        parentUserId: inv.parentUserId,
        studentUserId: inv.studentUserId,
        invitationId: inv.id,
        previousStatus: "PENDING",
        newStatus: "CANCELLED",
      },
    });

    return { kind: "ok", id: inv.id };
  });
}

export type RevokeParentStudentLinkResult =
  | { kind: "ok"; id: string; alreadyRevoked: boolean }
  | { kind: "not_found" }
  | { kind: "forbidden" };

/**
 * Revokes a parent-student link cleanly on request from the linked parent,
 * the linked student themself, or an authorized admin. Serializes on
 * (parentUserId, studentUserId) with concurrent approvals and message writes.
 */
export async function revokeParentStudentLink(input: {
  actorUserId: string;
  linkId: string;
  isAdmin?: boolean;
}): Promise<RevokeParentStudentLinkResult> {
  return db.transaction(async (tx) => {
    const [initial] = await tx
      .select()
      .from(parentStudentLink)
      .where(eq(parentStudentLink.id, input.linkId))
      .limit(1);

    if (!initial) return { kind: "not_found" };

    await acquireFamilyPairLock(tx, initial.parentUserId, initial.studentUserId);

    const [existing] = await tx
      .select()
      .from(parentStudentLink)
      .where(eq(parentStudentLink.id, input.linkId))
      .limit(1);

    if (!existing) return { kind: "not_found" };

    const isOwnerParent = existing.parentUserId === input.actorUserId;
    const isLinkedStudent = existing.studentUserId === input.actorUserId;
    if (!input.isAdmin && !isOwnerParent && !isLinkedStudent) {
      return { kind: "forbidden" };
    }

    if (existing.status === "REVOKED") {
      return { kind: "ok", id: input.linkId, alreadyRevoked: true };
    }

    const now = new Date();
    await tx
      .update(parentStudentLink)
      .set({
        status: "REVOKED",
        verificationStatus: "REVOKED",
        revokedAt: now,
        revokedByUserId: input.actorUserId,
        updatedAt: now,
      })
      .where(eq(parentStudentLink.id, input.linkId));

    await tx
      .update(parentLinkInvitation)
      .set({
        status: "CANCELLED",
        respondedAt: now,
        respondedByUserId: input.actorUserId,
        updatedAt: now,
      })
      .where(
        and(
          eq(parentLinkInvitation.parentStudentLinkId, input.linkId),
          eq(parentLinkInvitation.status, "PENDING"),
        ),
      );

    const cancelledCareRequests = await tx
      .update(specialistStudentAssignment)
      .set({
        status: "CANCELLED",
        endDate: now,
        endedByUserId: input.actorUserId,
        endReason: "FAMILY_AUTHORIZATION_REVOKED",
        updatedAt: now,
      })
      .where(
        and(
          eq(specialistStudentAssignment.requestedByUserId, existing.parentUserId),
          eq(specialistStudentAssignment.studentUserId, existing.studentUserId),
          eq(specialistStudentAssignment.status, "PENDING"),
        ),
      )
      .returning({ id: specialistStudentAssignment.id });

    for (const cancelledReq of cancelledCareRequests) {
      await tx.insert(auditLogs).values({
        actorUserId: input.actorUserId,
        action: "care.relationship.cancelled",
        entityType: "specialist_student_assignment",
        entityId: cancelledReq.id,
        metadata: {
          reason: "FAMILY_AUTHORIZATION_REVOKED",
          revokedParentLinkId: input.linkId,
          parentUserId: existing.parentUserId,
          studentUserId: existing.studentUserId,
        },
      });
    }

    await tx.insert(auditLogs).values({
      actorUserId: input.actorUserId,
      action: "relationship.parentLink.revoked",
      entityType: "parent_student_link",
      entityId: input.linkId,
      metadata: {
        parentUserId: existing.parentUserId,
        studentUserId: existing.studentUserId,
        previousStatus: existing.status,
        newStatus: "REVOKED",
      },
    });

    return { kind: "ok", id: input.linkId, alreadyRevoked: false };
  });
}

/**
 * Admin-managed parent link creation: requires both participants to hold ACTIVE
 * personas. Preserves REVOKED links rather than silently reopening them.
 */
export async function createParentStudentLink(
  actorUserId: string,
  parentUserId: string,
  studentUserId: string,
  relationshipType: ParentRelationshipType,
): Promise<MutationResult> {
  const [parentOk, studentOk] = await Promise.all([
    hasActivePersona(parentUserId, "PARENT"),
    hasActivePersona(studentUserId, "STUDENT"),
  ]);
  if (!parentOk || !studentOk) return { kind: "invalid_persona" };

  return db.transaction(async (tx) => {
    await acquireFamilyPairLock(tx, parentUserId, studentUserId);

    const [existing] = await tx
      .select()
      .from(parentStudentLink)
      .where(
        and(
          eq(parentStudentLink.parentUserId, parentUserId),
          eq(parentStudentLink.studentUserId, studentUserId),
        ),
      )
      .limit(1);

    if (existing?.status === "REVOKED") {
      return { kind: "revoked" };
    }

    const [link] = await tx
      .insert(parentStudentLink)
      .values({
        parentUserId,
        studentUserId,
        relationshipType,
        status: "PENDING",
        linkOrigin: "ADMIN",
        verificationStatus: "PENDING_ADMIN_REVIEW",
        createdBy: actorUserId,
      })
      .onConflictDoUpdate({
        target: [parentStudentLink.parentUserId, parentStudentLink.studentUserId],
        set: {
          relationshipType,
          ...(existing?.status !== "ACTIVE"
            ? {
                status: "PENDING",
                verificationStatus: "PENDING_ADMIN_REVIEW",
              }
            : {}),
          updatedAt: new Date(),
        },
      })
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "relationship.parentLink.create",
      entityType: "parent_student_link",
      entityId: link.id,
      metadata: {
        parentUserId,
        studentUserId,
        relationshipType,
        previousStatus: existing?.status ?? null,
        newStatus: link.status,
      },
    });
    return { kind: "ok", id: link.id };
  });
}

export async function setParentStudentLinkStatus(
  actorUserId: string,
  linkId: string,
  status: ParentLinkStatus,
): Promise<MutationResult> {
  return db.transaction(async (tx) => {
    const [initial] = await tx
      .select({
        parentUserId: parentStudentLink.parentUserId,
        studentUserId: parentStudentLink.studentUserId,
      })
      .from(parentStudentLink)
      .where(eq(parentStudentLink.id, linkId))
      .limit(1);
    if (!initial) return { kind: "not_found" };

    await acquireFamilyPairLock(tx, initial.parentUserId, initial.studentUserId);

    const [existing] = await tx
      .select()
      .from(parentStudentLink)
      .where(eq(parentStudentLink.id, linkId))
      .limit(1);
    if (!existing) return { kind: "not_found" };

    if (status === "ACTIVE") {
      const activePersonas = await tx
        .select({ userId: personaMembership.userId, persona: personaMembership.persona })
        .from(personaMembership)
        .where(
          and(
            eq(personaMembership.status, "ACTIVE"),
            inArray(personaMembership.userId, [existing.parentUserId, existing.studentUserId]),
          ),
        );
      const hasParent = activePersonas.some(
        (p) => p.userId === existing.parentUserId && p.persona === "PARENT",
      );
      const hasStudent = activePersonas.some(
        (p) => p.userId === existing.studentUserId && p.persona === "STUDENT",
      );
      if (!hasParent || !hasStudent) {
        return { kind: "invalid_persona" };
      }
    }

    const now = new Date();
    const verificationStatus =
      status === "ACTIVE"
        ? "VERIFIED_BY_ADMIN"
        : status === "REVOKED"
          ? "REVOKED"
          : "PENDING_ADMIN_REVIEW";

    await tx
      .update(parentStudentLink)
      .set({
        status,
        verificationStatus,
        verifiedAt: status === "ACTIVE" ? now : existing.verifiedAt,
        verifiedByUserId: status === "ACTIVE" ? actorUserId : existing.verifiedByUserId,
        revokedAt: status === "REVOKED" ? now : existing.revokedAt,
        revokedByUserId: status === "REVOKED" ? actorUserId : existing.revokedByUserId,
        updatedAt: now,
      })
      .where(eq(parentStudentLink.id, linkId));

    if (status === "REVOKED") {
      await tx
        .update(parentLinkInvitation)
        .set({ status: "CANCELLED", respondedAt: now, respondedByUserId: actorUserId, updatedAt: now })
        .where(
          and(
            eq(parentLinkInvitation.parentStudentLinkId, linkId),
            eq(parentLinkInvitation.status, "PENDING"),
          ),
        );
    }

    if (status !== "ACTIVE") {
      const cancelledCareRequests = await tx
        .update(specialistStudentAssignment)
        .set({
          status: "CANCELLED",
          endDate: now,
          endedByUserId: actorUserId,
          endReason: "FAMILY_AUTHORIZATION_REVOKED",
          updatedAt: now,
        })
        .where(
          and(
            eq(specialistStudentAssignment.requestedByUserId, existing.parentUserId),
            eq(specialistStudentAssignment.studentUserId, existing.studentUserId),
            eq(specialistStudentAssignment.status, "PENDING"),
          ),
        )
        .returning({ id: specialistStudentAssignment.id });

      for (const cancelledReq of cancelledCareRequests) {
        await tx.insert(auditLogs).values({
          actorUserId,
          action: "care.relationship.cancelled",
          entityType: "specialist_student_assignment",
          entityId: cancelledReq.id,
          metadata: {
            reason: "FAMILY_AUTHORIZATION_REVOKED",
            parentLinkId: linkId,
            parentUserId: existing.parentUserId,
            studentUserId: existing.studentUserId,
            newLinkStatus: status,
          },
        });
      }
    }

    await tx.insert(auditLogs).values({
      actorUserId,
      action: `relationship.parentLink.${status.toLowerCase()}`,
      entityType: "parent_student_link",
      entityId: linkId,
      metadata: {
        parentUserId: existing.parentUserId,
        studentUserId: existing.studentUserId,
        previousStatus: existing.status,
        newStatus: status,
      },
    });
    return { kind: "ok", id: linkId };
  });
}

/**
 * Creates (or reactivates) an AVS<->student assignment. Ending a prior ACTIVE
 * assignment is a separate call — history is never overwritten. Requires an
 * ACTIVE AVS persona and an ACTIVE STUDENT persona.
 */
export async function createAvsAssignment(actorUserId: string, avsUserId: string, studentUserId: string): Promise<MutationResult> {
  const [avsOk, studentOk] = await Promise.all([
    hasActivePersona(avsUserId, "AVS"),
    hasActivePersona(studentUserId, "STUDENT"),
  ]);
  if (!avsOk || !studentOk) return { kind: "invalid_persona" };

  return db.transaction(async (tx) => {
    const [assignment] = await tx
      .insert(avsStudentAssignment)
      .values({
        avsUserId,
        studentUserId,
        status: "ACTIVE",
        requiresVerifiedParent: true,
        createdBy: actorUserId,
      })
      .returning();
    await tx.insert(auditLogs).values({
      actorUserId,
      action: "relationship.avsAssignment.create",
      entityType: "avs_student_assignment",
      entityId: assignment.id,
      metadata: { avsUserId, studentUserId },
    });
    return { kind: "ok", id: assignment.id };
  });
}

export async function endAvsAssignment(actorUserId: string, assignmentId: string): Promise<MutationResult> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: avsStudentAssignment.id })
      .from(avsStudentAssignment)
      .where(and(eq(avsStudentAssignment.id, assignmentId), eq(avsStudentAssignment.status, "ACTIVE")))
      .limit(1);
    if (!existing) return { kind: "not_found" };
    await tx.update(avsStudentAssignment).set({ status: "ENDED", endDate: new Date(), updatedAt: new Date() }).where(eq(avsStudentAssignment.id, assignmentId));
    await tx.insert(auditLogs).values({
      actorUserId,
      action: "relationship.avsAssignment.end",
      entityType: "avs_student_assignment",
      entityId: assignmentId,
    });
    return { kind: "ok", id: assignmentId };
  });
}

/** Same persona-integrity requirement as `createAvsAssignment`: ACTIVE SPECIALIST + ACTIVE STUDENT. */
export async function createSpecialistAssignment(actorUserId: string, specialistUserId: string, studentUserId: string): Promise<MutationResult> {
  const [specialistOk, studentOk] = await Promise.all([
    hasActivePersona(specialistUserId, "SPECIALIST"),
    hasActivePersona(studentUserId, "STUDENT"),
  ]);
  if (!specialistOk || !studentOk) return { kind: "invalid_persona" };

  return db.transaction(async (tx) => {
    const [assignment] = await tx
      .insert(specialistStudentAssignment)
      .values({
        specialistUserId,
        studentUserId,
        status: "ACTIVE",
        requiresVerifiedParent: true,
        createdBy: actorUserId,
      })
      .returning();
    await tx.insert(auditLogs).values({
      actorUserId,
      action: "relationship.specialistAssignment.create",
      entityType: "specialist_student_assignment",
      entityId: assignment.id,
      metadata: { specialistUserId, studentUserId },
    });
    return { kind: "ok", id: assignment.id };
  });
}

export async function endSpecialistAssignment(actorUserId: string, assignmentId: string): Promise<MutationResult> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: specialistStudentAssignment.id })
      .from(specialistStudentAssignment)
      .where(and(eq(specialistStudentAssignment.id, assignmentId), eq(specialistStudentAssignment.status, "ACTIVE")))
      .limit(1);
    if (!existing) return { kind: "not_found" };
    await tx.update(specialistStudentAssignment).set({ status: "ENDED", endDate: new Date(), updatedAt: new Date() }).where(eq(specialistStudentAssignment.id, assignmentId));
    await tx.insert(auditLogs).values({
      actorUserId,
      action: "relationship.specialistAssignment.end",
      entityType: "specialist_student_assignment",
      entityId: assignmentId,
    });
    return { kind: "ok", id: assignmentId };
  });
}
