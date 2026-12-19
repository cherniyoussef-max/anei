import { Suspense } from "react";
import { and, eq, inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, PlayCircle, LockKeyhole, Check, Award } from "lucide-react";
import { db } from "@/server/db";
import { learningAttempt } from "@/server/db/schema";
import { CourseOutline, CourseRoomShell, CourseSyllabusToggleButton, OutlineLinkPending } from "@/components/learning/CourseRoomShell";
import { ShellBreadcrumbTitle } from "@/components/shell/AppBreadcrumbs";
import { courses as courseTranslations } from "@/lib/data";
import { getFirstName } from "@/lib/formatters";
import { isLocale } from "@/lib/i18n";
import { requireUser } from "@/server/auth/session";
import { getLearningCourse } from "@/server/queries/account";
import { getLessonLearningData } from "@/server/queries/learning-experience";
import { getCourseDiscussion } from "@/server/services/course-discussion";
import { getCheckpointsForLearner } from "@/server/services/video-checkpoints";
import { courseRoomLabels as labels } from "./course-room-labels";
import { groupOutline, lessonCountLabel, lessonMediaKind, lessonProgressSummary, nextLessonAfter } from "./course-navigation";
import { LessonStage } from "./lesson-stage";
import { LessonStageSkeleton } from "./stage-skeleton";
import "./course-room.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function CourseRoomPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<{ lesson?: string; mode?: string }>;
}) {
  const [{ locale, slug }, { lesson: requestedLessonId, mode }] = await Promise.all([params, searchParams]);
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


  const c = labels[locale];
  const ar = locale === "ar";
  const en = locale === "en";
  const translated = courseTranslations.find((item) => item.slug === data.course.slug);
  const title = ar ? data.course.titleAr : en ? translated?.title.en ?? data.course.titleFr : data.course.titleFr;
  const description = ar ? data.course.descriptionAr : en ? translated?.description.en ?? data.course.descriptionFr : data.course.descriptionFr;
  const progress = new Map(data.progress.map((item) => [item.lessonId, item] as const));
  const completed = new Set(data.progress.filter(item => item.completed).map(item => item.lessonId));
  const groups = groupOutline(data.modules, data.lessons);
  const orderedLessons = groups.flatMap(group => group.lessons);
  const firstIncomplete = orderedLessons.find(lesson => !completed.has(lesson.id)) ?? orderedLessons[0];
  const activeLesson = orderedLessons.find(lesson => lesson.id === requestedLessonId) ?? firstIncomplete;
  const courseUrl = `/${locale}/apprendre/${slug}`;
  const lessonUrl = (lessonId: string, focus: boolean) => `${courseUrl}?lesson=${encodeURIComponent(lessonId)}${focus ? "&mode=focus" : ""}`;
  // Redirect only when an explicit ?lesson= query param is invalid/missing from this course;
  // when omitted, LessonStageWorkspace preserves window.location.hash while syncing ?lesson= client-side.
  if (activeLesson && requestedLessonId && requestedLessonId !== activeLesson.id) {
    redirect(lessonUrl(activeLesson.id, focused));
  }

  // Start every per-lesson request now. The outline renders as soon as the small
  // attempts query returns; the stage awaits the rest inside its Suspense boundary.
  const media = activeLesson ? lessonMediaKind(activeLesson) : "none";
  const pending = Promise.all([
    getCourseDiscussion(session.user.id, data.course.id),
    media === "native" && activeLesson ? getCheckpointsForLearner(activeLesson.id, data.enrollment.id) : [],
    activeLesson ? getLessonLearningData(activeLesson.id, session.user.id, locale) : null,
  ]);
  // Mark as handled in case the attempts query below throws first; the stage still awaits the original.
  pending.catch(() => undefined);
  const exhaustedIds = data.assessments
    .filter(({ assessment, attemptCount }) => attemptCount >= assessment.maxAttempts)
    .map(({ assessment }) => assessment.id);
  const openAttempts = exhaustedIds.length ? await db.select({ id: learningAttempt.assessmentId }).from(learningAttempt).where(and(
    eq(learningAttempt.userId, session.user.id),
    inArray(learningAttempt.assessmentId, exhaustedIds),
    eq(learningAttempt.status, "IN_PROGRESS"),
  )) : [];
  // An exhausted assessment stays reachable while its last attempt is still open.
  const locked = new Set(exhaustedIds);
  for (const attempt of openAttempts) locked.delete(attempt.id);

  const activeLessonIndex = activeLesson ? orderedLessons.findIndex((lesson) => lesson.id === activeLesson.id) : -1;
  const previousLesson = activeLessonIndex > 0 ? orderedLessons[activeLessonIndex - 1] : undefined;
  const nextLesson = nextLessonAfter(orderedLessons, activeLessonIndex, completed);
  const activeGroupIndex = activeLesson
    ? groups.findIndex((group) => group.lessons.some((lesson) => lesson.id === activeLesson.id))
    : -1;
  const activeGroup = groups[activeGroupIndex];
  const lessonPosition = `${c.lesson} ${activeLessonIndex + 1}/${orderedLessons.length}`;
  const moduleTag = `${activeGroup?.module ? (ar ? activeGroup.module.titleAr : activeGroup.module.titleFr) : c.programme} · ${lessonPosition}`;
  const shortModuleTag = activeGroup?.module
    ? `${ar ? "الوحدة" : "Module"} ${activeGroupIndex + 1} · ${lessonPosition}`
    : lessonPosition;
  const lessonHref = (lessonId: string) => `${lessonUrl(lessonId, focused)}#lessons`;
  // Fully prefetch the lessons a learner is most likely to open next; other rows prefetch the shell only.
  const warmLessons = new Set([previousLesson?.id, nextLesson?.id]);
  const finalAssessments = data.assessments.filter(({ assessment }) => assessment.moduleId === null);
  const firstAssessment = finalAssessments.find(({ assessment, bestAttempt }) =>
    !bestAttempt?.passed && !locked.has(assessment.id)
  )?.assessment;
  const assessmentHref = firstAssessment ? `${courseUrl}/quiz/${firstAssessment.id}` : undefined;
  const { done: completedLessonsCount, total } = lessonProgressSummary(orderedLessons, completed);
  const lessonCount = lessonCountLabel(locale, completedLessonsCount, total);
  const progressPercent = Math.min(100, Math.max(0, data.enrollment.progressPercent ?? 0));
  const allLessonsDone = total > 0 && completedLessonsCount === total;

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
              {lessonCount} · <bdi dir="ltr">{progressPercent}%</bdi>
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
          <Suspense key={activeLesson?.id ?? "empty"} fallback={<LessonStageSkeleton label={ar ? "جارٍ تحميل الدرس" : "Chargement de la leçon"} />}>
            <LessonStage
              locale={locale}
              slug={slug}
              data={data}
              description={description}
              learnerFirstName={getFirstName(session.user.name, "ANEI")}
              activeLesson={activeLesson}
              moduleTag={moduleTag}
              shortModuleTag={shortModuleTag}
              previousLesson={previousLesson}
              nextLesson={nextLesson}
              focused={focused}
              focusHref={activeLesson ? lessonUrl(activeLesson.id, !focused) : undefined}
              lessonHref={lessonHref}
              assessmentHref={assessmentHref}
              locked={locked}
              progressPercent={progressPercent}
              allLessonsDone={allLessonsDone}
              pending={pending}
            />
          </Suspense>
        </main>

        {/* SIDEBAR SYLLABUS DRAWER (collapsible on desktop via data-syllabus-toggle, hidden in Focus mode) */}
        <CourseOutline lessonId={activeLesson?.id}>
          <header className="course-syllabus-header">
            <div>
              <h2 id="course-programme-title">{c.programmeTitle}</h2>
              <small>
                {lessonCount}
              </small>
            </div>
            <div className="course-syllabus-pill" dir="ltr">
              {progressPercent}%
            </div>
          </header>

          <div className="course-syllabus-modules">
            {groups.map((group) => {
              const summary = lessonProgressSummary(group.lessons, completed);
              return (
                <div key={group.module?.id ?? "ungrouped"} className="course-syllabus-group">
                  <h3 className="course-syllabus-group-title">
                    <span>{group.module ? (ar ? group.module.titleAr : group.module.titleFr) : groups.length === 1 ? c.lessons : c.extra}</span>
                    <bdi dir="ltr">{summary.done}/{summary.total}</bdi>
                  </h3>
                  <div className="course-module-progress" aria-hidden="true">
                    <span style={{ inlineSize: `${summary.percent}%` }} />
                  </div>
                  <div className="course-syllabus-group-items">
                    {group.lessons.map((lesson) => {
                      const item = progress.get(lesson.id);
                      const current = activeLesson?.id === lesson.id;
                      const isComplete = item?.completed;
                      const lessonItemTitle = ar ? lesson.titleAr : lesson.titleFr;
                      return (
                        <Link
                          prefetch={warmLessons.has(lesson.id) ? true : null}
                          href={lessonHref(lesson.id)}
                          key={lesson.id}
                          title={lessonItemTitle}
                          className={`course-syllabus-item ${isComplete ? "is-complete" : ""} ${current ? "is-current" : ""}`}
                          aria-current={current ? "step" : undefined}
                        >
                          <span className="course-syllabus-item-status">
                            {isComplete ? (
                              <><Check size={13} strokeWidth={2.5} /><span className="sr-only">{ar ? "مكتمل" : "Leçon terminée"}</span></>
                            ) : current ? (
                              <PlayCircle size={14} className="text-[var(--brand-primary)]" />
                            ) : (
                              lesson.position
                            )}
                          </span>
                          <div className="course-syllabus-item-copy">
                            <strong className="course-syllabus-item-title">{lessonItemTitle}</strong>
                            {lesson.durationSeconds > 0 && (
                              <span className="course-syllabus-item-meta">
                                <bdi dir="ltr">{Math.ceil(lesson.durationSeconds / 60)}</bdi> {ar ? "د" : "min"}
                              </span>
                            )}
                          </div>
                          <OutlineLinkPending />
                        </Link>
                      );
                    })}
                  </div>
                </div>
              );
            })}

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
                    if (locked.has(assessment.id)) {
                      return (
                        <div key={assessment.id} className="course-syllabus-item is-locked">
                          <span className="course-syllabus-item-status">
                            {bestAttempt?.passed ? <Check size={14} /> : <LockKeyhole size={14} />}
                          </span>
                          <div className="course-syllabus-item-copy">
                            <strong className="course-syllabus-item-title">{assessmentTitle}</strong>
                            <span className="course-syllabus-item-meta">{bestAttempt?.passed ? c.passed : c.noAttempts}</span>
                          </div>
                        </div>
                      );
                    }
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
                            {attemptsLeft <= 0 ? (ar ? "محاولة جارية" : "Tentative en cours") : bestAttempt ? (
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
        </CourseOutline>
      </div>
    </CourseRoomShell>
  );
}
