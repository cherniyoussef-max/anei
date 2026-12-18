import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CourseDiscussion } from "@/components/learning/CourseDiscussion";
import { StreamLessonPlayer } from "@/components/learning/StreamLessonPlayer";
import { VideoLessonPlayer } from "@/components/learning/VideoLessonPlayer";
import { YoutubeLessonPlayer } from "@/components/learning/YoutubeLessonPlayer";
import { MarkLessonCompleteButton } from "@/components/learning/MarkLessonCompleteButton";
import { AutismLessonInteractiveContent } from "@/components/learning/AutismLessonInteractiveContent";
import {
  ArrowLeft,
  PlayCircle,
  Check,
  BookOpen,
  Download,
  Award,
} from "lucide-react";
import { courses as courseTranslations } from "@/lib/data";
import { getFirstName } from "@/lib/formatters";
import { isLocale } from "@/lib/i18n";
import { requireUser } from "@/server/auth/session";
import { getLearningCourse } from "@/server/queries/account";
import { getCourseDiscussion } from "@/server/services/course-discussion";
import { getCheckpointsForLearner } from "@/server/services/video-checkpoints";
import { getLessonLearningData } from "@/server/queries/learning-experience";
import { LessonRecall } from "@/components/learning/LessonRecall";
import { LessonTranscriptViewer } from "@/components/learning/LessonTranscriptViewer";
import { LessonTakeawaysSection } from "@/components/learning/LessonTakeawaysSection";
import { LessonNotesDrawer } from "@/components/learning/LessonNotesDrawer";
import { LessonPracticeAction } from "@/components/learning/LessonPracticeAction";
import { LessonStageWorkspace } from "@/components/learning/LessonStageWorkspace";
import { LessonValidationQuiz } from "@/components/learning/LessonValidationQuiz";
import { LessonDocumentStage } from "@/components/learning/LessonDocumentStage";
import { CourseRoomShell, CourseSyllabusToggleButton } from "@/components/learning/CourseRoomShell";
import { ShellBreadcrumbTitle } from "@/components/shell/AppBreadcrumbs";
import type { Locale } from "@/types";
import "./course-room.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

const labels = {
  en: {
    back: "My courses",
    room: "Course room",
    overview: "Overview",
    programme: "Course outline",
    lessons: "Lessons",
    questions: "Questions & Answers",
    continue: "Continue learning",
    completed: "completed",
    progress: "Course progress",
    about: "About this course",
    aboutBody: "Follow your learning programme, master each skill, and ask questions to the community.",
    programmeTitle: "Course outline",
    lesson: "Lesson",
    extra: "Additional lessons",
    document: "Course resources & attachments",
    textLesson: "Document lesson",
    previous: "Previous",
    next: "Next",
    end: "End of course",
    assessments: "Assessments",
    best: "Best score",
    passed: "Passed",
    failed: "Not passed",
    attempts: "attempt(s) remaining",
    noAttempts: "No attempts remaining",
    retry: "Try again",
    startQuiz: "Start assessment",
    hours: "hours",
    trainer: "Instructor",
  },
  fr: {
    back: "Mes formations",
    room: "Espace de formation",
    overview: "Vue d’ensemble",
    programme: "Programme",
    lessons: "Leçons",
    questions: "Questions et réponses",
    continue: "Continuer la formation",
    completed: "terminé",
    progress: "Progression du parcours",
    about: "À propos de ce parcours",
    aboutBody: "Retrouvez ici le programme, vos leçons et un espace d'échange pratique pour progresser efficacement.",
    programmeTitle: "Programme de la formation",
    lesson: "Leçon",
    extra: "Leçons complémentaires",
    document: "Ressource & document associé",
    textLesson: "Leçon documentaire",
    previous: "Précédent",
    next: "Suivant",
    end: "Fin du parcours",
    assessments: "Évaluations",
    best: "Meilleur score",
    passed: "Réussi",
    failed: "Non réussi",
    attempts: "tentative(s) restante(s)",
    noAttempts: "Plus de tentative disponible",
    retry: "Retenter",
    startQuiz: "Commencer l’évaluation",
    hours: "heures",
    trainer: "Formateur",
  },
  ar: {
    back: "دوراتي",
    room: "مساحة الدورة",
    overview: "نظرة عامة",
    programme: "البرنامج",
    lessons: "الدروس",
    questions: "الأسئلة والإجابات",
    continue: "متابعة التعلم",
    completed: "مكتمل",
    progress: "تقدم الدورة",
    about: "عن هذه الدورة",
    aboutBody: "تابع البرنامج والدروس واطرح أسئلتك العملية من مساحة واحدة تساعدك على التقدم بوضوح.",
    programmeTitle: "منهاج الدورة",
    lesson: "الدرس",
    extra: "دروس إضافية",
    document: "الموارد والوثيقة المرفقة",
    textLesson: "درس وثائقي",
    previous: "السابق",
    next: "التالي",
    end: "نهاية الدورة",
    assessments: "التقييمات",
    best: "أفضل نتيجة",
    passed: "ناجح",
    failed: "غير ناجح",
    attempts: "محاولات متبقية",
    noAttempts: "لا توجد محاولات متبقية",
    retry: "إعادة المحاولة",
    startQuiz: "بدء التقييم",
    hours: "ساعات",
    trainer: "المكوّن",
  },
} as const;

export default async function CourseRoomPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<{ lesson?: string; mode?: string }>;
}) {
  const { locale, slug } = await params;
  const { lesson: requestedLessonId, mode } = await searchParams;
  const focused = mode === "focus";
  if (!isLocale(locale)) notFound();
  const session = await requireUser(locale);
  const data = await getLearningCourse(session.user.id, slug);
  if (!data) {
    const courseExists = courseTranslations.some((item) => item.slug === slug);
    if (courseExists) {
      redirect(`/${locale}/formations/${slug}`);
    }
    redirect(`/${locale}/dashboard/formations`);
  }
  const discussion = (await getCourseDiscussion(session.user.id, data.course.id)) ?? [];

  const c = labels[locale];
  const ar = locale === "ar";
  const en = locale === "en";
  const translated = courseTranslations.find((item) => item.slug === data.course.slug);
  const title = ar ? data.course.titleAr : en ? translated?.title.en ?? data.course.titleFr : data.course.titleFr;
  const description = ar ? data.course.descriptionAr : en ? translated?.description.en ?? data.course.descriptionFr : data.course.descriptionFr;
  const progress = new Map(data.progress.map((item) => [item.lessonId, item] as const));
  const modules = data.modules
    .map((courseModule) => ({
      module: courseModule,
      lessons: data.lessons.filter((lesson) => lesson.moduleId === courseModule.id),
    }))
    .filter((group) => group.lessons.length > 0);
  const ungrouped = data.lessons.filter(
    (lesson) => !lesson.moduleId || !data.modules.some((courseModule) => courseModule.id === lesson.moduleId)
  );
  const groups = [...modules, ...(ungrouped.length ? [{ module: null, lessons: ungrouped }] : [])];
  const orderedLessons = groups.flatMap(group => group.lessons);
  const firstIncomplete = orderedLessons.find(lesson => !progress.get(lesson.id)?.completed) ?? orderedLessons[0];
  const activeLesson = orderedLessons.find(lesson => lesson.id === requestedLessonId) ?? firstIncomplete;
  const courseUrl = `/${locale}/apprendre/${slug}`;
  const lessonUrl = (lessonId: string, focus: boolean) => `${courseUrl}?lesson=${lessonId}${focus ? "&mode=focus" : ""}`;
  // Redirect only when an explicit ?lesson= query param is invalid/missing from this course;
  // when omitted, LessonStageWorkspace preserves window.location.hash while syncing ?lesson= client-side.
  if (activeLesson && requestedLessonId && requestedLessonId !== activeLesson.id) {
    redirect(lessonUrl(activeLesson.id, focused));
  }
  const activeLessonIndex = activeLesson ? orderedLessons.findIndex((lesson) => lesson.id === activeLesson.id) : -1;
  const previousLesson = activeLessonIndex > 0 ? orderedLessons[activeLessonIndex - 1] : null;
  const nextLesson =
    activeLessonIndex >= 0 && activeLessonIndex < orderedLessons.length - 1 ? orderedLessons[activeLessonIndex + 1] : null;
  const activeGroup = activeLesson
    ? groups.find((group) => group.lessons.some((lesson) => lesson.id === activeLesson.id))
    : null;
  const activeGroupIndex = activeGroup ? groups.indexOf(activeGroup) : -1;
  const shortModuleTag = activeGroup?.module
    ? `${ar ? "الوحدة" : "Module"} ${activeGroupIndex + 1} · ${c.lesson} ${activeLessonIndex + 1}/${data.lessons.length}`
    : `${c.lesson} ${activeLessonIndex + 1}/${data.lessons.length}`;
  const activeProgress = activeLesson ? progress.get(activeLesson.id) : null;
  const lessonHref = (lessonId: string) => `${lessonUrl(lessonId, focused)}#lessons`;
  const finalAssessments = data.assessments.filter(({ assessment }) => assessment.moduleId === null);
  const firstAssessment = (finalAssessments.find(({ bestAttempt }) => !bestAttempt?.passed) ?? finalAssessments[0])?.assessment;
  const assessmentHref = firstAssessment ? `/${locale}/apprendre/${slug}/quiz/${firstAssessment.id}` : undefined;
  const isNativeVideoLesson = Boolean(
    activeLesson &&
      !(activeLesson.mediaProvider === "youtube" && activeLesson.mediaRef) &&
      !(activeLesson.mediaProvider === "cloudflare_stream" && activeLesson.mediaRef) &&
      activeLesson.videoUrl
  );
  const checkpoints =
    isNativeVideoLesson && activeLesson && data.enrollment?.id
      ? await getCheckpointsForLearner(activeLesson.id, data.enrollment.id)
      : [];
  const learningData = activeLesson
    ? await getLessonLearningData(activeLesson.id, session.user.id, locale)
    : null;
  const hasPractice = Boolean(learningData?.quizQuestions.length);
  const hasRecall = Boolean(learningData?.flashcards.length);
  const objectives = (ar ? data.course.objectives?.ar : data.course.objectives?.fr) ?? [];
  const hasVideo = Boolean(activeLesson?.videoUrl || activeLesson?.mediaRef);
  const completedLessonsCount = data.lessons.filter((l) => progress.get(l.id)?.completed).length;
  const progressPercent = data.enrollment?.progressPercent ?? 0;
  const allLessonsDone = data.lessons.length > 0 && completedLessonsCount === data.lessons.length;
  const hasPublishedAssessments = finalAssessments.length > 0;
  const hasPassedAllAssessments = hasPublishedAssessments && finalAssessments.every((a) => a.bestAttempt?.passed);
  const pendingMandatoryQuiz = allLessonsDone && hasPublishedAssessments && !hasPassedAllAssessments;
  return (
    <CourseRoomShell locale={locale} courseTitle={title} initialFocusMode={focused}>
      <ShellBreadcrumbTitle title={title} />
      {/* 1. COURSERA MINIMAL TOP BAR */}
      <header className="course-top-strip" id="overview-bar">
        <div className="course-top-strip-left">
          <Link className="course-top-back-btn" href={`/${locale}/dashboard/formations`}>
            <ArrowLeft size={16} className="rtl:-scale-x-100" />
            <span>{c.back}</span>
          </Link>
          <span className="course-top-sep" aria-hidden="true">/</span>
          <span className="course-top-course-title" title={title}>
            {title}
          </span>
        </div>
        <div className="course-top-strip-right">
          <CourseSyllabusToggleButton locale={locale} />
          <div className="course-top-progress-info">
            <span className="course-top-progress-text">
              {c.lesson} <span dir="ltr">{activeLessonIndex + 1}/{data.lessons.length}</span> • <span dir="ltr">{progressPercent}%</span><span className="hidden sm:inline"> {c.completed}</span>
            </span>
            <div className="course-top-progress-bar" role="progressbar" aria-valuenow={progressPercent} aria-valuemin={0} aria-valuemax={100} aria-label={`${c.progress}: ${progressPercent}%`}>
              <div
                className="course-top-progress-fill"
                style={{ width: `${Math.min(100, Math.max(0, progressPercent))}%` }}
              />
            </div>
          </div>
        </div>
      </header>

      {/* 2. MAIN 2-COLUMN LEARNING WORKSPACE */}
      <div className="course-workspace-grid">
        {/* MAIN STAGE (72%) */}
        <main className="course-main-stage" id="lessons">
          {/* MANDATORY QUIZ CALL-TO-ACTION BANNER */}
          {pendingMandatoryQuiz && firstAssessment && !hasPractice && (
            <div
              className="course-mandatory-quiz-banner"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                padding: "16px 20px",
                background: "#eff6ff",
                border: "1.5px solid #bfdbfe",
                borderRadius: 10,
                marginBottom: 20,
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <div style={{ background: "var(--brand-primary)", color: "#fff", padding: 8, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Award size={20} />
                </div>
                <div>
                  <strong style={{ display: "block", color: "#1e3a8a", fontSize: 14 }}>
                    {ar ? "التقييم النهائي الإلزامي لإتمام الدورة" : "Évaluation finale obligatoire du parcours"}
                  </strong>
                  <p style={{ margin: 0, color: "#1e40af", fontSize: 13 }}>
                    {ar
                      ? "تهانينا على إتمام جميع الدروس! اجتز هذا الاختبار لتأكيد نتيجتك واستلام شهادتك الرسمية ANEI."
                      : "Félicitations pour avoir suivi toutes les leçons ! Validez ce quiz pour finaliser votre parcours et débloquer votre certificat officiel ANEI."}
                  </p>
                </div>
              </div>
              <Link
                href={`/${locale}/apprendre/${slug}/quiz/${firstAssessment.id}`}
                className="course-btn-primary"
                style={{ padding: "10px 18px", fontSize: 13, fontWeight: 700, whiteSpace: "nowrap" }}
              >
                {ar ? "بدء الاختبار الإلزامي الآن" : "Passer le quiz obligatoire"}
              </Link>
            </div>
          )}

          {allLessonsDone && (!hasPublishedAssessments || hasPassedAllAssessments) && data.enrollment?.status === "completed" && (
            <div
              className="course-completed-success-banner"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                padding: "14px 18px",
                background: "#ecfdf5",
                border: "1px solid #a7f3d0",
                borderRadius: 10,
                marginBottom: 20,
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Check size={18} className="text-emerald-700" strokeWidth={2.5} />
                <span style={{ fontSize: 13, fontWeight: 600, color: "#065f46" }}>
                  {ar
                    ? "تهانينا! لقد أتممت هذه الدورة واجتزت التقييم بنجاح. شهادتك الرسمية جاهزة."
                    : "Félicitations ! Vous avez validé cette formation avec succès. Votre certificat officiel est disponible."}
                </span>
              </div>
              <Link
                href={`/${locale}/dashboard/certificats`}
                className="course-btn-primary"
                style={{ padding: "8px 16px", fontSize: 12, background: "#059669" }}
              >
                {ar ? "عرض الشهادة" : "Voir mon certificat"}
              </Link>
            </div>
          )}

          {activeLesson ? (
            <article className="course-player-card">
              <LessonStageWorkspace
                key={`stage-${activeLesson.id}`}
                lessonId={activeLesson.id}
                locale={locale}
                moduleTag={`${
                  activeGroup?.module
                    ? ar
                      ? activeGroup.module.titleAr
                      : activeGroup.module.titleFr
                    : c.programme
                } · ${c.lesson} ${activeLessonIndex + 1}/${data.lessons.length}`}
                shortModuleTag={shortModuleTag}
                durationMinutes={activeLesson.durationSeconds > 0 ? Math.ceil(activeLesson.durationSeconds / 60) : 0}
                lessonTitle={ar ? activeLesson.titleAr : activeLesson.titleFr}
                focusHref={lessonUrl(activeLesson.id, !focused)}
                focused={focused}
                hasVideo={hasVideo}
                hasRecall={hasRecall}
                hasPractice={hasPractice}
                hasTranscript={Boolean(learningData?.transcript)}
                recallCount={learningData?.flashcards.length ?? 0}
                quizCount={learningData?.quizQuestions.length ?? 0}
                nextLessonHref={nextLesson ? lessonHref(nextLesson.id) : undefined}
                nextLessonTitle={nextLesson ? (ar ? nextLesson.titleAr : nextLesson.titleFr) : undefined}
                nextLessonDurationMinutes={
                  nextLesson && nextLesson.durationSeconds > 0
                    ? Math.max(1, Math.round(nextLesson.durationSeconds / 60))
                    : undefined
                }
                nextLessonThumbnail={nextLesson && data.course.coverImage ? data.course.coverImage : undefined}
                previousLessonHref={previousLesson ? lessonHref(previousLesson.id) : undefined}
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
                      nextLessonHref={nextLesson ? lessonHref(nextLesson.id) : undefined}
                      nextLessonTitle={nextLesson ? (ar ? nextLesson.titleAr : nextLesson.titleFr) : undefined}
                      assessmentHref={assessmentHref}
                    />
                  ) : activeLesson.mediaProvider === "cloudflare_stream" && activeLesson.mediaRef ? (
                    <StreamLessonPlayer
                      key={activeLesson.id}
                      lessonId={activeLesson.id}
                      title={ar ? activeLesson.titleAr : activeLesson.titleFr}
                      locale={locale}
                      initialSeconds={activeProgress?.resumeSeconds ?? 0}
                      initialWatchedSeconds={
                        activeProgress?.completed
                          ? activeProgress.watchedSeconds
                          : Math.floor((activeProgress?.watchedBudgetMs ?? 0) / 1000)
                      }
                      initiallyCompleted={activeProgress?.completed ?? false}
                      transcript={learningData?.transcript}
                      nextLessonHref={nextLesson ? lessonHref(nextLesson.id) : undefined}
                      nextLessonTitle={nextLesson ? (ar ? nextLesson.titleAr : nextLesson.titleFr) : undefined}
                      assessmentHref={assessmentHref}
                    />
                  ) : activeLesson.videoUrl ? (
                    <VideoLessonPlayer
                      key={activeLesson.id}
                      lessonId={activeLesson.id}
                      videoUrl={activeLesson.videoUrl}
                      title={ar ? activeLesson.titleAr : activeLesson.titleFr}
                      initialSeconds={activeProgress?.resumeSeconds ?? 0}
                      initialWatchedSeconds={
                        activeProgress?.completed
                          ? activeProgress.watchedSeconds
                          : Math.floor((activeProgress?.watchedBudgetMs ?? 0) / 1000)
                      }
                      initiallyCompleted={activeProgress?.completed ?? false}
                      locale={locale}
                      checkpoints={checkpoints}
                      chapters={learningData?.chapters ?? []}
                      nextLessonHref={nextLesson ? lessonHref(nextLesson.id) : undefined}
                      nextLessonTitle={nextLesson ? (ar ? nextLesson.titleAr : nextLesson.titleFr) : undefined}
                      previousLessonHref={previousLesson ? lessonHref(previousLesson.id) : undefined}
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
                        nextLessonHref={nextLesson ? lessonHref(nextLesson.id) : undefined}
                        nextLessonTitle={nextLesson ? (ar ? nextLesson.titleAr : nextLesson.titleFr) : undefined}
                        nextLessonDurationMinutes={
                          nextLesson && nextLesson.durationSeconds > 0
                            ? Math.max(1, Math.round(nextLesson.durationSeconds / 60))
                            : undefined
                        }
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
              />

              {learningData?.transcript && (
                <details id="transcript" className="lesson-transcript-disclosure" open>
                  <summary>{ar ? "النص المزامن" : en ? "Transcript" : "Transcription synchronisée"}{ar && learningData.transcript.language === "fr" ? " · Français" : ""}</summary>
                  <LessonTranscriptViewer
                    key={activeLesson.id}
                    cues={learningData.transcript.cues}
                    language={learningData.transcript.language}
                    canSeek={isNativeVideoLesson || activeLesson.mediaProvider === "cloudflare_stream"}
                    locale={locale}
                    lessonTitle={ar ? activeLesson.titleAr : activeLesson.titleFr}
                  />
                </details>
              )}

              <div className="course-lesson-header">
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

                {activeLesson.videoUrl && activeLesson.documentUrl ? (
                  <div className="course-lesson-attachment">
                    <a className="course-btn-document" href={activeLesson.documentUrl} target="_blank" rel="noreferrer">
                      <Download size={15} />
                      <span>{c.document}</span>
                    </a>
                  </div>
                ) : null}
              </div>
            </article>
          ) : (
            <div className="course-room-placeholder">
              <BookOpen size={36} strokeWidth={1.5} className="text-[var(--brand-primary)]" />
              <span>{c.textLesson}</span>
            </div>
          )}

          {/* TABS NAVIGATION (Required by tests: navigation named "Sections de la formation") */}
          <nav
            className="course-room-tabs"
            aria-label={ar ? "أقسام الدورة" : en ? "Course sections" : "Sections de la formation"}
          >
            <a href="#overview">{c.overview}</a>
            <a href="#programme" className="course-tab-mobile-only">{c.programme}</a>
            {learningData && learningData.takeaways.length > 0 && (
              <a href="#takeaways">
                {ar ? "النقاط الأساسية" : en ? "Key takeaways" : "L'essentiel"}
              </a>
            )}
            {learningData && learningData.transcript && (
              <a href="#transcript">
                {ar ? "التفريغ النصي" : en ? "Transcript" : "Transcription"}
              </a>
            )}
            {learningData && (
              <a href="#notes">
                {ar ? "ملاحظاتي" : en ? "My notes" : "Mes notes"}
                {learningData.notes.length > 0 ? ` (${learningData.notes.length})` : ""}
              </a>
            )}
            {learningData && learningData.practiceAction && (
              <a href="#practice">
                {ar ? "التطبيق الصفي" : en ? "Classroom practice" : "Mise en pratique"}
              </a>
            )}
            {learningData && learningData.quizQuestions.length > 0 && (
              <a href="#validation-quiz">
                {ar ? "اختبار التثبيت" : en ? "Knowledge check" : "Vérification des acquis"}
              </a>
            )}
            <a href="#questions">{c.questions}</a>
            {data.assessments.length ? <a href="#assessments">{c.assessments}</a> : null}
          </nav>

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
                  <span dir="ltr">{Math.max(1, Math.round(data.course.durationMinutes / 60))}</span>{" "}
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

          {/* Keep timestamped notes available in DOM; hidden via CSS in Focus mode. */}
          {learningData && (
            <section
              className="course-section-card"
              id="notes"
              aria-labelledby="course-notes-title"
            >
              <div className="course-overview-header" style={{ marginBottom: 16 }}>
                <h2 id="course-notes-title">
                  {ar ? "ملاحظاتي الشخصية والتطبيقية" : "Mes notes personnelles & Réflexions"}
                </h2>
                <p>
                  {ar
                    ? "سجل أفكارك وتطبيقاتك لصفك مع ربطها بتوقيت الفيديو (اضغط N أثناء المشاهدة)."
                    : "Consignez vos observations et stratégies pour votre classe, indexées sur le chrono de la vidéo."}
                </p>
              </div>
              <LessonNotesDrawer
                lessonId={activeLesson?.id ?? ""}
                initialNotes={learningData.notes}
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

          {/* TAB SECTION: QUESTIONS & DISCUSSION */}
          <section id="questions">
            <CourseDiscussion
              courseId={data.course.id}
              locale={locale}
              items={discussion.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() }))}
              currentUserFirstName={getFirstName(session.user.name, "ANEI")}
            />
          </section>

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
                            : attemptsLeft > 0
                            ? `${attemptsLeft} ${c.attempts}`
                            : c.noAttempts}
                        </small>
                      </div>
                      {attemptsLeft > 0 ? (
                        <Link
                          className="course-btn-primary"
                          href={`/${locale}/apprendre/${slug}/quiz/${assessment.id}`}
                        >
                          {bestAttempt ? c.retry : c.startQuiz}
                        </Link>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </section>
          ) : null}
        </main>

        {/* SIDEBAR SYLLABUS DRAWER (collapsible on desktop via data-syllabus-toggle, hidden in Focus mode) */}
        <aside className="course-syllabus-drawer" id="programme" aria-labelledby="course-programme-title">
          <header className="course-syllabus-header">
            <div>
              <h2 id="course-programme-title">{c.programmeTitle}</h2>
              <small>
                <span dir="ltr">{completedLessonsCount}/{data.lessons.length}</span> {c.completed}
              </small>
            </div>
            <div className="course-syllabus-pill" dir="ltr">
              {progressPercent}%
            </div>
          </header>

          <div className="course-syllabus-modules">
            {groups.map((group) => (
              <div key={group.module?.id ?? "ungrouped"} className="course-syllabus-group">
                <h3 className="course-syllabus-group-title">
                  {group.module ? (ar ? group.module.titleAr : group.module.titleFr) : c.extra}
                </h3>
                <div className="course-syllabus-group-items">
                  {group.lessons.map((lesson) => {
                    const item = progress.get(lesson.id);
                    const current = activeLesson?.id === lesson.id;
                    const isComplete = item?.completed;
                    const lessonItemTitle = ar ? lesson.titleAr : lesson.titleFr;
                    return (
                      <Link
                        href={lessonHref(lesson.id)}
                        key={lesson.id}
                        title={lessonItemTitle}
                        className={`course-syllabus-item ${isComplete ? "is-complete" : ""} ${current ? "is-current" : ""}`}
                        aria-current={current ? "true" : undefined}
                      >
                        <span className="course-syllabus-item-status">
                          {isComplete ? (
                            <Check size={13} strokeWidth={2.5} />
                          ) : current ? (
                            <PlayCircle size={14} className="text-[var(--brand-primary)]" />
                          ) : (
                            lesson.position
                          )}
                        </span>
                        <div className="course-syllabus-item-copy">
                          <strong className="course-syllabus-item-title">{lessonItemTitle}</strong>
                          <span className="course-syllabus-item-meta">
                            <span dir="ltr">{Math.max(1, Math.round(lesson.durationSeconds / 60))}</span>{" "}
                            {ar ? "د" : "min"}
                          </span>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}

            {data.assessments.length ? (
              <div className="course-syllabus-group border-t border-[#E2E8F0] pt-3">
                <h3 className="course-syllabus-group-title flex items-center gap-1.5 text-[var(--brand-primary)]">
                  <Award size={14} />
                  <span>{c.assessments}</span>
                </h3>
                <div className="course-syllabus-group-items">
                  {data.assessments.map(({ assessment, attemptCount, bestAttempt }) => {
                    const attemptsLeft = assessment.maxAttempts - attemptCount;
                    const assessmentTitle = ar ? assessment.titleAr : assessment.titleFr;
                    return (
                      <Link
                        key={assessment.id}
                        href={`/${locale}/apprendre/${slug}/quiz/${assessment.id}`}
                        title={assessmentTitle}
                        className="course-syllabus-item is-assessment"
                      >
                        <span className="course-syllabus-item-status is-quiz">
                          <Award size={13} />
                        </span>
                        <div className="course-syllabus-item-copy">
                          <strong className="course-syllabus-item-title">{assessmentTitle}</strong>
                          <span className="course-syllabus-item-meta">
                            {bestAttempt ? (
                              <span dir="ltr">{bestAttempt.percentage}%</span>
                            ) : (
                              <>
                                <span dir="ltr">{attemptsLeft}</span> {c.attempts}
                              </>
                            )}
                          </span>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </aside>
      </div>
    </CourseRoomShell>
  );
}
