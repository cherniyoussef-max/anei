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
import { getLessonCheckpoints } from "@/server/services/video-checkpoints";
import { signedMediaUrl } from "@/server/storage";
import { formatTimestamp } from "@/components/admin/AdminCourseStudioUtils";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

const STAGES = ["video", "transcript", "recall", "quiz", "checkpoints"] as const;
type PreviewStage = (typeof STAGES)[number];

export default async function AdminLessonPreview({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string; lessonId: string }>;
  searchParams: Promise<{ stage?: string }>;
}) {
  const { locale, id, lessonId } = await params;
  if (!isLocale(locale) || !z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(lessonId).success) notFound();
  await requireAdminPermission(locale, "courses.update");
  const ar = locale === "ar";
  const rawStage = (await searchParams).stage;
  const activeStage: PreviewStage = STAGES.includes(rawStage as PreviewStage)
    ? (rawStage as PreviewStage)
    : "video";

  const [lesson] = await db.select().from(lessons)
    .where(and(eq(lessons.id, lessonId), eq(lessons.courseId, id))).limit(1);
  if (!lesson) notFound();
  const title = ar ? lesson.titleAr : lesson.titleFr;
  const base = `/${locale}/admin/courses/editor/${id}`;
  const lessonStudioPath = `${base}/lessons/${lessonId}`;
  const stream = lesson.mediaProvider === "cloudflare_stream" && lesson.mediaRef
    ? getStreamPlayback(lesson.mediaRef).catch(() => null) : null;
  const video = lesson.videoUrl && !/^(https?:\/\/|\/(?!\/))/.test(lesson.videoUrl)
    ? signedMediaUrl(lesson.videoUrl).catch(() => null) : lesson.videoUrl;
  const [streamResult, videoUrl, transcripts, questions, flashcards, checkpoints] = await Promise.all([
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
    getLessonCheckpoints(lessonId),
  ]);
  const transcript = transcripts.find(item => item.language === locale) ?? transcripts[0];

  const stageNav: Array<{ key: PreviewStage; label: string; anchor: string }> = [
    { key: "video", label: ar ? "الفيديو" : "Vidéo", anchor: "#video" },
    { key: "transcript", label: ar ? "النص" : "Transcription", anchor: "#transcript" },
    { key: "recall", label: ar ? "البطاقات" : "Fiches de rappel", anchor: "#flashcards" },
    { key: "quiz", label: ar ? "الاختبار" : "Exercice", anchor: "#quiz" },
    { key: "checkpoints", label: ar ? "نقاط التفاعل" : "Points d’interaction", anchor: "#checkpoints" },
  ];

  return <div className="admin-editor-workspace space-y-5">
    <AdminPageHeader locale={locale} title={title}
      description={ar ? "معاينة خاصة للدرس المحفوظ كما يراه المتعلّم." : "Aperçu privé de la leçon enregistrée, côté apprenant."}
      actions={<div className="flex flex-wrap gap-2">
        <Link className="btn btn-secondary btn-sm min-h-10" href={`${lessonStudioPath}${stageNav.find(s => s.key === activeStage)?.anchor ?? ""}`}>
          {ar ? "العودة لتحرير هذه المرحلة" : "Revenir à l’édition"}
        </Link>
        <Link className="btn btn-ghost btn-sm min-h-10" href={`${base}?section=lessons`}>
          {ar ? "مخطط الدروس" : "Plan des leçons"}
        </Link>
      </div>} />

    <nav className="flex flex-wrap gap-1.5" aria-label={ar ? "مراحل المعاينة" : "Étapes de l’aperçu"}>
      {stageNav.map((item) => (
        <Link
          key={item.key}
          href={`${lessonStudioPath}/preview?stage=${item.key}`}
          aria-current={activeStage === item.key ? "page" : undefined}
          className={`inline-flex min-h-10 items-center rounded-lg px-3 py-1.5 text-xs font-semibold border transition ${
            activeStage === item.key
              ? "bg-blue-50 border-blue-300 text-blue-800"
              : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
          }`}
        >
          {item.label}
        </Link>
      ))}
    </nav>

    <article className="admin-surface studio-preview space-y-5">
      <h2>{ar ? "عرض المتعلّم" : "Vue apprenant"}</h2>

      <section
        aria-label={ar ? "فيديو الدرس" : "Vidéo de la leçon"}
        className={activeStage === "video" ? "rounded-xl ring-2 ring-blue-500/30 p-3 bg-blue-50/20" : ""}
      >
        {lesson.mediaProvider === "youtube" && lesson.mediaRef ? <YoutubeLessonPlayer videoId={lesson.mediaRef} title={title} locale={locale} />
          : streamResult?.iframeUrl ? <iframe className="aspect-video w-full border-0" src={streamResult.iframeUrl} title={title} allow="fullscreen; picture-in-picture" allowFullScreen />
          : videoUrl ? <video className="aspect-video w-full rounded-lg bg-slate-950" width={960} controls playsInline preload="metadata" aria-label={title} src={videoUrl} />
          : <p className="small-muted">{ar ? "لا يتوفر فيديو للمعاينة." : "Aucune vidéo disponible pour cet aperçu."}</p>}
        <p className="whitespace-pre-wrap mt-3">{ar ? lesson.descriptionAr : lesson.descriptionFr}</p>
      </section>

      <details className="admin-editor-create-panel" open={activeStage === "transcript"}>
        <summary>{ar ? "النص" : "Transcription"} {transcript && <span dir="ltr">({transcript.language.toUpperCase()})</span>}</summary>
        {transcript?.cues.length ? <ol className="studio-preview-transcript">
          {transcript.cues.map((cue, index) => <li key={index} dir={transcript.language === "ar" ? "rtl" : "ltr"}>{cue.text}</li>)}
        </ol> : <p className="small-muted">{ar ? "لم يُضف نص بعد." : "La transcription n’a pas encore été ajoutée."}</p>}
      </details>

      {(flashcards.length > 0 || activeStage === "recall") && <section
        aria-labelledby="studio-preview-recall"
        className={`space-y-2 ${activeStage === "recall" ? "rounded-xl ring-2 ring-blue-500/30 p-3 bg-blue-50/20" : ""}`}
      >
        <h3 id="studio-preview-recall">{ar ? "بطاقات تذكّر" : "Fiches de rappel"}</h3>
        {flashcards.length ? flashcards.map(card => <details className="admin-editor-create-panel" key={card.id} open={activeStage === "recall"}>
          <summary>{ar ? card.conceptAr : card.conceptFr}</summary>
          <p>{ar ? card.definitionAr : card.definitionFr}</p>
        </details>) : <p className="small-muted">{ar ? "لا توجد بطاقات بعد." : "Aucune fiche de rappel ajoutée."}</p>}
      </section>}

      <section
        aria-label={ar ? "تدريب الدرس" : "Exercice de la leçon"}
        className={activeStage === "quiz" ? "rounded-xl ring-2 ring-blue-500/30 p-3 bg-blue-50/20" : ""}
      >
        <h3>{ar ? "تدريب بعد الدرس" : "Exercice après la leçon"}</h3>
        {questions.length ? <ol className="studio-preview-questions">
          {questions.map(question => <li key={question.id}>
            <strong>{ar ? question.promptAr : question.promptFr}</strong>
            <ul>{question.options.map(option => <li key={option.id}>{ar ? option.textAr : option.textFr}</li>)}</ul>
          </li>)}
        </ol> : <p className="small-muted">{ar ? "لم تُضف أسئلة بعد." : "Aucune question publiée pour cette leçon."}</p>}
      </section>

      {(checkpoints.length > 0 || activeStage === "checkpoints") && <section
        aria-label={ar ? "نقاط التفاعل" : "Points d’interaction"}
        className={`space-y-2 ${activeStage === "checkpoints" ? "rounded-xl ring-2 ring-blue-500/30 p-3 bg-blue-50/20" : ""}`}
      >
        <h3>{ar ? "نقاط التفاعل أثناء الفيديو" : "Points d’interaction"}</h3>
        {checkpoints.length ? <ul className="space-y-1.5">
          {checkpoints.map((cp) => (
            <li key={cp.id} className="text-sm text-slate-800">
              <strong dir="ltr" className="font-mono text-blue-700 me-2">{formatTimestamp(cp.triggerSeconds)}</strong>
              <span>{ar ? cp.promptAr : cp.promptFr}</span>
            </li>
          ))}
        </ul> : <p className="small-muted">{ar ? "لا توجد نقاط تفاعل بعد." : "Aucun point d’interaction ajouté."}</p>}
      </section>}

      <Link className="btn btn-secondary min-h-11" href={lessonStudioPath}>{ar ? "تعديل المواد التعليمية" : "Modifier les supports"}</Link>
    </article>
  </div>;
}
