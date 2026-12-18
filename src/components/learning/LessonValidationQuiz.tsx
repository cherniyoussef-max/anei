"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, XCircle, RotateCcw, Play, AlertCircle, ArrowRight, X } from "lucide-react";
import type { Locale } from "@/types";
import { useLessonStageOptional } from "./LessonStageContext";
import {
  markCourseFullscreenPersisted,
  useCourseFullscreenHostOptional,
} from "./CourseFullscreenHost";
import {
  clearNextLessonVideoAutoplay,
  requestNextLessonVideoAutoplay,
  triggerHapticTick,
  useAutoplayNextPreference,
  usePrefersReducedMotion,
} from "./useLessonVideoControls";

export type QuizQuestionItem = {
  id: string;
  promptFr: string;
  promptAr: string;
  type: string;
  options: Array<{ id: string; textFr: string; textAr: string }>;
  timestampSeconds: number | null;
  position: number;
};

export type BestQuizAttempt = {
  id: string;
  scorePercentage: number;
  passed: boolean;
  completedAt: Date | string;
} | null;

interface LessonValidationQuizProps {
  lessonId: string;
  questions: QuizQuestionItem[];
  bestAttempt: BestQuizAttempt;
  locale: Locale;
  onPassed?: () => void;
  nextLessonHref?: string;
  nextLessonTitle?: string;
  nextLessonDurationMinutes?: number;
  nextLessonThumbnail?: string;
  assessmentHref?: string;
}

const QUIZ_COUNTDOWN_SECONDS = 5;
const RING_RADIUS = 16;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function formatSeconds(secs: number) {
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function LessonValidationQuiz({
  lessonId,
  questions,
  bestAttempt,
  locale,
  onPassed,
  nextLessonHref,
  nextLessonTitle,
  nextLessonDurationMinutes,
  nextLessonThumbnail,
  assessmentHref,
}: LessonValidationQuizProps) {
  const router = useRouter();
  const stageCtx = useLessonStageOptional();
  const hostCtx = useCourseFullscreenHostOptional();
  const [autoplayNext] = useAutoplayNextPreference();
  const reducedMotion = usePrefersReducedMotion();
  const isAr = locale === "ar";
  const en = locale === "en";
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, string[]>>({});
  const [error, setError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(QUIZ_COUNTDOWN_SECONDS);
  const [countdownCancelled, setCountdownCancelled] = useState(false);
  const [result, setResult] = useState<{
    scorePercentage: number;
    passed: boolean;
    correctCount: number;
    totalQuestions: number;
    questionResults: Record<
      string,
      { isCorrect: boolean; correctOptionIds: string[]; explanationFr: string; explanationAr: string }
    >;
    addedToReviewQueueCount: number;
  } | null>(null);

  const nextTargetHref = nextLessonHref || assessmentHref;
  const stageCtxRef = useRef(stageCtx);
  useEffect(() => {
    stageCtxRef.current = stageCtx;
  }, [stageCtx]);

  // Stop countdown if learner switches away from quiz stage
  useEffect(() => {
    const onStageChange = (event: Event) => {
      const stage = (event as CustomEvent<{ stage?: string }>).detail?.stage;
      if (stage && stage !== "quiz") {
        setCountdownCancelled(true);
      }
    };
    window.addEventListener("anei:stage-change", onStageChange);
    return () => window.removeEventListener("anei:stage-change", onStageChange);
  }, []);

  const counting = Boolean(result?.passed && nextTargetHref && autoplayNext && !countdownCancelled);

  useEffect(() => {
    if (!counting || !nextTargetHref) return;
    if (secondsLeft <= 0) {
      if (nextLessonHref) {
        if (stageCtxRef.current?.isFullscreen) {
          markCourseFullscreenPersisted(hostCtx?.courseSlug);
        }
        requestNextLessonVideoAutoplay();
      } else {
        clearNextLessonVideoAutoplay();
        if (stageCtxRef.current?.isFullscreen) {
          void stageCtxRef.current.exitFullscreen({ restoreFocus: false });
        }
      }
      router.push(nextTargetHref);
      return;
    }
    const timer = setTimeout(() => {
      setSecondsLeft((prev) => prev - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [counting, hostCtx?.courseSlug, nextLessonHref, nextTargetHref, router, secondsLeft]);

  const handleSelectOption = (question: QuizQuestionItem, optionId: string) => {
    if (result || submitting) return;
    setSelectedAnswers(previous => {
      const selected = previous[question.id] ?? [];
      const next = question.type !== "MULTIPLE_CHOICE" ? [optionId]
        : selected.includes(optionId) ? selected.filter(id => id !== optionId) : [...selected, optionId];
      return { ...previous, [question.id]: next };
    });
  };

  const handleSeekVideo = (seconds: number) => {
    setCountdownCancelled(true);
    window.dispatchEvent(new CustomEvent("anei:seek-video", { detail: { seconds } }));
  };

  const allAnswered = questions.every((q) => Boolean(selectedAnswers[q.id]?.length));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allAnswered || submitting) return;

    setError(false);
    setSubmitting(true);
    try {
      const res = await fetch("/api/learning/quiz-attempt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lessonId,
          responses: selectedAnswers,
        }),
      });

      if (!res.ok) throw new Error("QUIZ_SUBMISSION_FAILED");
      const json = await res.json();
      triggerHapticTick();
      setSecondsLeft(QUIZ_COUNTDOWN_SECONDS);
      setCountdownCancelled(false);
      setResult(json);
      if (json.passed) onPassed?.();
    } catch {
      setError(true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetry = () => {
    setCountdownCancelled(true);
    setSecondsLeft(QUIZ_COUNTDOWN_SECONDS);
    setResult(null);
    setSelectedAnswers({});
  };

  if (!questions.length) {
    return null;
  }

  const nextLabel = nextLessonHref
    ? `${isAr ? "الدرس التالي:" : en ? "Next lesson:" : "Leçon suivante :"} ${nextLessonTitle ?? ""}`.trim()
    : isAr
      ? "التقييم النهائي"
      : en
        ? "Final assessment"
        : "Évaluation finale";

  const progress = Math.max(0, Math.min(1, secondsLeft / QUIZ_COUNTDOWN_SECONDS));
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progress);

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3 sm:p-5 space-y-3 sm:space-y-5">
      {/* Quiz Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 border-b border-slate-100 pb-2.5 sm:pb-4">
        <p className="text-xs sm:text-sm font-semibold text-slate-700">
          {isAr ? `تمت الإجابة عن ${Object.keys(selectedAnswers).length} من ${questions.length}` : en ? `${Object.keys(selectedAnswers).length} of ${questions.length} answered` : `${Object.keys(selectedAnswers).length} sur ${questions.length} réponses`}
        </p>

        {bestAttempt && !result && (
          <div className="text-end">
            <span className="text-xs text-slate-500 block">
              {isAr ? "أفضل نتيجة سابقة" : en ? "Best previous score" : "Meilleur résultat"}
            </span>
            <span
              className={`text-xs font-bold px-2.5 py-0.5 rounded-full inline-block mt-0.5 ${
                bestAttempt.passed
                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                  : "bg-amber-50 text-amber-700 border border-amber-200"
              }`}
            >
              <span dir="ltr">{bestAttempt.scorePercentage}%</span> ({bestAttempt.passed ? (isAr ? "ناجح" : en ? "Passed" : "Validé") : (isAr ? "غير كافٍ" : en ? "Needs review" : "À perfectionner")})
            </span>
          </div>
        )}
      </div>

      {/* Result Banner if submitted */}
      {result && (
        <div
          className={`p-4 rounded-xl border flex flex-col gap-4 ${
            result.passed
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-amber-50 border-amber-200 text-amber-900"
          }`}
          data-quiz-result-banner
        >
          {/* Single polite live announcement, never updated per second */}
          <p className="sr-only" aria-live="polite">
            {result.passed
              ? `${isAr ? "ناجح" : en ? "Passed" : "Quiz validé"} (${result.scorePercentage}%). ${
                  counting
                    ? isAr
                      ? `${nextLabel}. الانتقال خلال 5 ثوانٍ.`
                      : en
                        ? `${nextLabel}. Advancing in 5 seconds.`
                        : `${nextLabel}. Passage automatique dans 5 secondes.`
                    : ""
                }`
              : isAr
                ? `النتيجة ${result.scorePercentage}%، المطلوب 80%.`
                : en
                  ? `Score ${result.scorePercentage}%, 80% required.`
                  : `Score ${result.scorePercentage} %, seuil de 80 % requis.`}
          </p>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              {result.passed ? (
                <CheckCircle2 size={24} className="text-emerald-600 flex-none mt-0.5" />
              ) : (
                <AlertCircle size={24} className="text-amber-600 flex-none mt-0.5" />
              )}
              <div>
                <strong className="text-sm sm:text-base font-bold block">
                  {result.passed
                    ? isAr
                      ? `تهانينا! حققت نسبة ${result.scorePercentage}% (${result.correctCount}/${result.totalQuestions})`
                      : en
                        ? `Well done! You passed with ${result.scorePercentage}% (${result.correctCount}/${result.totalQuestions})`
                        : `Bravo ! Vous avez validé ce quiz avec ${result.scorePercentage}% (${result.correctCount}/${result.totalQuestions})`
                    : isAr
                      ? `النتيجة: ${result.scorePercentage}% (${result.correctCount}/${result.totalQuestions}) — العتبة المطلوبة 80%`
                      : en
                        ? `Score: ${result.scorePercentage}% (${result.correctCount}/${result.totalQuestions}) — 80% required`
                        : `Score obtenu : ${result.scorePercentage}% (${result.correctCount}/${result.totalQuestions}) — Seuil de maîtrise : 80%`}
                </strong>
                <p className="text-sm mt-1 leading-relaxed">
                  {result.correctCount === result.totalQuestions
                    ? (isAr ? "راجع تفسير الإجابات لتثبيت ما تعلّمته." : en ? "Review the explanations to lock in what you learned." : "Lisez les explications pour consolider ce que vous avez retenu.")
                    : (isAr ? "ابدأ بالإجابات التي تحتاج إلى مراجعة. اقرأ التفسير، ثم جرّب مجددًا عندما تكون مستعدًا." : en ? "Review the items marked for correction, then try again when ready." : "Commencez par les réponses à revoir. Lisez l’explication, puis réessayez quand vous êtes prêt.")}
                </p>
                {result.addedToReviewQueueCount > 0 && <p className="mt-2 text-sm">
                  {isAr ? "أُضيفت بطاقات لمراجعتها لاحقًا. " : en ? "Cards scheduled for later review. " : "Des fiches ont été programmées pour une prochaine révision. "}
                  <Link className="font-semibold underline underline-offset-2" href={`/${locale}/dashboard#daily-review`}>
                    {isAr ? "فتح المراجعات" : en ? "Open reviews" : "Voir mes révisions"}
                  </Link>
                </p>}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 self-end sm:self-center">
              <button
                type="button"
                onClick={handleRetry}
                className="min-h-11 px-3.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs whitespace-nowrap"
              >
                <RotateCcw size={13} />
                <span>{isAr ? "إعادة المحاولة" : en ? "Retry quiz" : "Retenter le quiz"}</span>
              </button>
            </div>
          </div>

          {/* Auto-advance next lesson / final assessment card (only when quiz passed) */}
          {result.passed && nextTargetHref && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300/80 bg-white px-3.5 py-2.5 text-slate-900"
              data-quiz-autoadvance-bar
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {counting && (
                  <div className="lesson-quiz-countdown-wrap" aria-hidden="true">
                    {!reducedMotion && (
                      <svg className="lesson-quiz-countdown-svg" viewBox="0 0 40 40" width="38" height="38">
                        <circle
                          cx="20"
                          cy="20"
                          r={RING_RADIUS}
                          fill="none"
                          stroke="#DBEAFE"
                          strokeWidth="3"
                        />
                        <circle
                          cx="20"
                          cy="20"
                          r={RING_RADIUS}
                          fill="none"
                          stroke="#2559D6"
                          strokeWidth="3"
                          strokeDasharray={RING_CIRCUMFERENCE}
                          strokeDashoffset={strokeDashoffset}
                          transform="rotate(-90 20 20)"
                        />
                      </svg>
                    )}
                    <span className="lesson-quiz-countdown-num" dir="ltr">
                      {secondsLeft}
                    </span>
                  </div>
                )}
                {nextLessonHref && nextLessonThumbnail && (
                  <Image
                    unoptimized
                    src={nextLessonThumbnail}
                    alt=""
                    width={64}
                    height={40}
                    className="h-10 w-16 flex-none rounded-lg border border-slate-200 object-cover"
                  />
                )}
                <div className="min-w-0">
                  <strong className="block text-xs sm:text-sm font-bold text-[#0B172A] truncate">
                    {nextLabel}
                  </strong>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    {nextLessonHref && typeof nextLessonDurationMinutes === "number" && nextLessonDurationMinutes > 0 && (
                      <span data-testid="quiz-next-lesson-duration">
                        <span dir="ltr">{nextLessonDurationMinutes}</span> {isAr ? "د" : "min"}
                      </span>
                    )}
                    {counting && (
                      <span aria-hidden="true">
                        {isAr ? `الانتقال خلال ${secondsLeft} ثوانٍ` : en ? `Advancing in ${secondsLeft}s` : `Passage dans ${secondsLeft} s`}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={nextTargetHref}
                  title={nextLessonHref ? nextLessonTitle : undefined}
                  onClick={() => {
                    if (nextLessonHref) {
                      if (stageCtx?.isFullscreen) {
                        markCourseFullscreenPersisted(hostCtx?.courseSlug);
                      }
                      requestNextLessonVideoAutoplay();
                    } else {
                      clearNextLessonVideoAutoplay();
                      if (stageCtx?.isFullscreen) {
                        void stageCtx.exitFullscreen({ restoreFocus: false });
                      }
                    }
                  }}
                  className="min-h-11 px-4 py-2 rounded-lg bg-[#2559D6] hover:bg-[#1745B8] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <span>
                    {nextLessonHref
                      ? (isAr ? "المتابعة الآن" : en ? "Continue now" : "Continuer maintenant")
                      : (isAr ? "التقييم النهائي" : en ? "Final assessment" : "Évaluation finale")}
                  </span>
                  <ArrowRight size={14} className="rtl:-scale-x-100" />
                </Link>

                {counting && (
                  <button
                    type="button"
                    onClick={() => setCountdownCancelled(true)}
                    data-quiz-autoadvance-cancel
                    className="min-h-11 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <X size={14} aria-hidden="true" />
                    <span>{isAr ? "إلغاء" : en ? "Cancel" : "Annuler"}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Questions Form */}
      <form onSubmit={handleSubmit} className="space-y-4 sm:space-y-6">
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          {isAr ? "تعذّر إرسال الإجابات. حاول مرة أخرى." : en ? "Failed to submit answers. Try again." : "L’envoi des réponses a échoué. Réessayez."}
        </p>}
        {questions.map((question, qIdx) => {
          const prompt = isAr ? question.promptAr : question.promptFr;
          const qResult = result?.questionResults[question.id];
          const isCorrect = qResult?.isCorrect;
          const userSelectedOptions = selectedAnswers[question.id] ?? [];

          return (
            <div
              key={question.id}
              className={`p-3 sm:p-5 rounded-xl border transition-all ${
                result
                  ? isCorrect
                    ? "border-emerald-200 bg-emerald-50/20"
                    : "border-red-200 bg-red-50/20"
                  : "border-slate-200 bg-white"
              }`}
            >
              {/* Question title */}
              <div className="flex items-start justify-between gap-2.5 sm:gap-3 mb-2.5 sm:mb-3">
                <div className="flex items-start gap-2.5">
                  <span className="flex-none h-6 w-6 rounded-md bg-[var(--brand-primary)] text-white text-xs font-bold grid place-items-center mt-0.5">
                    {qIdx + 1}
                  </span>
                  <h4 className="text-sm sm:text-base font-bold text-[#0A192F] leading-snug">
                    {prompt}
                  </h4>
                </div>

                {result && (
                  <span className="flex-none">
                    {isCorrect ? (
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-600 bg-emerald-100/70 px-2 py-0.5 rounded-md">
                        <CheckCircle2 size={13} />
                        <span>{isAr ? "صحيح" : en ? "Correct" : "Correct"}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-red-600 bg-red-100/70 px-2 py-0.5 rounded-md">
                        <XCircle size={13} />
                        <span>{isAr ? "غير صحيح" : en ? "Incorrect" : "Incorrect"}</span>
                      </span>
                    )}
                  </span>
                )}
              </div>

              {/* Options list */}
              <div className="space-y-1.5 sm:space-y-2 ps-0 sm:ps-8">
                {question.options.map((opt) => {
                  const optText = isAr ? opt.textAr : opt.textFr;
                  const isChecked = userSelectedOptions.includes(opt.id);
                  const isThisCorrect = qResult?.correctOptionIds.includes(opt.id);

                  let optionBorder = "border-slate-200 hover:border-[var(--brand-primary)] bg-white";

                  if (result) {
                    if (isThisCorrect) {
                      optionBorder = "border-emerald-500 bg-emerald-50 text-emerald-950 font-medium";
                    } else if (isChecked && !isThisCorrect) {
                      optionBorder = "border-red-300 bg-red-50 text-red-900";
                    } else {
                      optionBorder = "border-slate-100 bg-slate-50/50 text-slate-600";
                    }
                  } else if (isChecked) {
                    optionBorder = "border-[#2559D6] bg-[#EFF4FF] text-[#0B172A] font-semibold ring-1 ring-[#2559D6]/20";
                  }

                  return (
                    <label
                      key={opt.id}
                      className={`flex min-h-14 items-center gap-2.5 sm:gap-3 px-3 py-2.5 sm:p-3.5 rounded-xl border text-xs sm:text-sm cursor-pointer transition-all select-none ${optionBorder}`}
                    >
                      <input
                        type={question.type === "MULTIPLE_CHOICE" ? "checkbox" : "radio"}
                        name={`quiz-${question.id}`}
                        checked={isChecked}
                        onChange={() => handleSelectOption(question, opt.id)}
                        disabled={Boolean(result) || submitting}
                        className="size-5 flex-none accent-[var(--brand-primary)]"
                      />
                      <span className="flex-1">{optText}</span>
                    </label>
                  );
                })}
              </div>

              {/* Explanation upon submission */}
              {result && (
                <div className="mt-4 pt-3 border-t border-slate-200/60 ps-0 sm:ps-8 space-y-2">
                  <div className="p-3 bg-white/90 rounded-lg border border-slate-200 text-xs sm:text-sm text-slate-700 leading-relaxed">
                    <strong className="block text-[#0A192F] font-semibold mb-1">
                      {isAr ? "التفسير البيداغوجي والسريري:" : en ? "Pedagogical explanation:" : "Explication pédagogique :"}
                    </strong>
                    {isAr ? qResult?.explanationAr : qResult?.explanationFr}
                  </div>

                  {question.timestampSeconds !== null && (
                    <button
                      type="button"
                      onClick={() => handleSeekVideo(question.timestampSeconds!)}
                      className="text-xs font-semibold text-[var(--brand-primary)] hover:text-[var(--brand-primary-hover)] inline-flex items-center gap-1.5 transition-colors cursor-pointer group"
                    >
                      <Play size={12} className="fill-[var(--brand-primary)]" />
                      <span>
                        {isAr ? "شاهد هذا المقطع في الفيديو مجدداً" : en ? "Rewatch this video segment" : "Revoir le passage vidéo explicatif"} (
                        <span dir="ltr">{formatSeconds(question.timestampSeconds)}</span>)
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {/* Submit Action */}
        {!result && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <span className="text-xs text-slate-500">
              <span dir="ltr">{Object.keys(selectedAnswers).length}/{questions.length}</span>{" "}
              {isAr ? "أسئلة تمت الإجابة عنها" : en ? "questions answered" : "questions renseignées"}
            </span>

            <button
              type="submit"
              disabled={!allAnswered || submitting}
              className="min-h-11 py-2.5 px-5 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer shadow-2xs"
            >
              <span>{submitting ? (isAr ? "جارٍ التحقق..." : en ? "Checking..." : "Vérification...") : (isAr ? "تأكيد إجاباتي" : en ? "Submit answers" : "Valider mes réponses")}</span>
              <ArrowRight size={15} className="rtl:-scale-x-100" />
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
