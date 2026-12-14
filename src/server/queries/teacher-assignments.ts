import { and, countDistinct, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/server/db";
import { cohort, cohortMembership, courses, enrollments, organization, teacherCourseAssignment, user } from "@/server/db/schema";

/**
 * Explicit tenant isolation predicate for teacher cohort & roster queries:
 * - Requires an ACTIVE `teacher_course_assignment` owned by `teacherUserId`.
 * - Requires BOTH `assignment.organizationId` and `cohort.organizationId` to be
 *   non-null, identical, and backed by an ACTIVE `organization` row.
 * - Fails closed when either `organizationId` is NULL so unscoped assignments
 *   can never access organization-owned cohorts (or orphaned null-org cohorts).
 */
function authorizedTeacherCohortScope(teacherUserId: string) {
  return and(
    eq(teacherCourseAssignment.teacherUserId, teacherUserId),
    eq(teacherCourseAssignment.status, "ACTIVE"),
    isNotNull(teacherCourseAssignment.organizationId),
    isNotNull(cohort.organizationId),
    eq(organization.status, "ACTIVE"),
  );
}

export async function listTeacherAssignments(organizationId: string) {
  return db
    .select({ assignment: teacherCourseAssignment, course: courses })
    .from(teacherCourseAssignment)
    .innerJoin(courses, eq(teacherCourseAssignment.courseId, courses.id))
    .where(eq(teacherCourseAssignment.organizationId, organizationId));
}

/**
 * Courses this teacher is actively assigned to teach — the "underlying
 * query" for the teacher roster view. `/teacher/cohortes` wiring is Phase 11
 * scope (docs/premium/ROADMAP.md Phase 7 UI note); this phase only needs the
 * query itself to exist and be IDOR-safe (scoped to `teacherUserId`, never a
 * client-supplied course list).
 */
export async function getAssignedCoursesForTeacher(teacherUserId: string) {
  return db
    .select({ assignment: teacherCourseAssignment, course: courses })
    .from(teacherCourseAssignment)
    .innerJoin(courses, eq(teacherCourseAssignment.courseId, courses.id))
    .where(and(eq(teacherCourseAssignment.teacherUserId, teacherUserId), eq(teacherCourseAssignment.status, "ACTIVE")));
}

/**
 * Count of distinct learners enrolled in cohorts strictly scoped by both
 * `courseId` AND active non-null `organizationId` matching `teacherUserId`'s
 * active assignments (shared courses never aggregate learners from another org).
 */
export async function getAssignedLearnerCountForTeacher(teacherUserId: string): Promise<number> {
  const [row] = await db
    .select({ count: countDistinct(enrollments.userId) })
    .from(enrollments)
    .innerJoin(cohortMembership, eq(cohortMembership.enrollmentId, enrollments.id))
    .innerJoin(cohort, eq(cohort.id, cohortMembership.cohortId))
    .innerJoin(organization, eq(organization.id, cohort.organizationId))
    .innerJoin(
      teacherCourseAssignment,
      and(
        eq(teacherCourseAssignment.courseId, cohort.courseId),
        eq(teacherCourseAssignment.organizationId, cohort.organizationId),
      ),
    )
    .where(and(authorizedTeacherCohortScope(teacherUserId), eq(enrollments.courseId, cohort.courseId)));
  return row?.count ?? 0;
}

/** Count of cohorts matching active `(courseId, organizationId)` assignments for this teacher. */
export async function getCohortCountForTeacher(teacherUserId: string): Promise<number> {
  const [row] = await db
    .select({ count: countDistinct(cohort.id) })
    .from(cohort)
    .innerJoin(organization, eq(organization.id, cohort.organizationId))
    .innerJoin(
      teacherCourseAssignment,
      and(
        eq(teacherCourseAssignment.courseId, cohort.courseId),
        eq(teacherCourseAssignment.organizationId, cohort.organizationId),
      ),
    )
    .where(authorizedTeacherCohortScope(teacherUserId));
  return row?.count ?? 0;
}

export async function isTeacherAssignedToCourse(teacherUserId: string, courseId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: teacherCourseAssignment.id })
    .from(teacherCourseAssignment)
    .where(
      and(
        eq(teacherCourseAssignment.teacherUserId, teacherUserId),
        eq(teacherCourseAssignment.courseId, courseId),
        eq(teacherCourseAssignment.status, "ACTIVE"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export type TeacherCohortLearner = {
  membershipId: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  enrollmentStatus: string;
};

export type TeacherAssignedCohort = {
  cohort: typeof cohort.$inferSelect;
  course: typeof courses.$inferSelect;
  learners: TeacherCohortLearner[];
};

/**
 * Returns cohorts and their enrolled learners strictly scoped to cohorts
 * whose `courseId` AND non-null active `organizationId` both match an ACTIVE
 * `teacher_course_assignment` row for `teacherUserId`. Shared courses belonging
 * to other organizations and unassigned/null-org cohorts fail closed.
 */
export async function getAssignedCohortsWithRosterForTeacher(
  teacherUserId: string,
): Promise<TeacherAssignedCohort[]> {
  const cohorts = await db
    .select({ cohort, course: courses })
    .from(cohort)
    .innerJoin(courses, eq(cohort.courseId, courses.id))
    .innerJoin(organization, eq(organization.id, cohort.organizationId))
    .innerJoin(
      teacherCourseAssignment,
      and(
        eq(teacherCourseAssignment.courseId, cohort.courseId),
        eq(teacherCourseAssignment.organizationId, cohort.organizationId),
      ),
    )
    .where(authorizedTeacherCohortScope(teacherUserId))
    .orderBy(desc(cohort.createdAt));

  if (cohorts.length === 0) return [];

  const cohortIds = cohorts.map((row) => row.cohort.id);
  const rosterRows = await db
    .select({
      cohortId: cohortMembership.cohortId,
      membershipId: cohortMembership.id,
      studentId: user.id,
      studentName: user.name,
      studentEmail: user.email,
      enrollmentStatus: enrollments.status,
    })
    .from(cohortMembership)
    .innerJoin(enrollments, eq(cohortMembership.enrollmentId, enrollments.id))
    .innerJoin(user, eq(enrollments.userId, user.id))
    .where(inArray(cohortMembership.cohortId, cohortIds));

  const learnersByCohort = new Map<string, TeacherCohortLearner[]>();
  for (const row of rosterRows) {
    const existing = learnersByCohort.get(row.cohortId) ?? [];
    existing.push({
      membershipId: row.membershipId,
      studentId: row.studentId,
      studentName: row.studentName ?? row.studentEmail,
      studentEmail: row.studentEmail,
      enrollmentStatus: row.enrollmentStatus,
    });
    learnersByCohort.set(row.cohortId, existing);
  }

  return cohorts.map((row) => ({
    cohort: row.cohort,
    course: row.course,
    learners: learnersByCohort.get(row.cohort.id) ?? [],
  }));
}
