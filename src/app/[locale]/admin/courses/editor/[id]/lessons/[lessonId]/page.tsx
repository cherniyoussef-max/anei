import { notFound } from "next/navigation";
import { and, asc, eq, getTableColumns, sql } from "drizzle-orm";
import { z } from "zod";
import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { db } from "@/server/db";
import {
  courseModules,
  courses,
  lessons,
  lessonFlashcards,
  lessonQuizQuestions,
  lessonTranscripts,
} from "@/server/db/schema";
import { env } from "@/server/env";
import { getLessonCheckpoints } from "@/server/services/video-checkpoints";
import { signedMediaUrl } from "@/server/storage";
import { AdminLessonStudio } from "@/components/admin/AdminLessonStudio";

export const dynamic = "force-dynamic";

export default async function AdminLessonStudioPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; lessonId: string }>;
}) {
  const { locale, id, lessonId } = await params;
  if (
    !isLocale(locale) ||
    !z.string().uuid().safeParse(id).success ||
    !z.string().uuid().safeParse(lessonId).success
  ) {
    notFound();
  }
  const session = await requireAdminPermission(locale, "courses.update");

  const [course] = await db
    .select({ id: courses.id, titleFr: courses.titleFr, titleAr: courses.titleAr })
    .from(courses)
    .where(eq(courses.id, id))
    .limit(1);
  if (!course) notFound();

  const [lesson] = await db
    .select({ ...getTableColumns(lessons), version: sql<string>`xmin::text` })
    .from(lessons)
    .where(and(eq(lessons.id, lessonId), eq(lessons.courseId, id)))
    .limit(1);
  if (!lesson) notFound();

  const playableVideoPromise =
    lesson.videoUrl && !/^(https?:\/\/|\/(?!\/))/.test(lesson.videoUrl)
      ? signedMediaUrl(lesson.videoUrl).catch(() => null)
      : Promise.resolve(lesson.videoUrl ?? null);

  const [playableVideoUrl, moduleRows, transcripts, questions, flashcards, checkpoints] =
    await Promise.all([
      playableVideoPromise,
      db
        .select({
          id: courseModules.id,
          titleFr: courseModules.titleFr,
          titleAr: courseModules.titleAr,
        })
        .from(courseModules)
        .where(eq(courseModules.courseId, id))
        .orderBy(asc(courseModules.position)),
      db
        .select({ language: lessonTranscripts.language, cues: lessonTranscripts.cues })
        .from(lessonTranscripts)
        .where(eq(lessonTranscripts.lessonId, lessonId)),
      db
        .select()
        .from(lessonQuizQuestions)
        .where(and(eq(lessonQuizQuestions.lessonId, lessonId), eq(lessonQuizQuestions.isDraft, false)))
        .orderBy(asc(lessonQuizQuestions.position)),
      db
        .select()
        .from(lessonFlashcards)
        .where(and(eq(lessonFlashcards.lessonId, lessonId), eq(lessonFlashcards.isDraft, false)))
        .orderBy(asc(lessonFlashcards.position)),
      getLessonCheckpoints(lessonId),
    ]);

  const ar = locale === "ar";
  const modules = moduleRows.map((m) => ({
    id: m.id,
    title: ar ? m.titleAr : m.titleFr,
  }));

  return (
    <AdminLessonStudio
      key={lesson.id}
      version={lesson.version}
      actor={session.user.id}
      locale={locale}
      courseId={id}
      courseTitle={ar ? course.titleAr : course.titleFr}
      lesson={{
        id: lesson.id,
        courseId: lesson.courseId,
        moduleId: lesson.moduleId,
        position: lesson.position,
        titleFr: lesson.titleFr,
        titleAr: lesson.titleAr,
        descriptionFr: lesson.descriptionFr,
        descriptionAr: lesson.descriptionAr,
        durationSeconds: lesson.durationSeconds,
        videoUrl: lesson.videoUrl,
        documentUrl: lesson.documentUrl,
        preview: lesson.preview,
        mediaProvider: lesson.mediaProvider,
        mediaRef: lesson.mediaRef,
      }}
      modules={modules}
      playableVideoUrl={playableVideoUrl}
      transcripts={transcripts}
      questions={questions}
      flashcards={flashcards}
      checkpoints={checkpoints}
      aiEnabled={env.ENABLE_AI}
    />
  );
}
