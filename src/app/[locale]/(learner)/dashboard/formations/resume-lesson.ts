import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { courseModules, courses, enrollments, lessonProgress, lessons } from "@/server/db/schema";

// Rank courses before filtering out completed lessons. Finishing a lesson is also activity.
export async function getResumeLesson(userId: string) {
  const recent = db.select({
    id: enrollments.id,
    courseId: enrollments.courseId,
    progress: enrollments.progressPercent,
  }).from(enrollments)
    .leftJoin(lessonProgress, eq(lessonProgress.enrollmentId, enrollments.id))
    .where(and(eq(enrollments.userId, userId), eq(enrollments.status, "active")))
    .groupBy(enrollments.id)
    .orderBy(sql`max(${lessonProgress.updatedAt}) desc nulls last`, desc(enrollments.enrolledAt))
    .limit(1).as("recent");

  const [row] = await db.select({
    enrollmentId: recent.id,
    progress: recent.progress,
    slug: courses.slug,
    titleFr: courses.titleFr,
    titleAr: courses.titleAr,
    lessonId: lessons.id,
    lessonFr: lessons.titleFr,
    lessonAr: lessons.titleAr,
    duration: lessons.durationSeconds,
    resume: lessonProgress.resumeSeconds,
    started: lessonProgress.updatedAt,
  }).from(recent)
    .innerJoin(courses, eq(courses.id, recent.courseId))
    .innerJoin(lessons, eq(lessons.courseId, recent.courseId))
    .leftJoin(courseModules, eq(courseModules.id, lessons.moduleId))
    .leftJoin(lessonProgress, and(
      eq(lessonProgress.enrollmentId, recent.id),
      eq(lessonProgress.lessonId, lessons.id),
    ))
    .where(sql`${lessonProgress.completed} is not true`)
    .orderBy(sql`${lessonProgress.updatedAt} desc nulls last`, asc(courseModules.position), asc(lessons.position))
    .limit(1);
  return row;
}
