import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { isLocale } from "@/lib/i18n";
import { AdminLessonLearningMaterials } from "@/components/admin/AdminLessonLearningMaterials";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { requireAdminPermission } from "@/server/auth/session";
import { db } from "@/server/db";
import { lessons, lessonFlashcards, lessonQuizQuestions, lessonTranscripts } from "@/server/db/schema";

export const dynamic = "force-dynamic";

export default async function LessonMaterialsPage({ params }: { params: Promise<{ locale: string; id: string; lessonId: string }> }) {
  const { locale, id, lessonId } = await params;
  if (!isLocale(locale)) notFound();
  await requireAdminPermission(locale, "courses.update");

  const [lesson] = await db.select({ titleFr: lessons.titleFr, titleAr: lessons.titleAr })
    .from(lessons).where(and(eq(lessons.id, lessonId), eq(lessons.courseId, id))).limit(1);
  if (!lesson) notFound();
  const [transcripts, questions, flashcards] = await Promise.all([
    db.select({ language: lessonTranscripts.language, cues: lessonTranscripts.cues }).from(lessonTranscripts)
      .where(eq(lessonTranscripts.lessonId, lessonId)),
    db.select().from(lessonQuizQuestions).where(and(eq(lessonQuizQuestions.lessonId, lessonId), eq(lessonQuizQuestions.isDraft, false)))
      .orderBy(asc(lessonQuizQuestions.position)),
    db.select().from(lessonFlashcards).where(and(eq(lessonFlashcards.lessonId, lessonId), eq(lessonFlashcards.isDraft, false)))
      .orderBy(asc(lessonFlashcards.position)),
  ]);
  const ar = locale === "ar";
  const base = `/${locale}/admin/courses/editor/${id}`;
  return <div className="admin-editor-workspace">
    <AdminPageHeader locale={locale} title={ar ? lesson.titleAr : lesson.titleFr}
      actions={<Link className="btn btn-secondary" prefetch={false} href={`${base}?section=lessons`}>{ar ? "الرجوع إلى الدروس" : "Retour aux leçons"}</Link>} />
    <AdminLessonLearningMaterials locale={locale} lessonId={lessonId} transcripts={transcripts} questions={questions} flashcards={flashcards} />
  </div>;
}
