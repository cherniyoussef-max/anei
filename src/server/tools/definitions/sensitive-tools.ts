import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { ToolActionSummary, ToolContext, ToolDefinition } from "../types";
import { db } from "@/server/db";
import { courses, organization, teacherCourseAssignment, user } from "@/server/db/schema";
import { hasAdminPermission } from "@/modules/admin/domain/permissions";
import { canManageTeacherAssignments } from "@/modules/lms/domain/permissions";
import { hasActivePersona } from "@/server/queries/personas";
import { assignTeacher, endTeacherAssignment } from "@/server/services/teacher-assignments";

function authorizeSensitiveRelationshipAction(context: ToolContext): { allowed: boolean; reason?: string } {
  if (!hasAdminPermission(context.platformRole, "relationships.manage")) {
    return { allowed: false, reason: "Platform admin relationships.manage permission required" };
  }
  if (!context.organizationId) {
    return { allowed: false, reason: "No organization context" };
  }
  if (!context.organizationRole || !canManageTeacherAssignments(context.organizationRole)) {
    return { allowed: false, reason: "Insufficient organization role" };
  }
  return { allowed: true };
}

// -----------------------------------------------------------------------------
// assign_teacher — SENSITIVE. Always excluded from autonomous LLM/MCP execution.
// Requires explicit human approval, strict input-hash + actor/org binding, and
// execution-time reauthorization of both platform admin permission and org role.
// -----------------------------------------------------------------------------
const AssignTeacherInput = z
  .object({
    teacherUserId: z.string().uuid(),
    courseId: z.string().uuid(),
  })
  .strict();
type AssignTeacherInput = z.infer<typeof AssignTeacherInput>;

const AssignTeacherOutput = z.object({
  assignmentId: z.string(),
  created: z.boolean(),
});
type AssignTeacherOutput = z.infer<typeof AssignTeacherOutput>;

export const assignTeacherTool: ToolDefinition<typeof AssignTeacherInput, typeof AssignTeacherOutput> = {
  name: "assign_teacher",
  description:
    "Assign a verified TEACHER user to a course within the actor's organization. Requires platform admin permission, MANAGER+ organization role, and explicit human approval.",
  riskLevel: "SENSITIVE",
  inputSchema: AssignTeacherInput,
  outputSchema: AssignTeacherOutput,
  requiresConfirmation: true,
  canList: async (context: ToolContext) => {
    const base = authorizeSensitiveRelationshipAction(context);
    return { allowed: base.allowed };
  },
  authorize: async (context: ToolContext, input: AssignTeacherInput) => {
    const base = authorizeSensitiveRelationshipAction(context);
    if (!base.allowed) return base;

    const [teacherOk, course] = await Promise.all([
      hasActivePersona(input.teacherUserId, "TEACHER"),
      db.query.courses.findFirst({
        where: eq(courses.id, input.courseId),
        columns: { id: true },
      }),
    ]);

    if (!teacherOk) {
      return { allowed: false, reason: "Target user does not hold an active TEACHER persona" };
    }
    if (!course) {
      return { allowed: false, reason: "Target course not found" };
    }

    return { allowed: true };
  },
  summarize: async (context: ToolContext, input: AssignTeacherInput): Promise<ToolActionSummary> => {
    const [[teacherRow], [courseRow], orgRow] = await Promise.all([
      db.select({ name: user.name }).from(user).where(eq(user.id, input.teacherUserId)).limit(1),
      db
        .select({ titleFr: courses.titleFr, titleAr: courses.titleAr })
        .from(courses)
        .where(eq(courses.id, input.courseId))
        .limit(1),
      context.organizationId
        ? db.select({ name: organization.name }).from(organization).where(eq(organization.id, context.organizationId)).limit(1)
        : Promise.resolve([]),
    ]);

    const teacherName = teacherRow?.name ?? input.teacherUserId.slice(0, 8);
    const titleFr = courseRow?.titleFr ?? input.courseId.slice(0, 8);
    const titleAr = courseRow?.titleAr ?? input.courseId.slice(0, 8);
    const orgName = orgRow[0]?.name ?? null;

    return {
      actionKey: "assign_teacher",
      targetType: "teacher_course_assignment",
      targetIds: {
        teacherUserId: input.teacherUserId,
        courseId: input.courseId,
      },
      organizationId: context.organizationId ?? null,
      organizationName: orgName,
      targetLabelFr: `Affecter ${teacherName} au cours « ${titleFr} »`,
      targetLabelAr: `تكليف ${teacherName} بالدورة « ${titleAr} »`,
      hasRedactedNotes: false,
    };
  },
  execute: async (context: ToolContext, input: AssignTeacherInput) => {
    const [existing] = await db
      .select({
        id: teacherCourseAssignment.id,
        organizationId: teacherCourseAssignment.organizationId,
      })
      .from(teacherCourseAssignment)
      .where(
        and(
          eq(teacherCourseAssignment.teacherUserId, input.teacherUserId),
          eq(teacherCourseAssignment.courseId, input.courseId),
          eq(teacherCourseAssignment.status, "ACTIVE"),
        ),
      )
      .limit(1);

    if (existing) {
      if ((existing.organizationId ?? null) !== (context.organizationId ?? null)) {
        throw new Error("Teacher assignment conflict across organization boundary");
      }
      return { assignmentId: existing.id, created: false };
    }

    const result = await assignTeacher(
      context.userId,
      input.teacherUserId,
      input.courseId,
      context.organizationId!,
    );
    if (result.kind !== "ok") {
      throw new Error(`Failed to assign teacher: ${result.kind}`);
    }
    return { assignmentId: result.id, created: true };
  },
};

// -----------------------------------------------------------------------------
// end_teacher_assignment — SENSITIVE. Ends an active teacher<->course assignment
// scoped strictly to the approving actor's organization.
// -----------------------------------------------------------------------------
const EndTeacherAssignmentInput = z
  .object({
    assignmentId: z.string().uuid(),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();
type EndTeacherAssignmentInput = z.infer<typeof EndTeacherAssignmentInput>;

const EndTeacherAssignmentOutput = z.object({
  assignmentId: z.string(),
  ended: z.boolean(),
});
type EndTeacherAssignmentOutput = z.infer<typeof EndTeacherAssignmentOutput>;

export const endTeacherAssignmentTool: ToolDefinition<
  typeof EndTeacherAssignmentInput,
  typeof EndTeacherAssignmentOutput
> = {
  name: "end_teacher_assignment",
  description:
    "End an active teacher course assignment belonging to the actor's organization. Requires platform admin permission, MANAGER+ organization role, and explicit human approval.",
  riskLevel: "SENSITIVE",
  inputSchema: EndTeacherAssignmentInput,
  outputSchema: EndTeacherAssignmentOutput,
  requiresConfirmation: true,
  canList: async (context: ToolContext) => {
    const base = authorizeSensitiveRelationshipAction(context);
    return { allowed: base.allowed };
  },
  authorize: async (context: ToolContext, input: EndTeacherAssignmentInput) => {
    const base = authorizeSensitiveRelationshipAction(context);
    if (!base.allowed) return base;

    const [assignment] = await db
      .select({
        id: teacherCourseAssignment.id,
        organizationId: teacherCourseAssignment.organizationId,
      })
      .from(teacherCourseAssignment)
      .where(eq(teacherCourseAssignment.id, input.assignmentId))
      .limit(1);

    if (!assignment || (assignment.organizationId ?? null) !== (context.organizationId ?? null)) {
      return { allowed: false, reason: "Assignment not found in current organization" };
    }

    return { allowed: true };
  },
  summarize: async (context: ToolContext, input: EndTeacherAssignmentInput): Promise<ToolActionSummary> => {
    const [[row], orgRow] = await Promise.all([
      db
        .select({
          teacherName: user.name,
          courseTitleFr: courses.titleFr,
          courseTitleAr: courses.titleAr,
          teacherUserId: teacherCourseAssignment.teacherUserId,
          courseId: teacherCourseAssignment.courseId,
        })
        .from(teacherCourseAssignment)
        .innerJoin(user, eq(teacherCourseAssignment.teacherUserId, user.id))
        .innerJoin(courses, eq(teacherCourseAssignment.courseId, courses.id))
        .where(eq(teacherCourseAssignment.id, input.assignmentId))
        .limit(1),
      context.organizationId
        ? db.select({ name: organization.name }).from(organization).where(eq(organization.id, context.organizationId)).limit(1)
        : Promise.resolve([]),
    ]);

    const teacherName = row?.teacherName ?? input.assignmentId.slice(0, 8);
    const titleFr = row?.courseTitleFr ?? "";
    const titleAr = row?.courseTitleAr ?? "";
    const orgName = orgRow[0]?.name ?? null;

    return {
      actionKey: "end_teacher_assignment",
      targetType: "teacher_course_assignment",
      targetIds: {
        assignmentId: input.assignmentId,
        ...(row?.teacherUserId ? { teacherUserId: row.teacherUserId } : {}),
        ...(row?.courseId ? { courseId: row.courseId } : {}),
      },
      organizationId: context.organizationId ?? null,
      organizationName: orgName,
      targetLabelFr: titleFr
        ? `Clôturer l'affectation de ${teacherName} sur « ${titleFr} »`
        : `Clôturer l'affectation ${input.assignmentId.slice(0, 8)}`,
      targetLabelAr: titleAr
        ? `إنهاء تكليف ${teacherName} في « ${titleAr} »`
        : `إنهاء التكليف ${input.assignmentId.slice(0, 8)}`,
      hasRedactedNotes: Boolean(input.reason && input.reason.trim().length > 0),
    };
  },
  execute: async (context: ToolContext, input: EndTeacherAssignmentInput) => {
    const [assignment] = await db
      .select({
        id: teacherCourseAssignment.id,
        organizationId: teacherCourseAssignment.organizationId,
        status: teacherCourseAssignment.status,
      })
      .from(teacherCourseAssignment)
      .where(eq(teacherCourseAssignment.id, input.assignmentId))
      .limit(1);

    if (!assignment || (assignment.organizationId ?? null) !== (context.organizationId ?? null)) {
      throw new Error("Assignment not found in current organization");
    }

    if (assignment.status === "ENDED") {
      return { assignmentId: assignment.id, ended: false };
    }

    const result = await endTeacherAssignment(context.userId, input.assignmentId);
    if (result.kind !== "ok") {
      throw new Error(`Failed to end teacher assignment: ${result.kind}`);
    }
    return { assignmentId: result.id, ended: true };
  },
};
