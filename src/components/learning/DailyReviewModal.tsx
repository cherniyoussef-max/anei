"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { BookOpen, Check, X } from "lucide-react";
import type { Locale } from "@/types";
import {
  mapDecisionToSm2Grade,
  summarizeDeckStatuses,
  type FlashcardCardStatus,
  type FlashcardDecision,
} from "@/lib/flashcard-grading";
import {
  StudyFlashcardControls,
  StudyFlashcardStage,
  StudyFlashcardSummary,
  type StudyCardData,
} from "./StudyFlashcard";
import "./flashcards.css";

export type DailyReviewCard = {
  cardId: string;
  conceptFr: string;
  conceptAr: string;
  definitionFr: string;
  definitionAr: string;
  contextScenarioFr: string | null;
  contextScenarioAr: string | null;
  lessonTitleFr: string;
  lessonTitleAr: string;
  courseSlug: string;
};

interface DailyReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  locale: Locale;
  initialCards?: DailyReviewCard[];
}

export function DailyReviewModal({
  isOpen,
  onClose,
  locale,
  initialCards,
}: DailyReviewModalProps) {
  if (!isOpen || typeof document === "undefined") return null;
  return createPortal(
    <DailyReviewModalSession
      onClose={onClose}
      locale={locale}
      initialCards={initialCards}
    />,
    document.body,
  );
}

function DailyReviewModalSession({
  onClose,
  locale,
  initialCards,
}: Omit<DailyReviewModalProps, "isOpen">) {
  const router = useRouter();
  const isAr = locale === "ar";
  const isEn = locale === "en";

  const [cards, setCards] = useState<DailyReviewCard[]>(initialCards ?? []);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sessionCompleted, setSessionCompleted] = useState(false);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [statuses, setStatuses] = useState<Record<string, FlashcardCardStatus>>({});
  const [failedSaves, setFailedSaves] = useState<Record<string, FlashcardDecision>>({});
  const [retryingSaves, setRetryingSaves] = useState(false);
  const [loading, setLoading] = useState(initialCards === undefined);

  const flipCardRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (initialCards !== undefined) return;

    let mounted = true;
    fetch("/api/learning/reviews")
      .then((res) => res.json())
      .then((data) => {
        if (!mounted) return;
        if (data.cards && Array.isArray(data.cards)) {
          setCards(data.cards);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [initialCards]);

  const handleClose = useCallback(() => {
    if (reviewedCount > 0) {
      router.refresh();
    }
    onClose();
  }, [onClose, reviewedCount, router]);

  const activeIndex = Math.min(currentIndex, Math.max(0, cards.length - 1));
  const currentCard = cards[activeIndex];

  const handleMove = useCallback(
    (delta: -1 | 1) => {
      if (cards.length <= 1) return;
      const nextIdx = Math.max(0, Math.min(cards.length - 1, activeIndex + delta));
      if (nextIdx !== activeIndex) {
        setCurrentIndex(nextIdx);
        setIsFlipped(false);
      }
    },
    [activeIndex, cards.length],
  );

  const persistReview = useCallback(async (cardId: string, decision: FlashcardDecision) => {
    const grade = mapDecisionToSm2Grade(decision);
    try {
      const res = await fetch("/api/learning/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        body: JSON.stringify({ cardId, grade }),
      });
      if (!res.ok) {
        setFailedSaves((prev) => ({ ...prev, [cardId]: decision }));
        return false;
      }
      setFailedSaves((prev) => {
        if (!(cardId in prev)) return prev;
        const next = { ...prev };
        delete next[cardId];
        return next;
      });
      return true;
    } catch {
      setFailedSaves((prev) => ({ ...prev, [cardId]: decision }));
      return false;
    }
  }, []);

  const retryFailedSaves = useCallback(async () => {
    const entries = Object.entries(failedSaves);
    if (!entries.length || retryingSaves) return;
    setRetryingSaves(true);
    try {
      await Promise.all(entries.map(([cardId, decision]) => persistReview(cardId, decision)));
    } finally {
      setRetryingSaves(false);
    }
  }, [failedSaves, persistReview, retryingSaves]);

  const handleGrade = useCallback(
    async (decision: FlashcardDecision) => {
      if (!currentCard || submitting) return;

      const cardId = currentCard.cardId;
      const nextStatus: FlashcardCardStatus = decision === "known" ? "understood" : "review";

      setSubmitting(true);
      setStatuses((prev) => ({ ...prev, [cardId]: nextStatus }));
      setReviewedCount((prev) => prev + 1);

      if (activeIndex + 1 < cards.length) {
        setCurrentIndex(activeIndex + 1);
        setIsFlipped(false);
      } else {
        setIsFlipped(false);
        setSessionCompleted(true);
      }

      try {
        await persistReview(cardId, decision);
      } finally {
        setSubmitting(false);
      }
    },
    [activeIndex, cards.length, currentCard, persistReview, submitting],
  );

  // Keyboard navigation: Space = flip, ArrowLeft / ArrowRight = move or grade, Esc = close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleClose();
        return;
      }
      if (sessionCompleted || loading || !currentCard) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;

      const target = e.target as HTMLElement | null;
      if (e.key === " " || e.code === "Space") {
        if (target && (target.tagName === "BUTTON" || target.tagName === "A")) return;
        e.preventDefault();
        setIsFlipped((prev) => !prev);
        return;
      }

      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        const wantsForward = e.key === "ArrowRight" ? !isAr : isAr;
        if (isFlipped && !submitting) {
          void handleGrade(wantsForward ? "known" : "review");
        } else if (!isFlipped) {
          handleMove(wantsForward ? 1 : -1);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    currentCard,
    handleClose,
    handleGrade,
    handleMove,
    isAr,
    isFlipped,
    loading,
    sessionCompleted,
    submitting,
  ]);

  const deckCards = cards.map((c) => ({ id: c.cardId }));
  const { knownCount, reviewCount } = summarizeDeckStatuses(deckCards, statuses);

  const studyCard: StudyCardData | null = currentCard
    ? {
        id: currentCard.cardId,
        question: isAr ? currentCard.conceptAr : currentCard.conceptFr,
        answer: isAr ? currentCard.definitionAr : currentCard.definitionFr,
        scenario: isAr ? currentCard.contextScenarioAr : currentCard.contextScenarioFr,
        contextLabel: isAr ? currentCard.lessonTitleAr : currentCard.lessonTitleFr,
        status: statuses[currentCard.cardId] ?? "unseen",
      }
    : null;

  const progressPercent = sessionCompleted
    ? 100
    : cards.length > 0
      ? Math.round(((activeIndex + 1) / cards.length) * 100)
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center overflow-y-auto p-3 sm:p-4 bg-[var(--brand-navy,#0b1f4b)]/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="daily-review-modal-title"
    >
      <div className="relative my-auto w-full max-w-2xl bg-[var(--surface-card,#ffffff)] rounded-2xl shadow-2xl border border-[var(--border-warm,#e5dfd3)] overflow-hidden flex flex-col max-h-[calc(100dvh-24px)] sm:max-h-[92dvh]">
        {/* Header */}
        <div className="flex flex-none items-center justify-between px-4 sm:px-5 py-3 sm:py-3.5 border-b border-[var(--coursera-hairline,#e2e8f0)] bg-[var(--coursera-bg,#f8fafc)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-[10px] bg-[var(--coursera-blue-tint,#f0f6ff)] border border-[var(--coursera-blue-border,#c1cbdb)] text-[var(--coursera-blue,#0056d2)] flex items-center justify-center flex-none">
              <BookOpen size={18} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="daily-review-modal-title"
                className="text-sm sm:text-base font-bold text-[var(--text-primary-warm,#0b1f4b)] truncate"
              >
                {isAr ? "مراجعة اليوم" : isEn ? "Daily review" : "Révision du jour"}
              </h2>
              <p className="text-xs text-[var(--text-muted-warm,#586375)] truncate m-0">
                {isAr
                  ? "ثبّت المفاهيم الأساسية لدروسك"
                  : isEn
                    ? "Consolidate key concepts from your lessons"
                    : "Consolidez les notions clés de vos leçons"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="min-h-[44px] min-w-[44px] rounded-full grid place-items-center text-[var(--text-muted-warm,#586375)] hover:text-[var(--text-primary-warm,#0b1f4b)] hover:bg-[var(--coursera-hairline,#e2e8f0)]/60 transition-colors flex-none"
            aria-label={isAr ? "إغلاق" : isEn ? "Close" : "Fermer"}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1">
          {loading ? (
            <div className="py-16 text-center text-[var(--text-muted-warm,#586375)] space-y-2">
              <BookOpen className="mx-auto h-8 w-8 animate-pulse text-[var(--coursera-blue,#0056d2)]" />
              <p className="text-sm">
                {isAr
                  ? "جارٍ تحضير بطاقات اليوم..."
                  : isEn
                    ? "Preparing today's cards..."
                    : "Préparation de vos cartes du jour..."}
              </p>
            </div>
          ) : cards.length === 0 ? (
            <div className="py-10 text-center space-y-4">
              <div className="h-14 w-14 mx-auto rounded-xl bg-[var(--coursera-green-tint,#e0f4dc)] text-[var(--coursera-green,#197d12)] border border-[var(--coursera-green-border,#bce6b5)] grid place-items-center">
                <Check size={28} strokeWidth={2.5} aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-bold text-[var(--text-primary-warm,#0b1f4b)]">
                  {isAr
                    ? "لا توجد بطاقات للمراجعة اليوم"
                    : isEn
                      ? "No cards due for review today"
                      : "Aucune carte à revoir aujourd’hui"}
                </h3>
                <p className="text-sm text-[var(--text-muted-warm,#586375)] max-w-md mx-auto leading-relaxed">
                  {isAr
                    ? "جميع مفاهيمك التدريبية محدثة. واصل دراسة دروسك لإضافة بطاقات جديدة."
                    : isEn
                      ? "All your concepts are up to date. Continue your lessons to unlock more cards."
                      : "Toutes vos notions sont à jour. Poursuivez vos leçons pour débloquer de nouvelles cartes."}
                </p>
              </div>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={handleClose}
                  className="lesson-recall-summary-cta"
                >
                  <span>
                    {isAr ? "العودة إلى لوحة المتابعة" : isEn ? "Close and continue" : "Fermer et continuer"}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flashcard-deck-root">
              <div className="flashcard-deck-column is-modal">
                <div className="lesson-recall-progress-row">
                  <div className="lesson-recall-progress-track" aria-hidden="true">
                    <span
                      className="lesson-recall-progress-fill"
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                  <span
                    className="lesson-recall-step"
                    dir="ltr"
                    aria-label={
                      isAr
                        ? `البطاقة ${activeIndex + 1} من ${cards.length}`
                        : isEn
                          ? `Card ${activeIndex + 1} of ${cards.length}`
                          : `Carte ${activeIndex + 1} sur ${cards.length}`
                    }
                  >
                    {activeIndex + 1} / {cards.length}
                  </span>
                </div>

                {Object.keys(failedSaves).length > 0 && (
                  <div
                    className="lesson-recall-save-warning"
                    role="status"
                    aria-live="polite"
                    data-recall-save-warning
                  >
                    <span>
                      {isAr
                        ? Object.keys(failedSaves).length > 1
                          ? `لم يتم حفظ ${Object.keys(failedSaves).length} بطاقات، أعد المحاولة`
                          : "لم يتم الحفظ، أعد المحاولة"
                        : isEn
                          ? Object.keys(failedSaves).length > 1
                            ? `${Object.keys(failedSaves).length} cards not saved, try again`
                            : "Not saved, try again"
                          : Object.keys(failedSaves).length > 1
                            ? `${Object.keys(failedSaves).length} cartes non enregistrées, réessayez`
                            : "Non enregistré, réessayez"}
                    </span>
                    <button
                      type="button"
                      className="lesson-recall-save-retry"
                      data-recall-save-retry
                      disabled={retryingSaves}
                      onClick={() => void retryFailedSaves()}
                    >
                      {isAr
                        ? retryingSaves
                          ? "جارٍ الحفظ..."
                          : "إعادة المحاولة"
                        : isEn
                          ? retryingSaves
                            ? "Saving..."
                            : "Retry"
                          : retryingSaves
                            ? "Enregistrement..."
                            : "Réessayer"}
                    </button>
                  </div>
                )}

                {sessionCompleted ? (
                  <StudyFlashcardSummary
                    locale={locale}
                    knownCount={knownCount}
                    reviewCount={reviewCount}
                    onRestart={() => {
                      setSessionCompleted(false);
                      setCurrentIndex(0);
                      setIsFlipped(false);
                    }}
                    primaryAction={
                      <button
                        type="button"
                        onClick={handleClose}
                        className="lesson-recall-summary-cta"
                      >
                        <span>
                          {isAr
                            ? "العودة إلى لوحة المتابعة"
                            : isEn
                              ? "Close and continue"
                              : "Fermer et continuer"}
                        </span>
                      </button>
                    }
                  />
                ) : studyCard ? (
                  <>
                    <StudyFlashcardStage
                      card={studyCard}
                      cardIndex={activeIndex}
                      totalCards={cards.length}
                      flipped={isFlipped}
                      onToggleFlip={() => setIsFlipped((prev) => !prev)}
                      onMove={handleMove}
                      onGrade={(decision) => void handleGrade(decision)}
                      locale={locale}
                      flipCardRef={flipCardRef}
                      submitting={submitting}
                    />

                    <StudyFlashcardControls
                      locale={locale}
                      flipped={isFlipped}
                      canGoPrevious={activeIndex > 0}
                      canGoNext={activeIndex < cards.length - 1}
                      onPrevious={() => handleMove(-1)}
                      onNext={() => handleMove(1)}
                      onGrade={(decision) => void handleGrade(decision)}
                      submitting={submitting}
                    />
                  </>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
