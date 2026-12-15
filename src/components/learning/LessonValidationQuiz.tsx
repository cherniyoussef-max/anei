"use client";

import Link from "next/link";
import { useState } from "react";
import { CheckCircle2, XCircle, RotateCcw, Play, AlertCircle, ArrowRight } from "lucide-react";
import type { Locale } from "@/types";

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
  assessmentHref?: string;
}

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
  assessmentHref,
}: LessonValidationQuizProps) {
  const isAr = locale === "ar";
  const en = locale === "en";
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, string[]>>({});
  const [error, setError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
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
      setResult(json);
      if (json.passed) onPassed?.();
    } catch {
      setError(true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetry = () => {
    setResult(null);
    setSelectedAnswers({});
  };

  if (!questions.length) {
    return null;
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3 sm:p-5 space-y-3 sm:space-y-5">
      {/* Quiz Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 border-b border-slate-100 pb-2.5 sm:pb-4">
        <p className="text-xs sm:text-sm font-semibold text-slate-700">
          {isAr ? `تمت الإجابة عن ${Object.keys(selectedAnswers).length} من ${questions.length}` : `${Object.keys(selectedAnswers).length} sur ${questions.length} réponses`}
        </p>

        {bestAttempt && !result && (
          <div className="text-end">
            <span className="text-xs text-slate-500 block">
              {isAr ? "أفضل نتيجة سابقة" : "Meilleur résultat"}
            </span>
            <span
              className={`text-xs font-bold px-2.5 py-0.5 rounded-full inline-block mt-0.5 ${
                bestAttempt.passed
                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                  : "bg-amber-50 text-amber-700 border border-amber-200"
              }`}
            >
              {bestAttempt.scorePercentage}% ({bestAttempt.passed ? (isAr ? "ناجح" : "Validé") : (isAr ? "غير كافٍ" : "À perfectionner")})
            </span>
          </div>
        )}
      </div>

      {/* Result Banner if submitted */}
      {result && (
        <div
          role="status"
          className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
            result.passed
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-amber-50 border-amber-200 text-amber-900"
          }`}
        >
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
                    : `Bravo ! Vous avez validé ce quiz avec ${result.scorePercentage}% (${result.correctCount}/${result.totalQuestions})`
                  : isAr
                  ? `النتيجة: ${result.scorePercentage}% (${result.correctCount}/${result.totalQuestions}) — العتبة المطلوبة 80%`
                  : `Score obtenu : ${result.scorePercentage}% (${result.correctCount}/${result.totalQuestions}) — Seuil de maîtrise : 80%`}
              </strong>
              <p className="text-sm mt-1 leading-relaxed">
                {result.correctCount === result.totalQuestions
                  ? (isAr ? "راجع تفسير الإجابات لتثبيت ما تعلّمته." : "Lisez les explications pour consolider ce que vous avez retenu.")
                  : (isAr ? "ابدأ بالإجابات التي تحتاج إلى مراجعة. اقرأ التفسير، ثم جرّب مجددًا عندما تكون مستعدًا." : "Commencez par les réponses à revoir. Lisez l’explication, puis réessayez quand vous êtes prêt.")}
              </p>
              {result.addedToReviewQueueCount > 0 && <p className="mt-2 text-sm">
                {isAr ? "أُضيفت بطاقات لمراجعتها لاحقًا. " : "Des fiches ont été programmées pour une prochaine révision. "}
                <Link className="font-semibold underline underline-offset-2" href={`/${locale}/dashboard#daily-review`}>
                  {isAr ? "فتح المراجعات" : "Voir mes révisions"}
                </Link>
              </p>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-end sm:self-center">
            {result.passed && (nextLessonHref || assessmentHref) && (
              <Link
                href={(nextLessonHref || assessmentHref)!}
                title={nextLessonHref ? nextLessonTitle : undefined}
                aria-label={
                  nextLessonHref && nextLessonTitle
                    ? `${isAr ? "الدرس التالي" : en ? "Next lesson" : "Leçon suivante"}: ${nextLessonTitle}`
                    : undefined
                }
                className="min-h-11 px-4 py-2 rounded-lg bg-[#2559D6] hover:bg-[#1745B8] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <span>
                  {nextLessonHref
                    ? (isAr ? "الدرس التالي" : en ? "Next lesson" : "Leçon suivante")
                    : (isAr ? "التقييم النهائي" : en ? "Final assessment" : "Évaluation finale")}
                </span>
                <ArrowRight size={14} className="rtl:rotate-180" />
              </Link>
            )}
            <button
              type="button"
              onClick={handleRetry}
              className="min-h-11 px-3.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs whitespace-nowrap"
            >
              <RotateCcw size={13} />
              <span>{isAr ? "إعادة المحاولة" : "Retenter le quiz"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Questions Form */}
      <form onSubmit={handleSubmit} className="space-y-4 sm:space-y-6">
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          {isAr ? "تعذّر إرسال الإجابات. حاول مرة أخرى." : "L’envoi des réponses a échoué. Réessayez."}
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
                  <span className="flex-none h-6 w-6 rounded-md bg-[#0056D2] text-white text-xs font-bold grid place-items-center mt-0.5">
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
                        <span>{isAr ? "صحيح" : "Correct"}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-red-600 bg-red-100/70 px-2 py-0.5 rounded-md">
                        <XCircle size={13} />
                        <span>{isAr ? "غير صحيح" : "Incorrect"}</span>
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

                  let optionBorder = "border-slate-200 hover:border-[#0056D2] bg-white";

                  if (result) {
                    if (isThisCorrect) {
                      optionBorder = "border-emerald-500 bg-emerald-50 text-emerald-950 font-medium";
                    } else if (isChecked && !isThisCorrect) {
                      optionBorder = "border-red-300 bg-red-50 text-red-900";
                    } else {
                      optionBorder = "border-slate-100 bg-slate-50/50 text-slate-600";
                    }
                  } else if (isChecked) {
                    optionBorder = "border-[#0056D2] bg-[#F0F6FF] text-[#0056D2] font-semibold";
                  }

                  return (
                    <label
                      key={opt.id}
                      className={`flex min-h-11 items-center gap-2.5 sm:gap-3 px-2.5 py-2 sm:p-3 rounded-xl border text-xs sm:text-sm cursor-pointer transition-all select-none ${optionBorder}`}
                    >
                      <input
                        type={question.type === "MULTIPLE_CHOICE" ? "checkbox" : "radio"}
                        name={`quiz-${question.id}`}
                        checked={isChecked}
                        onChange={() => handleSelectOption(question, opt.id)}
                        disabled={Boolean(result) || submitting}
                        className="size-5 flex-none accent-[#0056D2]"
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
                      {isAr ? "التفسير البيداغوجي والسريري:" : "Explication pédagogique :"}
                    </strong>
                    {isAr ? qResult?.explanationAr : qResult?.explanationFr}
                  </div>

                  {question.timestampSeconds !== null && (
                    <button
                      type="button"
                      onClick={() => handleSeekVideo(question.timestampSeconds!)}
                      className="text-xs font-semibold text-[#0056D2] hover:text-[#00419e] inline-flex items-center gap-1.5 transition-colors cursor-pointer group"
                    >
                      <Play size={12} className="fill-[#0056D2]" />
                      <span>
                        {isAr ? "شاهد هذا المقطع في الفيديو مجدداً" : "Revoir le passage vidéo explicatif"} (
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
              {Object.keys(selectedAnswers).length}/{questions.length}{" "}
              {isAr ? "أسئلة تمت الإجابة عنها" : "questions renseignées"}
            </span>

            <button
              type="submit"
              disabled={!allAnswered || submitting}
              className="min-h-11 py-2.5 px-5 rounded-xl bg-[#0056D2] hover:bg-[#00419e] disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer shadow-2xs"
            >
              <span>{submitting ? (isAr ? "جارٍ التحقق..." : "Vérification...") : (isAr ? "تأكيد إجاباتي" : "Valider mes réponses")}</span>
              <ArrowRight size={15} className="rtl:rotate-180" />
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
