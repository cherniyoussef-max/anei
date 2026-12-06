import { and, desc, eq, isNotNull } from "drizzle-orm";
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

type SortableParentNonActiveLinkItem = ParentNonActiveLinkItem & {
  createdAtMs: number;
};

function mapInvitationToNonActiveItem(
  inv: {
    id: string;
    relationshipType: string;
    maskedTarget: string;
    status: string;
    expiresAt: Date;
    createdAt: Date;
    updatedAt: Date;
  },
  now: Date,
): SortableParentNonActiveLinkItem {
  let state: ParentLinkRequestState = "PENDING_VERIFICATION";
  if (inv.status === "EXPIRED" || (inv.status === "PENDING" && inv.expiresAt <= now)) {
    state = "EXPIRED";
  } else if (inv.status === "DECLINED") {
    state = "DECLINED";
  } else if (inv.status === "CANCELLED") {
    state = "CANCELLED";
  }

  return {
    requestId: inv.id,
    invitationId: state === "PENDING_VERIFICATION" ? inv.id : null,
    state,
    relationshipType: inv.relationshipType,
    maskedTarget: inv.maskedTarget,
    expiresAt: inv.expiresAt,
    updatedAt: inv.updatedAt,
    createdAtMs: inv.createdAt.getTime(),
  };
}

/**
 * Returns non-active (pending, expired, declined, cancelled, or revoked) link
 * and opaque invitation history for the parent portal WITHOUT disclosing any
 * child profile, identity, or whether an unapproved email belongs to an
 * existing ANEI account. Matched and unmatched pre-consent histories produce
 * the exact same public structure across retries, cancellations, expiries,
 * and relationship-type changes.
 */
export async function getParentNonActiveLinkStates(
  parentUserId: string,
): Promise<ParentNonActiveLinkItem[]> {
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
      .orderBy(desc(parentLinkInvitation.updatedAt), desc(parentLinkInvitation.createdAt))
      .limit(100),
    db
      .select({
        id: parentStudentLink.id,
        status: parentStudentLink.status,
        verificationStatus: parentStudentLink.verificationStatus,
        relationshipType: parentStudentLink.relationshipType,
        updatedAt: parentStudentLink.updatedAt,
        createdAt: parentStudentLink.createdAt,
      })
      .from(parentStudentLink)
      .where(eq(parentStudentLink.parentUserId, parentUserId))
      .orderBy(desc(parentStudentLink.updatedAt))
      .limit(50),
  ]);

  const activeLinkIds = new Set(allLinks.filter((l) => l.status === "ACTIVE").map((l) => l.id));
  const revokedLinkIds = new Set(allLinks.filter((l) => l.status === "REVOKED").map((l) => l.id));
  const linksWithInvites = new Set<string>();
  const latestInviteByLink = new Map<string, (typeof invitations)[number]>();

  for (const inv of invitations) {
    if (!inv.parentStudentLinkId) continue;
    linksWithInvites.add(inv.parentStudentLinkId);
    if (!latestInviteByLink.has(inv.parentStudentLinkId)) {
      latestInviteByLink.set(inv.parentStudentLinkId, inv);
    }
  }

  const now = new Date();
  const items: SortableParentNonActiveLinkItem[] = [];

  for (const inv of invitations) {
    if (inv.status === "ACCEPTED") continue;
    if (inv.parentStudentLinkId) {
      if (activeLinkIds.has(inv.parentStudentLinkId)) continue;
      if (revokedLinkIds.has(inv.parentStudentLinkId)) continue;
    }
    items.push(mapInvitationToNonActiveItem(inv, now));
  }

  for (const link of allLinks) {
    if (link.status === "ACTIVE") continue;
    if (link.status === "REVOKED") {
      const latestInv = latestInviteByLink.get(link.id);
      items.push({
        requestId: link.id,
        invitationId: null,
        state: "REVOKED",
        relationshipType: link.relationshipType,
        maskedTarget: latestInv?.maskedTarget ?? "***",
        expiresAt: latestInv?.expiresAt ?? null,
        updatedAt: link.updatedAt,
        createdAtMs: link.createdAt.getTime(),
      });
      continue;
    }

    if (linksWithInvites.has(link.id)) continue;

    let state: ParentLinkRequestState = "PENDING_VERIFICATION";
    if (link.verificationStatus === "EXPIRED") {
      state = "EXPIRED";
    } else if (link.verificationStatus === "DECLINED") {
      state = "DECLINED";
    } else if (link.verificationStatus === "CANCELLED") {
      state = "CANCELLED";
    }

    items.push({
      requestId: link.id,
      invitationId: null,
      state,
      relationshipType: link.relationshipType,
      maskedTarget: "***",
      expiresAt: null,
      updatedAt: link.updatedAt,
      createdAtMs: link.createdAt.getTime(),
    });
  }

  return items
    .sort((a, b) => {
      const updatedDiff = b.updatedAt.getTime() - a.updatedAt.getTime();
      if (updatedDiff !== 0) return updatedDiff;
      const pendingDiff =
        (a.state === "PENDING_VERIFICATION" ? 0 : 1) -
        (b.state === "PENDING_VERIFICATION" ? 0 : 1);
      if (pendingDiff !== 0) return pendingDiff;
      const createdDiff = b.createdAtMs - a.createdAtMs;
      if (createdDiff !== 0) return createdDiff;
      return b.requestId.localeCompare(a.requestId);
    })
    .slice(0, 25)
    .map(({ createdAtMs: _createdAtMs, ...publicItem }) => publicItem);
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
