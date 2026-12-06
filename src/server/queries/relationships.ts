import { and, desc, eq, isNotNull, ne } from "drizzle-orm";
import { db } from "@/server/db";
import {
  avsStudentAssignment,
  careConversation,
  careConversationParticipant,
  courses,
  enrollments,
  parentLinkInvitation,
  parentStudentLink,
  personaMembership,
  specialistStudentAssignment,
  user,
} from "@/server/db/schema";
import { hasActivePersona } from "@/server/queries/personas";

/**
 * Every check below is keyed off the caller's own `userId` (never a client-
 * supplied one) and requires ACTIVE status — a PENDING/REVOKED/ENDED row
 * grants no access. Mirrors getPurchasedResourceForDownload's shape: the
 * target id is checked *against* rows owned by the caller, never trusted as
 * the sole authorization input (docs/premium/SECURITY_MODEL.md §2).
 */
export async function hasActiveParentLink(parentUserId: string, studentUserId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: parentStudentLink.id })
    .from(parentStudentLink)
    .where(
      and(
        eq(parentStudentLink.parentUserId, parentUserId),
        eq(parentStudentLink.studentUserId, studentUserId),
        eq(parentStudentLink.status, "ACTIVE"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Centralized parent->student authorization rule shared across care reads,
 * writes, downloads, messaging, and notifications:
 * a PARENT persona alone never grants access, and a revoked/pending link
 * never grants access even if a session/page was opened beforehand.
 */
export async function canParentAccessStudent(parentUserId: string, studentUserId: string): Promise<boolean> {
  if (!parentUserId || !studentUserId || parentUserId === studentUserId) return false;
  const [hasPersona, hasLink] = await Promise.all([
    hasActivePersona(parentUserId, "PARENT"),
    hasActiveParentLink(parentUserId, studentUserId),
  ]);
  return hasPersona && hasLink;
}

/**
 * Returns user IDs of parents holding BOTH an ACTIVE parent_student_link and an
 * ACTIVE PARENT persona for the given student. Used before dispatching care
 * notifications or adding conversation participants so revoked/unverified links
 * are excluded cleanly without breaking multi-guardian access.
 */
export async function getActiveLinkedParentIds(studentUserId: string): Promise<string[]> {
  const rows = await db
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
        eq(parentStudentLink.studentUserId, studentUserId),
        eq(parentStudentLink.status, "ACTIVE"),
      ),
    );
  return Array.from(new Set(rows.map((r) => r.parentUserId)));
}

export async function hasActiveAvsAssignment(avsUserId: string, studentUserId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: avsStudentAssignment.id })
    .from(avsStudentAssignment)
    .where(
      and(
        eq(avsStudentAssignment.avsUserId, avsUserId),
        eq(avsStudentAssignment.studentUserId, studentUserId),
        eq(avsStudentAssignment.status, "ACTIVE"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function hasActiveSpecialistAssignment(specialistUserId: string, studentUserId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: specialistStudentAssignment.id })
    .from(specialistStudentAssignment)
    .where(
      and(
        eq(specialistStudentAssignment.specialistUserId, specialistUserId),
        eq(specialistStudentAssignment.studentUserId, studentUserId),
        eq(specialistStudentAssignment.status, "ACTIVE"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Centralized care-conversation access rule used by both reads and writes:
 * - Caller must be a registered participant of the conversation.
 * - If caller participates as PARENT, they must STILL hold an ACTIVE PARENT
 *   persona and ACTIVE parent_student_link to conversation.studentUserId.
 * - If caller participates as SPECIALIST, they must STILL match
 *   conversation.specialistUserId and hold an ACTIVE SPECIALIST persona
 *   (ended assignments keep historical READ_ONLY read access unless revoked).
 */
export async function resolveCareConversationAccess(
  callerUserId: string,
  conversationId: string,
): Promise<
  | {
      allowed: true;
      role: "PARENT" | "SPECIALIST";
      conversationStatus: string;
      studentUserId: string;
      specialistUserId: string;
    }
  | { allowed: false }
> {
  const [row] = await db
    .select({
      participantRole: careConversationParticipant.role,
      conversationStatus: careConversation.status,
      studentUserId: careConversation.studentUserId,
      specialistUserId: careConversation.specialistUserId,
    })
    .from(careConversationParticipant)
    .innerJoin(careConversation, eq(careConversation.id, careConversationParticipant.conversationId))
    .where(
      and(
        eq(careConversationParticipant.conversationId, conversationId),
        eq(careConversationParticipant.userId, callerUserId),
      ),
    )
    .limit(1);

  if (!row) return { allowed: false };

  if (row.participantRole === "PARENT") {
    const ok = await canParentAccessStudent(callerUserId, row.studentUserId);
    if (!ok) return { allowed: false };
    return {
      allowed: true,
      role: "PARENT",
      conversationStatus: row.conversationStatus,
      studentUserId: row.studentUserId,
      specialistUserId: row.specialistUserId,
    };
  }

  if (row.participantRole === "SPECIALIST") {
    const isSpec = await hasActivePersona(callerUserId, "SPECIALIST");
    if (!isSpec || row.specialistUserId !== callerUserId) return { allowed: false };
    return {
      allowed: true,
      role: "SPECIALIST",
      conversationStatus: row.conversationStatus,
      studentUserId: row.studentUserId,
      specialistUserId: row.specialistUserId,
    };
  }

  return { allowed: false };
}

/** Students linked to this parent with an ACTIVE relationship — drives the parent portal. */
export async function getLinkedStudentsForParent(parentUserId: string) {
  return db
    .select({ link: parentStudentLink, student: user })
    .from(parentStudentLink)
    .innerJoin(user, eq(user.id, parentStudentLink.studentUserId))
    .where(and(eq(parentStudentLink.parentUserId, parentUserId), eq(parentStudentLink.status, "ACTIVE")));
}

/**
 * Bounded course-progress overview for the parent dashboard: the caller's own
 * ACTIVE-linked children with their current enrollment progress. Scoped by
 * parent_student_link (never a client-supplied child list), inner-joined to
 * enrollments so only children who are actually enrolled appear — same
 * hasActiveParentLink authorization anchor as the rest of this file.
 */
export async function getLinkedStudentsProgressForParent(parentUserId: string) {
  return db
    .select({
      studentId: user.id,
      studentName: user.name,
      courseId: courses.id,
      courseTitleFr: courses.titleFr,
      courseTitleAr: courses.titleAr,
      progressPercent: enrollments.progressPercent,
      status: enrollments.status,
    })
    .from(parentStudentLink)
    .innerJoin(user, eq(user.id, parentStudentLink.studentUserId))
    .innerJoin(enrollments, eq(enrollments.userId, parentStudentLink.studentUserId))
    .innerJoin(courses, eq(courses.id, enrollments.courseId))
    .where(and(eq(parentStudentLink.parentUserId, parentUserId), eq(parentStudentLink.status, "ACTIVE")))
    .orderBy(user.name, courses.titleFr)
    .limit(60);
}

export type ParentLinkRequestState = "PENDING_VERIFICATION" | "EXPIRED" | "DECLINED" | "CANCELLED" | "REVOKED";

export type ParentNonActiveLinkItem = {
  requestId: string;
  invitationId: string | null;
  state: ParentLinkRequestState;
  relationshipType: string;
  maskedTarget: string;
  expiresAt: Date | null;
  updatedAt: Date;
};

/**
 * Returns non-active (pending, expired, declined, cancelled, or revoked) link
 * and opaque invitation states for the parent portal WITHOUT disclosing any
 * child profile, identity, or whether an unapproved email belongs to an
 * existing ANEI account. Matched and unmatched pending requests yield the
 * exact same public shape.
 */
export async function getParentNonActiveLinkStates(parentUserId: string): Promise<ParentNonActiveLinkItem[]> {
  const [invitations, allLinks] = await Promise.all([
    db
      .select({
        id: parentLinkInvitation.id,
        parentStudentLinkId: parentLinkInvitation.parentStudentLinkId,
        relationshipType: parentLinkInvitation.relationshipType,
        maskedTarget: parentLinkInvitation.maskedTarget,
        status: parentLinkInvitation.status,
        expiresAt: parentLinkInvitation.expiresAt,
        createdAt: parentLinkInvitation.createdAt,
        updatedAt: parentLinkInvitation.updatedAt,
      })
      .from(parentLinkInvitation)
      .where(eq(parentLinkInvitation.parentUserId, parentUserId))
      .orderBy(desc(parentLinkInvitation.createdAt))
      .limit(50),
    db
      .select({
        id: parentStudentLink.id,
        status: parentStudentLink.status,
        verificationStatus: parentStudentLink.verificationStatus,
        relationshipType: parentStudentLink.relationshipType,
        updatedAt: parentStudentLink.updatedAt,
      })
      .from(parentStudentLink)
      .where(eq(parentStudentLink.parentUserId, parentUserId))
      .orderBy(desc(parentStudentLink.updatedAt))
      .limit(50),
  ]);

  const linkById = new Map(allLinks.map((l) => [l.id, l]));
  const latestInviteByLink = new Map<string, (typeof invitations)[number]>();
  const unmatchedInvites: (typeof invitations)[number][] = [];

  for (const inv of invitations) {
    if (!inv.parentStudentLinkId) {
      unmatchedInvites.push(inv);
      continue;
    }
    if (!latestInviteByLink.has(inv.parentStudentLinkId)) {
      latestInviteByLink.set(inv.parentStudentLinkId, inv);
    }
  }

  const now = new Date();
  const items: ParentNonActiveLinkItem[] = [];

  for (const inv of unmatchedInvites) {
    let state: ParentLinkRequestState = "PENDING_VERIFICATION";
    if (inv.status === "EXPIRED" || (inv.status === "PENDING" && inv.expiresAt <= now)) {
      state = "EXPIRED";
    } else if (inv.status === "DECLINED") {
      state = "DECLINED";
    } else if (inv.status === "CANCELLED") {
      state = "CANCELLED";
    }

    items.push({
      requestId: inv.id,
      invitationId: state === "PENDING_VERIFICATION" ? inv.id : null,
      state,
      relationshipType: inv.relationshipType,
      maskedTarget: inv.maskedTarget,
      expiresAt: inv.expiresAt,
      updatedAt: inv.updatedAt,
    });
  }

  for (const link of allLinks) {
    if (link.status === "ACTIVE") continue;
    const invite = latestInviteByLink.get(link.id);
    let state: ParentLinkRequestState = "PENDING_VERIFICATION";

    if (link.status === "REVOKED") {
      state = "REVOKED";
    } else if (invite) {
      if (invite.status === "EXPIRED" || (invite.status === "PENDING" && invite.expiresAt <= now)) {
        state = "EXPIRED";
      } else if (invite.status === "DECLINED") {
        state = "DECLINED";
      } else if (invite.status === "CANCELLED") {
        state = "CANCELLED";
      } else {
        state = "PENDING_VERIFICATION";
      }
    } else if (link.verificationStatus === "EXPIRED") {
      state = "EXPIRED";
    } else if (link.verificationStatus === "DECLINED") {
      state = "DECLINED";
    } else if (link.verificationStatus === "CANCELLED") {
      state = "CANCELLED";
    }

    items.push({
      requestId: invite?.id ?? link.id,
      invitationId: state === "PENDING_VERIFICATION" && invite ? invite.id : null,
      state,
      relationshipType: invite?.relationshipType ?? link.relationshipType,
      maskedTarget: invite?.maskedTarget ?? "***",
      expiresAt: invite?.expiresAt ?? null,
      updatedAt: invite && state !== "REVOKED" ? invite.updatedAt : link.updatedAt,
    });
  }

  // Filter out stale invitations belonging to links already represented by non-active list, keep sorted descending
  const activeLinkIds = new Set(
    allLinks.filter((l) => l.status === "ACTIVE").map((l) => l.id),
  );
  return items
    .filter((item) => {
      const ownedByActiveLink = invitations.find(
        (inv) => inv.id === item.requestId && inv.parentStudentLinkId && activeLinkIds.has(inv.parentStudentLinkId),
      );
      if (ownedByActiveLink && !linkById.get(ownedByActiveLink.parentStudentLinkId!)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    .slice(0, 25);
}

export type StudentPendingInvitationItem = {
  invitationId: string;
  linkId: string;
  parentName: string;
  relationshipType: string;
  expiresAt: Date;
  createdAt: Date;
};

export type StudentActiveGuardianItem = {
  linkId: string;
  parentUserId: string;
  parentName: string;
  relationshipType: string;
  verificationStatus: string;
  verifiedAt: Date | null;
  createdAt: Date;
};

/**
 * Returns pending family-link invitations awaiting the logged-in student's
 * decision, plus currently ACTIVE guardians linked to this student account.
 */
export async function getStudentFamilyAccessOverview(studentUserId: string): Promise<{
  pendingInvitations: StudentPendingInvitationItem[];
  activeGuardians: StudentActiveGuardianItem[];
}> {
  const now = new Date();
  const [pendingRows, activeRows] = await Promise.all([
    db
      .select({
        invitationId: parentLinkInvitation.id,
        linkId: parentLinkInvitation.parentStudentLinkId,
        parentName: user.name,
        relationshipType: parentLinkInvitation.relationshipType,
        expiresAt: parentLinkInvitation.expiresAt,
        createdAt: parentLinkInvitation.createdAt,
        status: parentLinkInvitation.status,
      })
      .from(parentLinkInvitation)
      .innerJoin(user, eq(user.id, parentLinkInvitation.parentUserId))
      .where(
        and(
          isNotNull(parentLinkInvitation.parentStudentLinkId),
          eq(parentLinkInvitation.intendedApproverUserId, studentUserId),
          eq(parentLinkInvitation.studentUserId, studentUserId),
          eq(parentLinkInvitation.status, "PENDING"),
        ),
      )
      .orderBy(desc(parentLinkInvitation.createdAt)),
    db
      .select({
        linkId: parentStudentLink.id,
        parentUserId: parentStudentLink.parentUserId,
        parentName: user.name,
        relationshipType: parentStudentLink.relationshipType,
        verificationStatus: parentStudentLink.verificationStatus,
        verifiedAt: parentStudentLink.verifiedAt,
        createdAt: parentStudentLink.createdAt,
      })
      .from(parentStudentLink)
      .innerJoin(user, eq(user.id, parentStudentLink.parentUserId))
      .where(and(eq(parentStudentLink.studentUserId, studentUserId), eq(parentStudentLink.status, "ACTIVE")))
      .orderBy(desc(parentStudentLink.createdAt)),
  ]);

  return {
    pendingInvitations: pendingRows
      .filter((r): r is typeof r & { linkId: string } => Boolean(r.linkId) && r.expiresAt > now)
      .map((r) => ({
        invitationId: r.invitationId,
        linkId: r.linkId,
        parentName: r.parentName,
        relationshipType: r.relationshipType,
        expiresAt: r.expiresAt,
        createdAt: r.createdAt,
      })),
    activeGuardians: activeRows,
  };
}

/** Students assigned to this AVS with an ACTIVE assignment — drives the AVS portal. */
export async function getAssignedStudentsForAvs(avsUserId: string) {
  return db
    .select({ assignment: avsStudentAssignment, student: user })
    .from(avsStudentAssignment)
    .innerJoin(user, eq(user.id, avsStudentAssignment.studentUserId))
    .where(and(eq(avsStudentAssignment.avsUserId, avsUserId), eq(avsStudentAssignment.status, "ACTIVE")));
}

/** Students assigned to this specialist with an ACTIVE assignment — drives the specialist portal. */
export async function getAssignedStudentsForSpecialist(specialistUserId: string) {
  return db
    .select({ assignment: specialistStudentAssignment, student: user })
    .from(specialistStudentAssignment)
    .innerJoin(user, eq(user.id, specialistStudentAssignment.studentUserId))
    .where(
      and(
        eq(specialistStudentAssignment.specialistUserId, specialistUserId),
        eq(specialistStudentAssignment.status, "ACTIVE"),
      ),
    );
}
