import Link from "next/link";
import { BookOpen, Check, Download } from "lucide-react";
import { AutismLessonInteractiveContent } from "@/components/learning/AutismLessonInteractiveContent";
import { CourseDiscussion } from "@/components/learning/CourseDiscussion";
import { CourseSections } from "@/components/learning/CourseRoomShell";
import { LessonDocumentStage } from "@/components/learning/LessonDocumentStage";
import { LessonNotesDrawer } from "@/components/learning/LessonNotesDrawer";
import { LessonPracticeAction } from "@/components/learning/LessonPracticeAction";
import { LessonRecall } from "@/components/learning/LessonRecall";
import { LessonStageWorkspace } from "@/components/learning/LessonStageWorkspace";
import { LessonTakeawaysSection } from "@/components/learning/LessonTakeawaysSection";
import { LessonTranscriptViewer } from "@/components/learning/LessonTranscriptViewer";
import { LessonValidationQuiz } from "@/components/learning/LessonValidationQuiz";
import { MarkLessonCompleteButton } from "@/components/learning/MarkLessonCompleteButton";
import { StreamLessonPlayer } from "@/components/learning/StreamLessonPlayer";
import { VideoLessonPlayer } from "@/components/learning/VideoLessonPlayer";
import { YoutubeLessonPlayer } from "@/components/learning/YoutubeLessonPlayer";
import type { getLearningCourse } from "@/server/queries/account";
import type { getLessonLearningData } from "@/server/queries/learning-experience";
import type { getCourseDiscussion } from "@/server/services/course-discussion";
import type { getCheckpointsForLearner } from "@/server/services/video-checkpoints";
import type { Locale } from "@/types";
import { courseRoomLabels } from "./course-room-labels";
import { lessonMediaKind } from "./course-navigation";

export type LearningCourse = NonNullable<Awaited<ReturnType<typeof getLearningCourse>>>;
export type CourseLesson = LearningCourse["lessons"][number];

/** Per-lesson data is started by the page and awaited here, so the outline renders without waiting for it. */
export type LessonStageData = Promise<[
  Awaited<ReturnType<typeof getCourseDiscussion>>,
  Awaited<ReturnType<typeof getCheckpointsForLearner>>,
  Awaited<ReturnType<typeof getLessonLearningData>> | null,
]>;

export async function LessonStage({
  locale,
  slug,
  data,
  description,
  learnerFirstName,
  activeLesson,
  moduleTag,
  shortModuleTag,
  previousLesson,
  nextLesson,
  focused,
  focusHref,
  lessonHref,
  assessmentHref,
  locked,
  progressPercent,
  allLessonsDone,
  pending,
}: {
  locale: Locale;
  slug: string;
  data: LearningCourse;
  description: string;
  learnerFirstName: string;
  activeLesson?: CourseLesson;
  moduleTag: string;
  shortModuleTag: string;
  previousLesson?: CourseLesson;
  nextLesson?: CourseLesson;
  focused: boolean;
  focusHref?: string;
  lessonHref: (lessonId: string) => string;
  assessmentHref?: string;
  locked: ReadonlySet<string>;
  progressPercent: number;
  allLessonsDone: boolean;
  pending: LessonStageData;
}) {
  const [discussion, checkpoints, learningData] = await pending;
  const c = courseRoomLabels[locale];
  const ar = locale === "ar";
  const en = locale === "en";
  const activeProgress = activeLesson ? data.progress.find((item) => item.lessonId === activeLesson.id) : undefined;
  const finalAssessments = data.assessments.filter(({ assessment }) => assessment.moduleId === null);
  const media = activeLesson ? lessonMediaKind(activeLesson) : "none";
  const hasVideo = media !== "none";
  const hasPractice = Boolean(learningData?.quizQuestions.length);
  const hasRecall = Boolean(learningData?.flashcards.length);
  const objectives = (ar ? data.course.objectives?.ar : data.course.objectives?.fr) ?? [];
  const courseDone = data.enrollment.status === "completed";
  const nextLessonHref = nextLesson ? lessonHref(nextLesson.id) : undefined;
  const nextLessonTitle = nextLesson ? (ar ? nextLesson.titleAr : nextLesson.titleFr) : undefined;
  const nextLessonDurationMinutes = nextLesson && nextLesson.durationSeconds > 0
    ? Math.max(1, Math.round(nextLesson.durationSeconds / 60))
    : undefined;
  const previousLessonHref = previousLesson ? lessonHref(previousLesson.id) : undefined;
  const watchedSeconds = activeProgress?.completed
    ? activeProgress.watchedSeconds
    : Math.floor((activeProgress?.watchedBudgetMs ?? 0) / 1000);

  const sections = (
    <CourseSections
      locale={locale}
      notes={activeLesson && learningData && (
        <section className="course-section-card" id="notes">
          <LessonNotesDrawer
            key={activeLesson.id}
            lessonId={activeLesson.id}
            initialNotes={learningData.notes}
            canSeek={hasVideo}
            locale={locale}
            lessonTitle={ar ? activeLesson.titleAr : activeLesson.titleFr}
          />
        </section>
      )}
      transcript={activeLesson && learningData?.transcript?.cues.length ? (
        <section id="transcript" aria-label={ar ? "النص المزامن" : "Transcription"}>
          <LessonTranscriptViewer
            key={activeLesson.id}
            cues={learningData.transcript.cues}
            language={learningData.transcript.language}
            canSeek={hasVideo}
            locale={locale}
            lessonTitle={ar ? activeLesson.titleAr : activeLesson.titleFr}
          />
        </section>
      ) : undefined}
      discussion={
        <section id="questions">
          <CourseDiscussion
            courseId={data.course.id}
            locale={locale}
            items={(discussion ?? []).map((item) => ({ ...item, createdAt: item.createdAt.toISOString() }))}
            currentUserFirstName={learnerFirstName}
          />
        </section>
      }
    >
      {activeLesson && <div className="course-lesson-header">
        {data.course.slug === "trouble-spectre-autisme-accompagnement-scolaire" ? (
          <AutismLessonInteractiveContent
            courseSlug={data.course.slug}
            lessonPosition={activeLesson.position}
            locale={locale}
            titleFr={activeLesson.titleFr}
            titleAr={activeLesson.titleAr}
            descriptionFr={activeLesson.descriptionFr}
            descriptionAr={activeLesson.descriptionAr}
          />
        ) : (ar ? activeLesson.descriptionAr : activeLesson.descriptionFr) ? (
          <p className="course-lesson-description">
            {ar ? activeLesson.descriptionAr : activeLesson.descriptionFr}
          </p>
        ) : null}

        {hasVideo && activeLesson.documentUrl ? (
          <div className="course-lesson-attachment">
            <a className="course-btn-document" href={activeLesson.documentUrl} target="_blank" rel="noreferrer">
              <Download size={15} />
              <span>{c.document}</span>
            </a>
          </div>
        ) : null}
      </div>}
      {/* TAB SECTION: OVERVIEW / ABOUT */}
      <section className="course-section-card" id="overview" aria-labelledby="course-about-title">
        <div className="course-overview-header">
          <h2 id="course-about-title">{c.about}</h2>
          <p>{description}</p>
          {objectives.length > 0 && <div className="course-objectives">
            <h3>{ar ? "ما ستتمكن من فعله" : en ? "What you’ll be able to do" : "Ce que vous saurez faire"}</h3>
            <ul>{objectives.map((objective, index) => <li key={index}>{objective}</li>)}</ul>
          </div>}
        </div>
        <div className="course-overview-grid">
          <div className="course-overview-stat">
            <span className="course-stat-label">{c.trainer}</span>
            <strong className="course-stat-val">{data.course.trainerName}</strong>
          </div>
          <div className="course-overview-stat">
            <span className="course-stat-label">{c.hours}</span>
            <strong className="course-stat-val">
              <span dir="ltr">{Math.round(data.course.durationMinutes / 60 * 10) / 10}</span>{" "}
              {ar ? "س" : "h"}
            </strong>
          </div>
          <div className="course-overview-stat">
            <span className="course-stat-label">{c.lessons}</span>
            <strong className="course-stat-val">
              <span dir="ltr">{data.lessons.length}</span> {c.lessons.toLocaleLowerCase(locale)}
            </strong>
          </div>
          <div className="course-overview-stat">
            <span className="course-stat-label">{c.progress}</span>
            <strong className="course-stat-val" dir="ltr">{progressPercent}%</strong>
          </div>
        </div>
      </section>

      {/* TAB SECTION: KEY TAKEAWAYS (L'ESSENTIEL) */}
      {learningData && learningData.takeaways.length > 0 && (
        <section
          className="course-section-card"
          id="takeaways"
          aria-labelledby="course-takeaways-title"
        >
          <div className="course-overview-header" style={{ marginBottom: 16 }}>
            <h2 id="course-takeaways-title">
              {ar ? "النقاط الأساسية والمفاهيم المحورية" : "L'essentiel & Points clés de la leçon"}
            </h2>
            <p>
              {ar
                ? "راجع أهم المفاهيم السريرية والميدانية المكتسبة في هذا المقطع مع إمكانية طباعة بطاقة المراجعة الميدانية."
                : "Retrouvez les notions clés abordées, repères cliniques et actions recommandées pour votre pratique."}
            </p>
          </div>
          <LessonTakeawaysSection
            takeaways={learningData.takeaways}
            locale={locale as Locale}
            lessonTitle={ar ? activeLesson?.titleAr ?? "" : activeLesson?.titleFr ?? ""}
          />
        </section>
      )}

      {/* TAB SECTION: CLASSROOM PRACTICE ACTION */}
      {learningData && learningData.practiceAction && (
        <section
          className="course-section-card"
          id="practice"
          aria-labelledby="course-practice-title"
        >
          <div className="course-overview-header" style={{ marginBottom: 16 }}>
            <h2 id="course-practice-title">
              {ar ? "مهمة التطبيق الميداني في القسم" : "Mise en pratique en situation de classe"}
            </h2>
            <p>
              {ar
                ? "انقل المعارف النظرية إلى خطة تطبيقية ملموسة مع التلاميذ وسجل مخرجات التجربة."
                : "Passez de la théorie à l'action pédagogique concrète avec vos élèves et consignez vos observations."}
            </p>
          </div>
          <LessonPracticeAction
            practiceAction={learningData.practiceAction}
            locale={locale as Locale}
          />
        </section>
      )}

      {/* TAB SECTION: ASSESSMENTS (IF PRESENT) */}
      {data.assessments.length ? (
        <section
          className="course-section-card course-room-assessments"
          id="assessments"
          aria-labelledby="course-assessments-title"
        >
          <h2 id="course-assessments-title">{c.assessments}</h2>
          <div className="course-assessments-list">
            {data.assessments.map(({ assessment, attemptCount, bestAttempt }) => {
              const attemptsLeft = assessment.maxAttempts - attemptCount;
              return (
                <article key={assessment.id} className="course-assessment-card">
                  <div className="course-assessment-info">
                    <strong>{ar ? assessment.titleAr : assessment.titleFr}</strong>
                    <small>
                      {bestAttempt
                        ? `${c.best}: ${bestAttempt.percentage}% (${bestAttempt.passed ? c.passed : c.failed})`
                        : !locked.has(assessment.id) && attemptsLeft <= 0
                        ? (ar ? "محاولة جارية" : "Tentative en cours")
                        : attemptsLeft > 0
                        ? `${attemptsLeft} ${c.attempts}`
                        : c.noAttempts}
                    </small>
                  </div>
                  {!locked.has(assessment.id) ? (
                    <Link
                      className="course-btn-primary"
                      href={`/${locale}/apprendre/${slug}/quiz/${assessment.id}`}
                    >
                      {attemptsLeft <= 0 ? (ar ? "متابعة التقييم" : "Reprendre l’évaluation") : bestAttempt ? c.retry : c.startQuiz}
                    </Link>
                  ) : null}
                </article>
              );
            })}
          </div>
        </section>
      ) : null}
    </CourseSections>
  );

  return activeLesson ? (
    <LessonStageWorkspace
      key={`stage-${activeLesson.id}`}
      lessonId={activeLesson.id}
      locale={locale}
      moduleTag={moduleTag}
      shortModuleTag={shortModuleTag}
      durationMinutes={activeLesson.durationSeconds > 0 ? Math.ceil(activeLesson.durationSeconds / 60) : 0}
      lessonTitle={ar ? activeLesson.titleAr : activeLesson.titleFr}
      focusHref={focusHref}
      focused={focused}
      hasVideo={hasVideo}
      hasRecall={hasRecall}
      hasPractice={hasPractice}
      completed={activeProgress?.completed ?? false}
      initialSeconds={activeProgress?.resumeSeconds ?? 0}
      recallCount={learningData?.flashcards.length ?? 0}
      quizCount={learningData?.quizQuestions.length ?? 0}
      nextLessonHref={nextLessonHref}
      nextLessonTitle={nextLessonTitle}
      nextLessonDurationMinutes={nextLessonDurationMinutes}
      nextLessonThumbnail={nextLesson && data.course.coverImage ? data.course.coverImage : undefined}
      previousLessonHref={previousLessonHref}
      previousLessonTitle={previousLesson ? (ar ? previousLesson.titleAr : previousLesson.titleFr) : undefined}
      assessmentHref={assessmentHref}
      extraLessonActions={
        (activeLesson.mediaProvider === "youtube" || (!activeLesson.videoUrl && !activeLesson.mediaRef)) ? (
          <MarkLessonCompleteButton
            lessonId={activeLesson.id}
            initiallyCompleted={activeProgress?.completed ?? false}
            locale={locale}
          />
        ) : null
      }
      videoPanel={
        activeLesson.mediaProvider === "youtube" && activeLesson.mediaRef ? (
          <YoutubeLessonPlayer
            videoId={activeLesson.mediaRef}
            title={ar ? activeLesson.titleAr : activeLesson.titleFr}
            locale={locale}
            nextLessonHref={nextLessonHref}
            nextLessonTitle={nextLessonTitle}
            assessmentHref={assessmentHref}
          />
        ) : activeLesson.mediaProvider === "cloudflare_stream" && activeLesson.mediaRef ? (
          <StreamLessonPlayer
            key={activeLesson.id}
            lessonId={activeLesson.id}
            title={ar ? activeLesson.titleAr : activeLesson.titleFr}
            locale={locale}
            initialSeconds={activeProgress?.resumeSeconds ?? 0}
            initialWatchedSeconds={watchedSeconds}
            initiallyCompleted={activeProgress?.completed ?? false}
            transcript={learningData?.transcript}
            nextLessonHref={nextLessonHref}
            nextLessonTitle={nextLessonTitle}
            assessmentHref={assessmentHref}
          />
        ) : activeLesson.videoUrl ? (
          <VideoLessonPlayer
            key={activeLesson.id}
            lessonId={activeLesson.id}
            videoUrl={activeLesson.videoUrl}
            title={ar ? activeLesson.titleAr : activeLesson.titleFr}
            initialSeconds={activeProgress?.resumeSeconds ?? 0}
            initialWatchedSeconds={watchedSeconds}
            initiallyCompleted={activeProgress?.completed ?? false}
            locale={locale}
            checkpoints={checkpoints}
            chapters={learningData?.chapters ?? []}
            nextLessonHref={nextLessonHref}
            nextLessonTitle={nextLessonTitle}
            previousLessonHref={previousLessonHref}
            assessmentHref={assessmentHref}
            transcript={learningData?.transcript}
            practiceHref={hasPractice ? "#validation-quiz" : undefined}
            hideMetaBar={true}
          />
        ) : null
      }
      recallPanel={
        hasRecall && learningData ? (
          <LessonRecall
            key={`recall-${activeLesson.id}`}
            cards={learningData.flashcards}
            locale={locale}
            hasPractice={Boolean(hasPractice)}
          />
        ) : null
      }
      quizPanel={
        hasPractice && learningData ? (
          <section className="lesson-practice-section" id="validation-quiz" tabIndex={-1} aria-labelledby="course-validation-quiz-title">
            <header>
              <h2 id="course-validation-quiz-title">{ar ? "تدرّب بعد الفيديو" : en ? "Practice after the video" : "S’exercer après la vidéo"}</h2>
              <p>{ar ? "أجب عن الأسئلة وراجع تفسير الإجابات قبل المتابعة. يمكنك إعادة التدريب." : en ? "Answer the questions and read the explanations before moving on. You can try again." : "Répondez aux questions et lisez les explications avant de continuer. Vous pouvez recommencer."}</p>
            </header>
            <LessonValidationQuiz
              key={activeLesson.id}
              lessonId={activeLesson.id}
              questions={learningData.quizQuestions}
              bestAttempt={learningData.bestQuizAttempt}
              locale={locale}
              nextLessonHref={nextLessonHref}
              nextLessonTitle={nextLessonTitle}
              nextLessonDurationMinutes={nextLessonDurationMinutes}
              nextLessonThumbnail={nextLesson && data.course.coverImage ? data.course.coverImage : undefined}
              assessmentHref={assessmentHref}
            />
          </section>
        ) : null
      }
      placeholderPanel={
        <LessonDocumentStage
          locale={locale}
          lessonTitle={ar ? activeLesson.titleAr : activeLesson.titleFr}
          documentUrl={activeLesson.documentUrl}
          description={ar ? activeLesson.descriptionAr : activeLesson.descriptionFr}
        />
      }
    >
      {courseDone ? (
        <div className="course-completed-success-banner course-outcome" role="status">
          <Check size={18} aria-hidden="true" />
          <strong>{ar ? "أتممت الدورة بنجاح" : en ? "Course completed" : "Formation terminée"}</strong>
          <Link className="course-btn-primary" href={`/${locale}/dashboard/certificats`}>
            {ar ? "عرض شهاداتي" : en ? "My certificates" : "Voir mes certificats"}
          </Link>
        </div>
      ) : allLessonsDone && finalAssessments.length > 0 ? (
        <div className="course-mandatory-quiz-banner course-outcome" role="status">
          <Check size={18} aria-hidden="true" />
          <strong>{ar ? "أتممت جميع الدروس" : en ? "All lessons completed" : "Toutes les leçons sont terminées"}</strong>
          {assessmentHref ? (
            <Link href={assessmentHref} className="course-btn-primary">
              {ar ? "بدء التقييم النهائي" : en ? "Final assessment" : "Passer l’évaluation finale"}
            </Link>
          ) : <a href="#assessments">{c.assessments}</a>}
        </div>
      ) : null}
      {sections}
    </LessonStageWorkspace>
  ) : (
    <>
      <div className="course-room-placeholder">
        <BookOpen size={36} strokeWidth={1.5} aria-hidden="true" />
        <h1>{ar ? "لا توجد دروس متاحة حاليًا." : "Aucune leçon disponible pour le moment."}</h1>
        <Link className="course-btn-primary" href={`/${locale}/dashboard/formations`}>{c.back}</Link>
      </div>
      {sections}
    </>
  );
}
