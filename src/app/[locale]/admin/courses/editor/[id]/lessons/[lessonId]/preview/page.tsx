import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { YoutubeLessonPlayer } from "@/components/learning/YoutubeLessonPlayer";
import { isLocale } from "@/lib/i18n";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { requireAdminPermission } from "@/server/auth/session";
import { db } from "@/server/db";
import { lessons, lessonFlashcards, lessonQuizQuestions, lessonTranscripts } from "@/server/db/schema";
import { getStreamPlayback } from "@/server/media/cloudflare-stream";
import { signedMediaUrl } from "@/server/storage";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

export default async function AdminLessonPreview({ params }: { params: Promise<{ locale: string; id: string; lessonId: string }> }) {
  const { locale, id, lessonId } = await params;
  if (!isLocale(locale) || !z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(lessonId).success) notFound();
  await requireAdminPermission(locale, "courses.update");
  const ar = locale === "ar";
  const [lesson] = await db.select().from(lessons)
    .where(and(eq(lessons.id, lessonId), eq(lessons.courseId, id))).limit(1);
  if (!lesson) notFound();
  const title = ar ? lesson.titleAr : lesson.titleFr;
  const base = `/${locale}/admin/courses/editor/${id}`;
  const materialPath = `${base}/lessons/${lessonId}/learning`;
  const stream = lesson.mediaProvider === "cloudflare_stream" && lesson.mediaRef
    ? getStreamPlayback(lesson.mediaRef).catch(() => null) : null;
  const video = lesson.videoUrl && !/^(https?:\/\/|\/(?!\/))/.test(lesson.videoUrl)
    ? signedMediaUrl(lesson.videoUrl).catch(() => null) : lesson.videoUrl;
  const [streamResult, videoUrl, transcripts, questions, flashcards] = await Promise.all([
    stream, video,
    db.select({ language: lessonTranscripts.language, cues: lessonTranscripts.cues }).from(lessonTranscripts).where(eq(lessonTranscripts.lessonId, lessonId)),
    db.select({
      id: lessonQuizQuestions.id, promptFr: lessonQuizQuestions.promptFr, promptAr: lessonQuizQuestions.promptAr, options: lessonQuizQuestions.options,
    }).from(lessonQuizQuestions).where(and(eq(lessonQuizQuestions.lessonId, lessonId), eq(lessonQuizQuestions.isDraft, false))).orderBy(asc(lessonQuizQuestions.position)),
    db.select({
      id: lessonFlashcards.id, conceptFr: lessonFlashcards.conceptFr, conceptAr: lessonFlashcards.conceptAr,
      definitionFr: lessonFlashcards.definitionFr, definitionAr: lessonFlashcards.definitionAr,
    }).from(lessonFlashcards).where(and(eq(lessonFlashcards.lessonId, lessonId), eq(lessonFlashcards.isDraft, false)))
      .orderBy(asc(lessonFlashcards.position)),
  ]);
  const transcript = transcripts.find(item => item.language === locale) ?? transcripts[0];

  return <div className="admin-editor-workspace">
    <AdminPageHeader locale={locale} title={title}
      description={ar ? "معاينة خاصة للدرس المحفوظ." : "Aperçu privé de la leçon enregistrée."}
      actions={<Link className="btn btn-secondary" href={`${base}?section=lessons`}>{ar ? "مخطط الدروس" : "Plan des leçons"}</Link>} />
    <article className="admin-surface studio-preview">
      <h2>{ar ? "عرض المتعلّم" : "Vue apprenant"}</h2>
      {lesson.mediaProvider === "youtube" && lesson.mediaRef ? <YoutubeLessonPlayer videoId={lesson.mediaRef} title={title} locale={locale} />
        : streamResult?.iframeUrl ? <iframe className="aspect-video w-full border-0" src={streamResult.iframeUrl} title={title} allow="fullscreen; picture-in-picture" allowFullScreen />
        : videoUrl ? <video className="aspect-video w-full rounded-lg bg-slate-950" width={960} controls playsInline preload="metadata" aria-label={title} src={videoUrl} />
        : <p className="small-muted">{ar ? "لا يتوفر فيديو للمعاينة." : "Aucune vidéo disponible pour cet aperçu."}</p>}
      <p className="whitespace-pre-wrap">{ar ? lesson.descriptionAr : lesson.descriptionFr}</p>
      <details className="admin-editor-create-panel">
        <summary>{ar ? "النص" : "Transcription"} {transcript && <span dir="ltr">({transcript.language.toUpperCase()})</span>}</summary>
        {transcript?.cues.length ? <ol className="studio-preview-transcript">
          {transcript.cues.map((cue, index) => <li key={index} dir={transcript.language === "ar" ? "rtl" : "ltr"}>{cue.text}</li>)}
        </ol> : <p className="small-muted">{ar ? "لم يُضف نص بعد." : "La transcription n’a pas encore été ajoutée."}</p>}
      </details>
      {flashcards.length > 0 && <section className="space-y-2" aria-labelledby="studio-preview-recall">
        <h3 id="studio-preview-recall">{ar ? "بطاقات تذكّر" : "Fiches de rappel"}</h3>
        {flashcards.map(card => <details className="admin-editor-create-panel" key={card.id}>
          <summary>{ar ? card.conceptAr : card.conceptFr}</summary>
          <p>{ar ? card.definitionAr : card.definitionFr}</p>
        </details>)}
      </section>}
      <section aria-label={ar ? "تدريب الدرس" : "Exercice de la leçon"}>
        <h3>{ar ? "تدريب بعد الدرس" : "Exercice après la leçon"}</h3>
        {questions.length ? <ol className="studio-preview-questions">
          {questions.map(question => <li key={question.id}>
            <strong>{ar ? question.promptAr : question.promptFr}</strong>
            <ul>{question.options.map(option => <li key={option.id}>{ar ? option.textAr : option.textFr}</li>)}</ul>
          </li>)}
        </ol> : <p className="small-muted">{ar ? "لم تُضف أسئلة بعد." : "Aucune question publiée pour cette leçon."}</p>}
      </section>
      <Link className="btn btn-secondary" href={materialPath}>{ar ? "تعديل المواد التعليمية" : "Modifier les supports"}</Link>
    </article>
  </div>;
}
