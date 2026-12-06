import { and, asc, eq, gte, inArray } from "drizzle-orm";
import { db } from "@/server/db";
import { appointment, crmContact, user } from "@/server/db/schema";

/**
 * Upcoming appointments where the caller is the assignee - scoped by
 * appointment.assignedToUserId (never a client-supplied id), matching the
 * appointment_assignee_start_idx index. Used by the AVS/Specialist/Teacher
 * dashboards for a bounded "next appointments" widget. Not used for PARENT:
 * parents are never appointment assignees in this model.
 */
export async function getUpcomingAppointmentsForAssignee(assignedToUserId: string, limit = 5) {
  return db
    .select({ appointment, contact: crmContact })
    .from(appointment)
    .innerJoin(crmContact, eq(appointment.contactId, crmContact.id))
    .where(
      and(
        eq(appointment.assignedToUserId, assignedToUserId),
        gte(appointment.startAt, new Date()),
        inArray(appointment.status, ["SCHEDULED", "CONFIRMED"]),
      ),
    )
    .orderBy(asc(appointment.startAt))
    .limit(limit);
}

/**
 * Next upcoming appointment for a single student, scoped through BOTH the
 * student's own CRM contact record (`crmContact.linkedUserId`) AND immutable
 * appointment ownership (`appointment.studentUserId`), never a client-supplied
 * contact id. Fails closed to established (`requiresVerifiedParent = false`)
 * appointments unless `includeVerifiedOnly` is explicitly true for a verified guardian.
 */
export async function getNextAppointmentForStudent(
  studentUserId: string,
  options: { includeVerifiedOnly?: boolean } = {},
) {
  const conditions = [
    eq(crmContact.linkedUserId, studentUserId),
    eq(appointment.studentUserId, studentUserId),
    gte(appointment.startAt, new Date()),
    inArray(appointment.status, ["SCHEDULED", "CONFIRMED"]),
  ];
  if (!options.includeVerifiedOnly) {
    conditions.push(eq(appointment.requiresVerifiedParent, false));
  }

  const [row] = await db
    .select({ appointment, assigneeName: user.name })
    .from(appointment)
    .innerJoin(
      crmContact,
      and(eq(appointment.contactId, crmContact.id), eq(appointment.organizationId, crmContact.organizationId)),
    )
    .innerJoin(user, eq(appointment.assignedToUserId, user.id))
    .where(and(...conditions))
    .orderBy(asc(appointment.startAt))
    .limit(1);
  return row ?? null;
}

/**
 * Relationship-authorized upcoming appointment lookup for a parent viewing a linked child:
 * - Requires ACTIVE PARENT persona + active accessible link.
 * - Established (`requiresVerifiedParent = false`) appointments remain visible for LEGACY_UNREVIEWED links.
 * - Newly created (`requiresVerifiedParent = true`) appointments require a verified family link.
 */
export async function getNextAppointmentForParentStudent(
  parentUserId: string,
  studentUserId: string,
) {
  const { canParentAccessStudent, canParentAccessStudentWithVerifiedLink } = await import(
    "@/server/queries/relationships"
  );
  const isVerified = await canParentAccessStudentWithVerifiedLink(parentUserId, studentUserId);
  if (!isVerified && !(await canParentAccessStudent(parentUserId, studentUserId))) {
    return null;
  }
  return getNextAppointmentForStudent(studentUserId, { includeVerifiedOnly: isVerified });
}
