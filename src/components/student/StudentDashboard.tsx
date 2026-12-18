"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  GraduationCap,
  Award,
  PlayCircle,
  Clock,
  CalendarDays,
  BookOpen,
  Download,
  ChevronRight,
  CheckCircle2,
  UserCheck,
  ExternalLink,
  ShieldCheck,
  Check,
  ArrowUpRight,
  Brain,
  Sparkles,
  Compass,
} from "lucide-react";
import type { Locale } from "@/types";
import { getCourseVisual } from "@/lib/visuals";
import { localizeCourseCategory, selectArabicNounForm } from "@/lib/arabic-locale";
import { getFirstName } from "@/lib/formatters";
import { DirectionalIcon } from "@/components/ui/Icon";
import { EmptyState } from "@/components/ui/EmptyState";
import { DailyReviewModal, type DailyReviewCard } from "@/components/learning/DailyReviewModal";
import { PageHeader } from "@/components/shell/PageHeader";

export type StudentTrackRoadmapProp = {
  slug: string;
  field: "AVS" | "SPECIALIST";
  title: string;
  enrolled: boolean;
  progressPercent: number;
  completed: boolean;
  nextStepLabel: string;
};

export type StudentCourseItem = {
  id: string;
  slug: string;
  title: string;
  progress: number;
  category?: string;
  coverImage?: string | null;
  status?: string;
};

export type ContinueLearningItem = StudentCourseItem & {
  moduleTitle?: string;
  lessonTitle?: string;
  remainingMinutes?: number;
  completedLessonsCount?: number;
  totalLessonsCount?: number;
};

export type StudentSessionItem = {
  id: string;
  title: string;
  date: string;
  startAtRaw?: string;
  trainer: string;
  meetingUrl?: string;
  type?: "appointment" | "webinar";
};

export type StudentResourceItem = {
  id: string;
  title: string;
  date: string;
  type?: string;
  description?: string;
};

export type StudentCertificateItem = {
  id: string;
  title: string;
  code: string;
  date?: string;
};

export type DailyReviewSummaryProp = {
  dueCount: number;
  estimatedMinutes: number;
  cards: DailyReviewCard[];
};

function ProgressRing({ value, size = 50, strokeWidth = 4 }: { value: number; size?: number; strokeWidth?: number }) {
  const safeValue = Math.min(100, Math.max(0, value));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (safeValue / 100) * circumference;

  return (
    <div className="relative flex items-center justify-center flex-none" style={{ width: size, height: size }} aria-hidden="true">
      <svg className="w-full h-full -rotate-90" viewBox={`0 0 ${size} ${size}`}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#E2E8F0"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#2559D6"
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          className="transition-all duration-700 ease-out"
        />
      </svg>
      <span className="absolute text-[11px] font-bold text-[#0B172A] tabular-nums" dir="ltr">
        {safeValue}%
      </span>
    </div>
  );
}

function parseSessionDate(dateStr: string, rawIso?: string, locale: Locale = "fr") {
  const date = rawIso ? new Date(rawIso) : null;
  if (date && !isNaN(date.getTime())) {
    const month = date.toLocaleDateString(locale === "ar" ? "ar-TN" : "fr-FR", { month: "short" }).toUpperCase();
    const day = date.toLocaleDateString(locale === "ar" ? "ar-TN" : "fr-FR", { day: "numeric" });
    return { month, day };
  }
  const parts = dateStr.split(/[\s,.-]+/);
  const day = parts.find((p) => /^\d{1,2}$/.test(p)) || "01";
  const month = parts.find((p) => p.length >= 3 && !/^\d+$/.test(p)) || (locale === "ar" ? "أكتوبر" : "OCT");
  return { month: month.slice(0, 4).toUpperCase(), day };
}

export function StudentDashboard({
  locale,
  userName,
  continueItem,
  averageProgress,
  courses,
  sessions,
  resources,
  certificates,
  completedLessonsTotal = 0,
  dailyReview,
  hasParentBookings = false,
  recommendedCourse,
  trackRoadmap,
}: {
  locale: Locale;
  userName: string;
  completedLessonsTotal?: number;
  continueItem?: ContinueLearningItem;
  averageProgress: number;
  courses: StudentCourseItem[];
  sessions: StudentSessionItem[];
  resources: StudentResourceItem[];
  certificates: StudentCertificateItem[];
  pointsBalance?: number;
  dailyReview?: DailyReviewSummaryProp;
  hasParentBookings?: boolean;
  recommendedCourse?: { slug: string; title: string; summary: string };
  trackRoadmap?: StudentTrackRoadmapProp | null;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const firstName = getFirstName(userName, ar ? "متعلّمنا" : en ? "Learner" : "Apprenant");

  const inProgressCourses = courses.filter((c) => c.progress < 100);
  const completedCourses = courses.filter((c) => c.progress >= 100);

  const [activeTab, setActiveTab] = useState<"in_progress" | "completed" | "certificates">("in_progress");
  const [reviewModalOpen, setReviewModalOpen] = useState(false);

  // Secondary courses list (if continueItem is featured in Hero, other courses in the tab)
  const displayedCourses = activeTab === "completed" 
    ? completedCourses 
    : inProgressCourses;

  const otherCourses = continueItem && activeTab === "in_progress"
    ? displayedCourses.filter((c) => c.slug !== continueItem.slug)
    : displayedCourses;

  const hasAnyMetrics =
    averageProgress > 0 ||
    inProgressCourses.length > 0 ||
    completedLessonsTotal > 0 ||
    certificates.length > 0;

  return (
    <div className="student-dashboard-home">
      <PageHeader
        locale={locale}
        eyebrow={ar ? "أكاديمية ANEI · مساحة المتعلم" : en ? "ANEI Academy · Learner Space" : "Académie ANEI · Espace Apprenant"}
        title={ar ? `مرحبًا، ${firstName}` : `Bonjour, ${firstName}`}
        description={
          ar
            ? "تابع تقدمك الدراسي واستكمل وحداتك التدريبية للحصول على شهادتك الرسمية."
            : en
              ? "Track your momentum and pick up right where you left off."
              : "Suivez votre rythme d’apprentissage et reprenez exactement là où vous vous êtes arrêté."
        }
      />

      {/* 2. NEXT STEP HERO "CONTINUE LEARNING" COCKPIT (first viewport at 375x667) */}
      <section className="student-hero-section" data-testid="next-step-card" aria-labelledby="continue-hero-title">
        {continueItem ? (
          <article className="student-hero-cockpit">
            <div className="student-hero-copy">
              <div className="student-hero-eyebrow">
                <span className="student-active-tag">
                  <span className="student-pulse-dot" aria-hidden="true" />
                  {ar ? "دورة قيد المتابعة" : en ? "Active Course" : "Formation en cours"}
                </span>
                <span className="student-category-pill">
                  {localizeCourseCategory(continueItem.category || "education-inclusive", locale)}
                </span>
              </div>

              <h2 id="continue-hero-title" className="student-hero-heading">
                {continueItem.title}
              </h2>

              {/* Context Module / Lesson Stepper */}
              <div className="student-hero-context">
                <div className="student-context-row">
                  <BookOpen size={16} className="text-[#2559D6] flex-none" />
                  <span className="truncate">
                    {continueItem.moduleTitle || (ar ? "الوحدة الدراسية الجارية" : "Module en cours")}
                  </span>
                </div>
                <div className="student-context-lesson-row">
                  <span className="student-lesson-play-icon" aria-hidden="true">▶</span>
                  <strong className="truncate">
                    {continueItem.lessonTitle || (ar ? "متابعة الدرس القادم" : "Reprendre la prochaine leçon")}
                  </strong>
                </div>
              </div>

              {/* Progress Bar */}
              <div className="student-hero-progress-block">
                <div className="student-hero-progress-header">
                  <span>{ar ? "التقدم في المنهاج" : en ? "Course Progress" : "Progression"}</span>
                  <span dir="ltr" className="student-hero-progress-percent tabular-nums">
                    {continueItem.progress}%
                  </span>
                </div>
                <div className="student-hero-progress-track">
                  <div
                    className="student-hero-progress-fill"
                    style={{ width: `${Math.min(100, Math.max(0, continueItem.progress))}%` }}
                  />
                </div>
                <div className="student-hero-progress-meta">
                  <span>
                    {continueItem.totalLessonsCount
                      ? ar
                        ? (
                          <>
                            <bdi dir="ltr">{continueItem.completedLessonsCount ?? 0}</bdi> من أصل{" "}
                            <bdi dir="ltr">{continueItem.totalLessonsCount}</bdi>{" "}
                            {selectArabicNounForm(continueItem.totalLessonsCount, {
                              singular: "درس مكتمل",
                              dual: "درسين مكتملين",
                              plural: "دروس مكتملة",
                              many: "درسًا مكتملًا",
                            })}
                          </>
                        )
                        : `${continueItem.completedLessonsCount ?? 0} sur ${continueItem.totalLessonsCount} leçons complétées`
                      : ar
                      ? "تابع المسار من آخر نقطة توقفت عندها"
                      : "Reprenez le parcours à votre rythme"}
                  </span>
                  {continueItem.remainingMinutes ? (
                    <span className="student-hero-time-pill">
                      <Clock size={13} />
                      {ar ? (
                        <>
                          ~<bdi dir="ltr">{continueItem.remainingMinutes}</bdi>{" "}
                          {selectArabicNounForm(continueItem.remainingMinutes, {
                            singular: "دقيقة متبقية",
                            dual: "دقيقتان متبقيتان",
                            plural: "دقائق متبقية",
                          })}
                        </>
                      ) : (
                        `~${continueItem.remainingMinutes} min restantes`
                      )}
                    </span>
                  ) : null}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="student-hero-actions">
                <Link
                  className="student-hero-btn-primary"
                  href={`/${locale}/apprendre/${continueItem.slug}`}
                >
                  <PlayCircle size={18} />
                  <span>{ar ? "متابعة الدرس" : en ? "Resume Lesson" : "Reprendre la leçon"}</span>
                  <DirectionalIcon icon={ArrowRight} size={15} />
                </Link>
                <Link
                  className="student-hero-btn-secondary"
                  href={`/${locale}/apprendre/${continueItem.slug}#lessons`}
                >
                  <span>{ar ? "منهاج الدورة" : en ? "Syllabus" : "Plan de cours"}</span>
                </Link>
              </div>
            </div>

            {/* Course visual */}
            <div className="student-hero-media">
              <Image
                src={getCourseVisual(continueItem.slug)}
                alt=""
                width={800}
                height={540}
                priority
                loading="eager"
                sizes="(max-width: 767px) 100vw, (max-width: 1100px) 40vw, 480px"
                className="student-hero-img"
              />
              <div className="student-hero-media-badge">
                <ShieldCheck size={16} className="text-[#2559D6]" />
                <span>{ar ? "شهادة رسمية معتمدة" : "Certification ANEI"}</span>
              </div>
            </div>
          </article>
        ) : completedCourses.length > 0 ? (
          <article className="student-hero-cockpit is-empty-hero">
            <div className="student-empty-hero-copy">
              <div className="student-hero-eyebrow">
                <span className="student-active-tag">
                  <Award size={15} className="text-[#2559D6]" />
                  {ar ? "مسار مكتمل بنجاح" : en ? "Path Completed" : "Parcours validé"}
                </span>
              </div>
              <h2 id="continue-hero-title" className="student-hero-heading">
                {ar ? (
                  <>
                    أتممت <bdi dir="ltr">{completedCourses.length}</bdi>{" "}
                    {selectArabicNounForm(completedCourses.length, {
                      singular: "دورة تدريبية",
                      dual: "دورتين تدريبيتين",
                      plural: "دورات تدريبية",
                    })}{" "}
                    بنجاح
                  </>
                ) : en ? (
                  `You completed ${completedCourses.length} course(s)`
                ) : (
                  `Vous avez validé ${completedCourses.length} formation(s)`
                )}
              </h2>
              <p className="student-empty-hero-desc">
                {ar
                  ? "راجع شهاداتك الموثقة أو اختر دورة جديدة لمواصلة تطوير مهاراتك المهنية."
                  : en
                    ? "Access your verified certificates or browse the catalog for your next learning goal."
                    : "Consultez vos certificats vérifiables ou explorez le catalogue pour choisir votre prochaine formation."}
              </p>
              <div className="student-hero-actions">
                <Link className="student-hero-btn-primary" href={`/${locale}/dashboard/certificats`}>
                  <span>{ar ? "عرض شهاداتي" : en ? "View my certificates" : "Consulter mes certificats"}</span>
                  <DirectionalIcon icon={ArrowRight} size={17} />
                </Link>
                <Link className="student-hero-btn-secondary" href={`/${locale}/formations`}>
                  <span>{ar ? "استكشف دورات أخرى" : en ? "Browse catalog" : "Explorer le catalogue"}</span>
                </Link>
              </div>
            </div>
            <div className="student-hero-media hidden sm:block">
              <Image
                src={getCourseVisual(completedCourses[0].slug)}
                alt=""
                width={800}
                height={540}
                priority
                className="student-hero-img"
              />
            </div>
          </article>
        ) : (
          <article className="student-hero-cockpit is-empty-hero">
            <div className="student-empty-hero-copy">
              <div className="student-hero-eyebrow">
                <span className="student-active-tag">
                  <GraduationCap size={15} className="text-[#2559D6]" />
                  {ar ? "ابدأ مسارك التعليمي" : "Démarrez votre parcours"}
                </span>
              </div>
              <h2 id="continue-hero-title" className="student-hero-heading">
                {ar ? "اكتشف الدورات التدريبية المعتمدة في التربية الدامجة" : "Découvrez les formations certifiantes en éducation inclusive"}
              </h2>
              <p className="student-empty-hero-desc">
                {ar
                  ? "طوّر مهاراتك مع برامج تدريبية متخصصة ومصممة لمرافقة التلاميذ ذوي الاحتياجات الخاصة وتمكين كل طفل من النجاح المدرسي."
                  : "Développez vos compétences avec des programmes spécialisés, conçus par des praticiens et experts pour accompagner efficacement chaque élève."}
              </p>
              <div className="student-hero-actions">
                <Link className="student-hero-btn-primary" href={`/${locale}/formations`}>
                  <span>{ar ? "استكشف كل الدورات" : "Explorer le catalogue"}</span>
                  <DirectionalIcon icon={ArrowRight} size={17} />
                </Link>
              </div>
            </div>
            <div className="student-hero-media hidden sm:block">
              <Image
                src="/media/anei-hero-learning.webp"
                alt=""
                width={800}
                height={540}
                priority
                className="student-hero-img"
              />
            </div>
          </article>
        )}
      </section>

      {/* 2.5 DAILY REVIEW BANNER */}
      <div id="daily-review" className="daily-review-banner rounded-[12px] border border-[var(--coursera-hairline,#DFE5EE)] bg-[var(--surface-card,#ffffff)] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="h-10 w-10 sm:h-11 sm:w-11 rounded-[10px] bg-[var(--coursera-blue-tint,#EEF4FF)] border border-[var(--coursera-blue-border,#D8E5FD)] text-[var(--coursera-blue,#2559D6)] flex items-center justify-center flex-none">
            <Brain size={20} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-[var(--coursera-blue,#2559D6)]">
                {ar ? "مراجعة اليوم" : en ? "Daily review" : "Révision du jour"}
              </span>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--coursera-blue-tint,#EEF4FF)] text-[var(--coursera-blue-active,#1745B8)]">
                {dailyReview && dailyReview.dueCount > 0 ? (
                  ar ? (
                    <>~<bdi dir="ltr">{dailyReview.estimatedMinutes}</bdi> د</>
                  ) : (
                    `~${dailyReview.estimatedMinutes} min`
                  )
                ) : ar ? (
                  "مكتمل"
                ) : en ? (
                  "Up to date"
                ) : (
                  "À jour"
                )}
              </span>
            </div>
            <strong className="text-sm sm:text-base text-[var(--text-primary-warm,#0B172A)] font-bold block mt-0.5">
              {dailyReview && dailyReview.dueCount > 0
                ? ar
                  ? (
                    <>
                      <bdi dir="ltr">{dailyReview.dueCount}</bdi>{" "}
                      {selectArabicNounForm(dailyReview.dueCount, {
                        singular: "بطاقة مفهوم",
                        dual: "بطاقتان مفهوم",
                        plural: "بطاقات مفهوم",
                      })}{" "}
                      مستحقة للمراجعة اليوم{" "}
                    </>
                  )
                  : en
                    ? `${dailyReview.dueCount} concept(s) ready for review today`
                    : `${dailyReview.dueCount} notion(s) prêtes pour révision aujourd’hui `
                : ar
                ? "جميع مراجعاتك لليوم مكتملة بنجاح "
                : en
                  ? "All your daily reviews are up to date"
                  : "Toutes vos révisions du jour sont à jour "}
            </strong>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setReviewModalOpen(true)}
          className="min-h-[44px] px-4 rounded-[8px] bg-[var(--coursera-blue,#2559D6)] hover:bg-[var(--coursera-blue-hover,#1745B8)] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-[background-color,transform] duration-150 ease-out active:scale-[0.97] w-full sm:w-auto"
        >
          <Sparkles size={15} />
          <span>
            {dailyReview && dailyReview.dueCount > 0
              ? ar ? "بدء مراجعة اليوم" : en ? "Start daily review" : "Démarrer la révision"
              : ar ? "مراجعة إضافية" : en ? "Extra review" : "Lancer une révision"}
          </span>
        </button>
      </div>

      {/* 3. KEY PROGRESS METRICS (never a zero-only stat row) */}
      <section className="student-metrics-section" aria-labelledby="metrics-title">
        <h2 id="metrics-title" className="text-sm font-bold text-[#0B172A] mb-2.5">
          {ar ? "مؤشرات التقدم والنشاط" : "Indicateurs de progression"}
        </h2>
        {!hasAnyMetrics ? (
          <div
            data-testid="space-stats-empty-hint"
            className="flex flex-col gap-2 rounded-[10px] border border-[#DFE5EE] bg-white px-4 py-3 text-sm text-[#68758A] sm:flex-row sm:items-center sm:justify-between"
          >
            <span>
              {ar
                ? "ستظهر مؤشرات تقدمك ودروسك المكتملة هنا فور بدء أول دورة تدريبية."
                : "Vos indicateurs de progression apparaîtront ici dès que vous démarrerez votre première formation."}
            </span>
            <Link
              href={`/${locale}/formations`}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1 text-xs font-semibold text-[#2559D6] hover:underline"
            >
              <span>{ar ? "استكشف الدورات" : "Explorer le catalogue"}</span>
              <DirectionalIcon icon={ArrowRight} size={13} />
            </Link>
          </div>
        ) : (
          <div
            data-testid="space-stat-row"
            className="grid gap-2.5 sm:gap-3 grid-cols-2 lg:grid-cols-4"
          >
            {/* Metric 1: Progression globale (only if > 0) */}
            {averageProgress > 0 ? (
              <div className="student-metric-card !p-3 sm:!p-5">
                <div className="student-metric-top !mb-1.5 sm:!mb-3">
                  <span className="student-metric-kicker">{ar ? "التقدم الإجمالي" : "Progression générale"}</span>
                  <span className="hidden sm:inline-flex">
                    <ProgressRing value={averageProgress} size={42} strokeWidth={4} />
                  </span>
                </div>
                <div className="student-metric-main">
                  <span className="student-metric-num !text-xl sm:!text-[1.75rem]" dir="ltr">{averageProgress}%</span>
                  <p className="student-metric-caption">
                    {ar ? (
                      <>
                        متوسط الإنجاز على <bdi dir="ltr">{courses.length}</bdi>{" "}
                        {selectArabicNounForm(courses.length, {
                          singular: "مسار",
                          dual: "مسارين",
                          plural: "مسارات",
                          many: "مسار",
                        })}
                      </>
                    ) : (
                      `Moyenne sur ${courses.length} formation(s)`
                    )}
                  </p>
                </div>
              </div>
            ) : null}

            {/* Metric 2: Formations actives */}
            {inProgressCourses.length > 0 ? (
              <div className="student-metric-card !p-3 sm:!p-5">
                <div className="student-metric-top !mb-1.5 sm:!mb-3">
                  <span className="student-metric-kicker">{ar ? "الدورات النشطة" : "Formations actives"}</span>
                  <span className="hidden sm:grid student-metric-icon-wrap is-navy" aria-hidden="true">
                    <BookOpen size={18} strokeWidth={1.8} />
                  </span>
                </div>
                <div className="student-metric-main">
                  <span className="student-metric-num !text-xl sm:!text-[1.75rem]" dir="ltr">{inProgressCourses.length}</span>
                  <p className="student-metric-caption">
                    {ar
                      ? <><bdi dir="ltr">{completedCourses.length}</bdi> مكتملة · <bdi dir="ltr">{inProgressCourses.length}</bdi> قيد المتابعة</>
                      : `${completedCourses.length} terminée(s) · ${inProgressCourses.length} en cours`}
                  </p>
                </div>
              </div>
            ) : null}

            {/* Metric 3: Leçons validées */}
            {completedLessonsTotal > 0 ? (
              <div className="student-metric-card !p-3 sm:!p-5">
                <div className="student-metric-top !mb-1.5 sm:!mb-3">
                  <span className="student-metric-kicker">{ar ? "الدروس المنجزة" : "Leçons validées"}</span>
                  <span className="hidden sm:grid student-metric-icon-wrap is-gold" aria-hidden="true">
                    <CheckCircle2 size={18} strokeWidth={1.8} />
                  </span>
                </div>
                <div className="student-metric-main">
                  <span className="student-metric-num !text-xl sm:!text-[1.75rem]" dir="ltr">{completedLessonsTotal}</span>
                  <Link href={`/${locale}/dashboard/formations`} className="student-metric-action-link">
                    <span>{ar ? "متابعة المنهاج" : "Voir mes cours"}</span>
                    <DirectionalIcon icon={ChevronRight} size={13} />
                  </Link>
                </div>
              </div>
            ) : null}

            {/* Metric 4: Certifications */}
            {certificates.length > 0 ? (
              <div className="student-metric-card !p-3 sm:!p-5">
                <div className="student-metric-top !mb-1.5 sm:!mb-3">
                  <span className="student-metric-kicker">{ar ? "الشهادات المحصلة" : "Certifications obtenues"}</span>
                  <span className="hidden sm:grid student-metric-icon-wrap is-emerald" aria-hidden="true">
                    <Award size={18} strokeWidth={1.8} />
                  </span>
                </div>
                <div className="student-metric-main">
                  <span className="student-metric-num !text-xl sm:!text-[1.75rem]" dir="ltr">{certificates.length}</span>
                  <Link href={`/${locale}/dashboard/certificats`} className="student-metric-action-link">
                    <span>{ar ? "شهادات قابلة للتحقق" : "Consulter mes certificats"}</span>
                    <DirectionalIcon icon={ChevronRight} size={13} />
                  </Link>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* 3.5 CAREER TRACK ROADMAP CARD */}
      <section
        className="rounded-2xl border border-[#DFE5EE] bg-white p-5 sm:p-6 shadow-2xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5"
        aria-labelledby="dashboard-track-roadmap-heading"
      >
        {trackRoadmap ? (
          <>
            <div className="space-y-2 flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F0F6FF] px-2.5 py-0.5 text-[11px] font-bold text-[#2559D6]">
                  <Compass size={13} aria-hidden="true" />
                  {ar ? "مساري المهني" : "Mon parcours"} · {trackRoadmap.field}
                </span>
                {trackRoadmap.completed ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#EAF6F1] px-2.5 py-0.5 text-[11px] font-bold text-[#14765A]">
                    <CheckCircle2 size={12} aria-hidden="true" />
                    {ar ? "مكتمل 100%" : "Validé 100 %"}
                  </span>
                ) : trackRoadmap.enrolled ? (
                  <span className="text-xs font-bold text-[#0B172A] tabular-nums" dir="ltr">
                    {trackRoadmap.progressPercent}%
                  </span>
                ) : null}
              </div>
              <h2
                id="dashboard-track-roadmap-heading"
                className="text-base sm:text-lg font-bold text-[#0B172A] truncate"
              >
                {trackRoadmap.title}
              </h2>
              <p className="text-xs sm:text-sm text-[#68758A]">{trackRoadmap.nextStepLabel}</p>
              {trackRoadmap.enrolled ? (
                <div
                  className="h-2 w-full max-w-md overflow-hidden rounded-full bg-[#F1F4F8]"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={trackRoadmap.progressPercent}
                  aria-label={ar ? "تقدم المسار المهني" : "Progression du parcours"}
                >
                  <div
                    className="h-full rounded-full bg-[#2559D6]"
                    style={{ inlineSize: `${trackRoadmap.progressPercent}%` }}
                  />
                </div>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <Link
                href={`/${locale}/dashboard/parcours/${trackRoadmap.slug}`}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#2559D6] px-4 py-2 text-xs sm:text-sm font-semibold text-white transition hover:bg-[#1745B8]"
              >
                <span>
                  {trackRoadmap.enrolled
                    ? ar
                      ? "عرض خارطة المسار"
                      : "Voir ma feuille de route"
                    : ar
                      ? "استكشاف المسار"
                      : "Découvrir le parcours"}
                </span>
                <DirectionalIcon icon={ArrowRight} size={15} />
              </Link>
              {trackRoadmap.completed ? (
                <Link
                  href={`/${locale}/candidature`}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#14765A] px-4 py-2 text-xs sm:text-sm font-semibold text-white transition hover:opacity-95"
                >
                  <span>{ar ? "تقديم الطلب" : "Postuler"}</span>
                  <DirectionalIcon icon={ArrowRight} size={14} />
                </Link>
              ) : null}
            </div>
          </>
        ) : (
          <>
            <div className="space-y-1 flex-1 min-w-0">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#2559D6]">
                <Compass size={13} aria-hidden="true" />
                {ar ? "المسارات المهنية" : "Parcours métiers ANEI"}
              </span>
              <h2
                id="dashboard-track-roadmap-heading"
                className="text-base sm:text-lg font-bold text-[#0B172A]"
              >
                {ar ? "اكتشف المسار المؤهل للاعتماد المهني" : "Découvrez nos parcours certifiants AVS & Spécialistes"}
              </h2>
              <p className="text-xs sm:text-sm text-[#68758A]">
                {ar
                  ? "اتبع خارطة طريق منظمة تجمع بين الدورات والتدريب الميداني والامتحان النهائي."
                  : "Suivez une feuille de route claire vers votre certification professionnelle."}
              </p>
            </div>
            <Link
              href={`/${locale}/dashboard/parcours`}
              className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-[#C9D2DF] bg-white px-4 py-2 text-xs sm:text-sm font-semibold text-[#0B172A] transition hover:bg-[#F6F8FB]"
            >
              <span>{ar ? "عرض المسارات" : "Explorer les parcours"}</span>
              <DirectionalIcon icon={ArrowRight} size={15} />
            </Link>
          </>
        )}
      </section>

      {/* 4. COURSERA TABS & COURSES SECTION */}
      <div className="student-core-grid">
        {/* Left Column (Courses with Coursera Tabs) */}
        <section className="student-courses-panel min-w-0" id="courses" aria-labelledby="courses-heading">
          {/* Interactive Tabs */}
          <div className="flex flex-wrap items-center justify-between border-b border-[#DFE5EE] gap-2 mb-4">
            <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-2 -mb-px overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <button
                type="button"
                onClick={() => setActiveTab("in_progress")}
                className={`flex min-h-[44px] shrink-0 items-center gap-1.5 pb-2.5 pt-1 px-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === "in_progress"
                    ? "border-[#2559D6] text-[#2559D6]"
                    : "border-transparent text-[#68758A] hover:text-[#0B172A] hover:border-[#C9D2DF]"
                }`}
              >
                <span>{ar ? "قيد المتابعة" : en ? "In Progress" : "En cours"}</span>
                <span dir="ltr" className={`px-2 py-0.5 text-xs rounded-full font-bold tabular-nums transition-colors ${activeTab === "in_progress" ? "bg-[#2559D6] text-white" : "bg-[#F1F4F8] text-[#68758A]"}`}>
                  {inProgressCourses.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("completed")}
                className={`flex min-h-[44px] shrink-0 items-center gap-1.5 pb-2.5 pt-1 px-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === "completed"
                    ? "border-[#2559D6] text-[#2559D6]"
                    : "border-transparent text-[#68758A] hover:text-[#0B172A] hover:border-[#C9D2DF]"
                }`}
              >
                <span>{ar ? "المكتملة" : en ? "Completed" : "Terminées"}</span>
                <span dir="ltr" className={`px-2 py-0.5 text-xs rounded-full font-bold tabular-nums transition-colors ${activeTab === "completed" ? "bg-[#2559D6] text-white" : "bg-[#F1F4F8] text-[#68758A]"}`}>
                  {completedCourses.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("certificates")}
                className={`flex min-h-[44px] shrink-0 items-center gap-1.5 pb-2.5 pt-1 px-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === "certificates"
                    ? "border-[#2559D6] text-[#2559D6]"
                    : "border-transparent text-[#68758A] hover:text-[#0B172A] hover:border-[#C9D2DF]"
                }`}
              >
                <span>{ar ? "الشهادات" : en ? "Certificates" : "Certificats"}</span>
                <span dir="ltr" className={`px-2 py-0.5 text-xs rounded-full font-bold tabular-nums transition-colors ${activeTab === "certificates" ? "bg-[#2559D6] text-white" : "bg-[#F1F4F8] text-[#68758A]"}`}>
                  {certificates.length}
                </span>
              </button>
            </div>

            <Link href={`/${locale}/dashboard/formations`} className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-bold text-[#2559D6] hover:underline whitespace-nowrap shrink-0">
              <span>{ar ? "عرض الكل" : "Voir tout"}</span>
              <DirectionalIcon icon={ArrowRight} size={13} />
            </Link>
          </div>

          {/* Tab Content 1: In Progress */}
          {activeTab === "in_progress" && (
            <div>
              {otherCourses.length > 0 ? (
                <div className="student-courses-stack">
                  <h3 className="text-xs font-bold text-[#68758A] mb-1">
                    {ar ? "دورات أخرى مسجلة" : "Autres formations inscrites"}
                  </h3>
                  {otherCourses.map((course) => (
                    <article key={course.id} className="student-course-item">
                      <div className="student-course-item-thumb">
                        <Image
                          src={getCourseVisual(course.slug)}
                          alt=""
                          width={128}
                          height={88}
                          className="student-course-item-img"
                        />
                      </div>

                      <div className="student-course-item-content">
                        <div className="student-course-item-category">
                          {localizeCourseCategory(course.category || "education-inclusive", locale)}
                        </div>
                        <h3 className="student-course-item-title">
                          {course.title}
                        </h3>
                        <div className="student-course-item-progress-row">
                          <div className="student-course-item-track">
                            <div
                              className="student-course-item-fill"
                              style={{ width: `${Math.min(100, Math.max(0, course.progress))}%`, background: "#2559D6" }}
                            />
                          </div>
                          <span className="student-course-item-percent" dir="ltr">
                            {course.progress}%
                          </span>
                        </div>
                      </div>

                      <div className="student-course-item-action">
                        <Link
                          href={`/${locale}/apprendre/${course.slug}`}
                          className="student-btn-primary-sm min-h-[44px]"
                          aria-label={`${ar ? "متابعة" : "Continuer"}: ${course.title}`}
                        >
                          <span>{course.progress > 0 ? (ar ? "متابعة" : "Continuer") : (ar ? "بدء الدورة" : "Commencer")}</span>
                          <DirectionalIcon icon={ArrowRight} size={14} />
                        </Link>
                      </div>
                    </article>
                  ))}
                </div>
              ) : continueItem ? (
                <div className="space-y-3">
                  <article className="student-course-item">
                    <div className="student-course-item-thumb">
                      <Image
                        src={getCourseVisual(continueItem.slug)}
                        alt=""
                        width={128}
                        height={88}
                        className="student-course-item-img"
                      />
                    </div>
                    <div className="student-course-item-content">
                      <div className="student-course-item-category">
                        {localizeCourseCategory(continueItem.category || "education-inclusive", locale)}
                      </div>
                      <h3 className="student-course-item-title">
                        {continueItem.title}
                      </h3>
                      <div className="student-course-item-progress-row">
                        <div className="student-course-item-track">
                          <div
                            className="student-course-item-fill"
                            style={{ width: `${Math.min(100, Math.max(0, continueItem.progress))}%`, background: "#2559D6" }}
                          />
                        </div>
                        <span className="student-course-item-percent" dir="ltr">
                          {continueItem.progress}%
                        </span>
                      </div>
                    </div>
                    <div className="student-course-item-action">
                      <Link
                        href={`/${locale}/apprendre/${continueItem.slug}`}
                        className="student-btn-primary-sm min-h-[44px]"
                        aria-label={`${ar ? "متابعة" : "Continuer"}: ${continueItem.title}`}
                      >
                        <span>{ar ? "متابعة" : "Continuer"}</span>
                        <DirectionalIcon icon={ArrowRight} size={14} />
                      </Link>
                    </div>
                  </article>

                  {/* Recommended Next Course from real DB catalog */}
                  {recommendedCourse ? (
                    <div className="bg-[#F8FAFC] border border-[#DFE5EE] rounded-[12px] p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="h-9 w-9 rounded-[8px] bg-[#EEF4FF] text-[#2559D6] border border-[#D8E5FD] flex items-center justify-center flex-none mt-0.5">
                          <GraduationCap size={18} />
                        </div>
                        <div className="min-w-0">
                          <span className="text-[11px] font-bold text-[#2559D6] bg-[#EEF4FF] px-2 py-0.5 rounded">
                            {ar ? "دورة مقترحة" : "Formation recommandée"}
                          </span>
                          <h4 className="text-sm font-bold text-[#0B172A] mt-1 truncate">
                            {recommendedCourse.title}
                          </h4>
                          <p className="text-xs text-[#68758A] mt-0.5 max-w-sm line-clamp-2">
                            {recommendedCourse.summary}
                          </p>
                        </div>
                      </div>
                      <Link
                        href={`/${locale}/formations/${recommendedCourse.slug}`}
                        className="min-h-[44px] text-xs font-semibold text-[#2559D6] hover:text-[#1745B8] bg-white border border-[#C9D2DF] hover:border-[#2559D6] px-3.5 py-2 rounded-[8px] transition-colors whitespace-nowrap inline-flex items-center gap-1.5 self-stretch sm:self-auto justify-center"
                      >
                        <span>{ar ? "استكشاف" : "Explorer"}</span>
                        <DirectionalIcon icon={ArrowRight} size={13} />
                      </Link>
                    </div>
                  ) : null}
                </div>
              ) : (
                <EmptyState
                  compact
                  icon={GraduationCap}
                  title={ar ? "لا توجد دورات مسجلة بعد" : "Aucune formation pour le moment"}
                  description={ar ? "استكشف كتالوج ANEI واختر الدورة المناسبة لأهدافك المهنية." : "Explorez le catalogue ANEI pour démarrer votre premier parcours certifiant."}
                  action={{
                    href: `/${locale}/formations`,
                    label: ar ? "تصفح الدورات" : "Parcourir le catalogue",
                  }}
                />
              )}
            </div>
          )}

          {/* Tab Content 2: Completed */}
          {activeTab === "completed" && (
            <div>
              {completedCourses.length > 0 ? (
                <div className="student-courses-stack">
                  {completedCourses.map((course) => (
                    <article key={course.id} className="student-course-item">
                      <div className="student-course-item-thumb">
                        <Image
                          src={getCourseVisual(course.slug)}
                          alt=""
                          width={128}
                          height={88}
                          className="student-course-item-img"
                        />
                        <span className="student-course-item-check" title={ar ? "مكتملة" : "Terminée"}>
                          <Check size={13} strokeWidth={2.5} />
                        </span>
                      </div>
                      <div className="student-course-item-content">
                        <div className="student-course-item-category">
                          {localizeCourseCategory(course.category || "education-inclusive", locale)}
                        </div>
                        <h3 className="student-course-item-title">{course.title}</h3>
                        <div className="flex items-center gap-2 text-xs text-[#14765A] font-semibold mt-1">
                          <CheckCircle2 size={14} />
                          <span>{ar ? "مكتملة بنجاح بنسبة 100%" : "Formation validée à 100 %"}</span>
                        </div>
                      </div>
                      <div className="student-course-item-action">
                        <Link
                          href={`/${locale}/apprendre/${course.slug}`}
                          className="student-btn-ghost-sm min-h-[44px]"
                        >
                          <span>{ar ? "مراجعة" : "Revoir"}</span>
                          <DirectionalIcon icon={ArrowRight} size={14} />
                        </Link>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <EmptyState
                  compact
                  icon={Award}
                  title={ar ? "لم تكمل أي دورة بعد" : "Aucune formation terminée pour le moment"}
                  description={ar ? "واصل تقدمك في دورتك الحالية لإكمال جميع الوحدات والحصول على شهادتك." : "Poursuivez vos leçons actives pour valider 100 % du parcours et débloquer votre attestation."}
                  action={
                    continueItem
                      ? {
                          href: `/${locale}/apprendre/${continueItem.slug}`,
                          label: ar ? "مواصلة الدورة الحالية" : "Continuer mon cours",
                        }
                      : {
                          href: `/${locale}/formations`,
                          label: ar ? "استكشف الدورات" : "Explorer le catalogue",
                        }
                  }
                />
              )}
            </div>
          )}

          {/* Tab Content 3: Certificates */}
          {activeTab === "certificates" && (
            <div>
              {certificates.length > 0 ? (
                <div className="student-certificates-stack">
                  {certificates.map((cert) => (
                    <Link
                      key={cert.id}
                      href={`/${locale}/certificats/${cert.code}`}
                      className="student-certificate-item"
                    >
                      <div className="student-certificate-seal" aria-hidden="true">
                        <Award size={22} strokeWidth={1.8} />
                      </div>
                      <div className="student-certificate-info">
                        <h3 className="student-certificate-title">{cert.title}</h3>
                        <span className="student-certificate-code" dir="ltr">
                          {ar ? "المرجع:" : "Réf :"} {cert.code}
                        </span>
                      </div>
                      <DirectionalIcon icon={ChevronRight} size={18} className="text-[#68758A]" />
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState
                  compact
                  icon={Award}
                  title={ar ? "مسار الحصول على الشهادة الرسمية" : "Parcours de certification officielle"}
                  description={
                    ar
                      ? "أكمل دورتك التدريبية بنسبة 100% للحصول على شهادة معتمدة وموثقة برمز QR رسمي."
                      : "Complétez votre formation active à 100 % pour débloquer votre certificat officiel vérifiable."
                  }
                  action={
                    continueItem
                      ? {
                          href: `/${locale}/apprendre/${continueItem.slug}`,
                          label: ar ? `متابعة الدورة (${continueItem.progress}%)` : `Continuer (${continueItem.progress} %)`,
                        }
                      : {
                          href: `/${locale}/dashboard/formations`,
                          label: ar ? "عرض دوراتي" : "Voir mes formations",
                        }
                  }
                />
              )}
            </div>
          )}
        </section>

        {/* Right Column: Agenda & Tutoring */}
        <section className="student-agenda-panel min-w-0" id="sessions" aria-labelledby="sessions-heading">
          <div className="student-panel-header flex-wrap">
            <div>
              <h2 id="sessions-heading" className="student-panel-title">
                {ar ? "المواعيد واللقاءات" : "Agenda & Tutorat"}
              </h2>
              <p className="student-panel-subtitle">
                {ar ? "جلساتك التفاعلية ومتابعاتك الميدانية." : "Vos sessions et webinaires programmés."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {hasParentBookings ? (
                <Link href={`/${locale}/mes-rendez-vous`} className="student-panel-viewall min-h-[44px]">
                  <span>{ar ? "مواعيدي" : "Mes rendez-vous"}</span>
                  <DirectionalIcon icon={ArrowRight} size={14} />
                </Link>
              ) : null}
              <Link href={`/${locale}/learning/live`} className="student-panel-viewall min-h-[44px]">
                <span>{ar ? "الندوات والمباشر" : "Directs & Webinaires"}</span>
                <DirectionalIcon icon={ArrowRight} size={14} />
              </Link>
            </div>
          </div>

          {sessions.length > 0 ? (
            <div className="student-agenda-stack">
              {sessions.map((session) => {
                const dateParts = parseSessionDate(session.date, session.startAtRaw, locale);
                return (
                  <article key={session.id} className="student-agenda-item">
                    <div className="student-agenda-date-tile">
                      <span className="student-date-month">{dateParts.month}</span>
                      <span className="student-date-day" dir="ltr">{dateParts.day}</span>
                    </div>

                    <div className="student-agenda-details">
                      <span className="student-agenda-type-pill">
                        {session.type === "webinar"
                          ? (ar ? "ندوة تفاعلية" : "Webinaire interactif")
                          : (ar ? "متابعة فردية" : "Suivi pédagogique")}
                      </span>
                      <h3 className="student-agenda-name">{session.title}</h3>
                      <p className="student-agenda-trainer">
                        <UserCheck size={14} className="text-[#2559D6]" />
                        <span>{session.trainer}</span>
                      </p>
                    </div>

                    {session.meetingUrl ? (
                      <a
                        href={session.meetingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="student-agenda-join-btn min-h-[44px]"
                        aria-label={`${ar ? "انضمام إلى اللقاء" : "Rejoindre la visio"}: ${session.title}`}
                      >
                        <span>{ar ? "انضمام" : "Rejoindre"}</span>
                        <ExternalLink size={13} />
                      </a>
                    ) : null}
                  </article>
                );
              })}
            </div>
          ) : (
            <EmptyState
              compact
              icon={CalendarDays}
              title={ar ? "لا توجد جلسات مبرمجة حاليًا" : "Aucune session programmée"}
              description={
                ar
                  ? "استعرض الندوات المباشرة القادمة أو احجز جلسة متابعة مع فريق الأكاديمية."
                  : "Consultez les prochains directs et webinaires animés par nos formateurs."
              }
              action={{
                href: `/${locale}/learning/live`,
                label: ar ? "عرض الجلسات المباشرة" : "Voir les directs",
              }}
            />
          )}
        </section>
      </div>

      {/* 5. RESOURCES & CERTIFICATES */}
      <div className="student-secondary-grid">
        {/* Left Column: Ressources Pratiques */}
        <section className="student-resources-panel min-w-0" id="resources" aria-labelledby="resources-heading">
          <div className="student-panel-header">
            <div>
              <h2 id="resources-heading" className="student-panel-title">
                {ar ? "الموارد والأدوات" : "Boîte à outils & Ressources"}
              </h2>
              <p className="student-panel-subtitle">
                {ar ? "الوثائق والأدلة المتاحة لحسابك." : "Documents et fiches pratiques disponibles."}
              </p>
            </div>
            <Link href={`/${locale}/dashboard/ressources`} className="student-panel-viewall min-h-[44px]">
              <span>{ar ? "كل الموارد" : "Tout voir"}</span>
              <DirectionalIcon icon={ArrowRight} size={14} />
            </Link>
          </div>

          {resources.length > 0 ? (
            <div className="student-resources-stack">
              {resources.slice(0, 4).map((resource) => (
                <article key={resource.id} className="student-resource-item">
                  <div className="student-resource-icon-box" aria-hidden="true">
                    <BookOpen size={19} strokeWidth={1.8} />
                  </div>
                  <div className="student-resource-info">
                    <h3 className="student-resource-title">{resource.title}</h3>
                    <p className="student-resource-date">{resource.date}</p>
                  </div>
                  <a
                    href={`/api/resources/${resource.id}/download`}
                    className="student-resource-download-btn min-h-[44px] min-w-[44px]"
                    aria-label={`${ar ? "تحميل" : "Télécharger"}: ${resource.title}`}
                  >
                    <Download size={16} strokeWidth={2} />
                  </a>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState
              compact
              icon={BookOpen}
              title={ar ? "لا توجد موارد بعد" : "Aucune ressource pour le moment"}
              description={ar ? "ستظهر الأدوات وجداول الرصد التي تحصل عليها هنا." : "Les guides et grilles d’observation apparaîtront ici."}
              action={{
                href: `/${locale}/bibliotheque`,
                label: ar ? "عرض المكتبة" : "Consulter la bibliothèque",
              }}
            />
          )}
        </section>

        {/* Right Column: Certificats & Validations */}
        <section className="student-certificates-panel min-w-0" id="certificates" aria-labelledby="certificates-heading">
          <div className="student-panel-header">
            <div>
              <h2 id="certificates-heading" className="student-panel-title">
                {ar ? "الشهادات والتحقق" : "Certificats & Validations"}
              </h2>
              <p className="student-panel-subtitle">
                {ar ? "شهاداتك المعتمدة القابلة للتحقق الفوري." : "Titres officiels vérifiables par QR code."}
              </p>
            </div>
            <Link href={`/${locale}/dashboard/certificats`} className="student-panel-viewall min-h-[44px]">
              <span>{ar ? "شهاداتي" : "Tout voir"}</span>
              <DirectionalIcon icon={ArrowRight} size={14} />
            </Link>
          </div>

          {certificates.length > 0 ? (
            <div className="student-certificates-stack">
              {certificates.slice(0, 4).map((cert) => (
                <Link
                  key={cert.id}
                  href={`/${locale}/certificats/${cert.code}`}
                  className="student-certificate-item"
                >
                  <div className="student-certificate-seal" aria-hidden="true">
                    <Award size={22} strokeWidth={1.8} />
                  </div>
                  <div className="student-certificate-info">
                    <h3 className="student-certificate-title">{cert.title}</h3>
                    <span className="student-certificate-code" dir="ltr">
                      {ar ? "المرجع:" : "Réf :"} {cert.code}
                    </span>
                  </div>
                  <DirectionalIcon icon={ChevronRight} size={18} className="text-[#68758A]" />
                </Link>
              ))}
            </div>
          ) : (
            <EmptyState
              compact
              icon={Award}
              title={ar ? "مسار الحصول على الشهادة الرسمية" : "Parcours de certification officielle"}
              description={
                ar
                  ? "أكمل دورتك التدريبية بنسبة 100% للحصول على شهادة معتمدة وموثقة."
                  : "Complétez votre formation active à 100 % pour débloquer votre certificat officiel."
              }
              action={{
                href: continueItem ? `/${locale}/apprendre/${continueItem.slug}` : `/${locale}/dashboard/certificats`,
                label: continueItem
                  ? ar ? `متابعة الدورة (${continueItem.progress}%)` : `Continuer (${continueItem.progress} %)`
                  : ar ? "عرض الشهادات" : "Voir mes certificats",
              }}
            />
          )}
        </section>
      </div>

      {/* 6. ANEI PEDAGOGICAL SUPPORT & MENTORING */}
      <section
        className="rounded-[12px] border border-[#DFE5EE] bg-white px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
        aria-label={ar ? "المرافقة البيداغوجية والمساعدة" : "Support pédagogique et aide"}
      >
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="rounded bg-[#EEF4FF] border border-[#D8E5FD] px-2 py-0.5 text-[11px] font-bold text-[#2559D6]">
              ANEI
            </span>
            <h3 className="text-sm font-bold text-[#0B172A]">
              {ar
                ? "المرافقة البيداغوجية والاستعداد للتقييم النهائي"
                : "Accompagnement pédagogique & préparation à l'évaluation finale"}
            </h3>
          </div>
          <p className="text-xs sm:text-sm text-[#68758A] mt-1 leading-relaxed">
            {ar
              ? "راجع المفاهيم الأساسية، وتواصل مع الفريق البيداغوجي للأكاديمية لأي استفسار حول مقرراتك."
              : "Révisez les concepts clés et contactez l'équipe pédagogique de l'Académie pour tout accompagnement."}
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
          <Link
            href={`/${locale}/contact`}
            className="min-h-[44px] px-4 rounded-[8px] border border-[#C9D2DF] bg-white hover:bg-[#F1F4F8] text-sm font-semibold text-[#0B172A] transition-colors inline-flex items-center justify-center whitespace-nowrap"
          >
            {ar ? "التواصل مع الدعم" : "Contacter le support"}
          </Link>
          <Link
            href={`/${locale}/dashboard/formations`}
            className="min-h-[44px] px-4 rounded-[8px] bg-[#2559D6] hover:bg-[#1745B8] text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <span>{ar ? "متابعة دوراتي" : "Consulter mes cours"}</span>
            <DirectionalIcon icon={ArrowUpRight} className="h-4 w-4 shrink-0" />
          </Link>
        </div>
      </section>

      {/* Daily Spaced Repetition Modal */}
      <DailyReviewModal
        isOpen={reviewModalOpen}
        onClose={() => setReviewModalOpen(false)}
        locale={locale}
        initialCards={dailyReview?.cards}
      />
    </div>
  );
}
