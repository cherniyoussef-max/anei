"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  ArrowRight,
  CheckCircle2,
  Layers,
  Maximize2,
  MoreHorizontal,
} from "lucide-react";
import type { Locale } from "@/types";
import {
  buildInitialCardStatuses,
  mapDecisionToSm2Grade,
  summarizeDeckStatuses,
  type FlashcardCardStatus,
  type FlashcardDecision,
} from "@/lib/flashcard-grading";
import { DirectionalIcon } from "@/components/ui/Icon";
import { BidiText } from "@/components/ui/BidiText";
import { useLessonStageOptional } from "./LessonStageContext";
import {
  StudyFlashcardControls,
  StudyFlashcardStage,
  StudyFlashcardSummary,
  type StudyCardData,
} from "./StudyFlashcard";
import "./flashcards.css";

export type RecallCard = {
  id: string;
  conceptFr: string;
  conceptAr: string;
  definitionFr: string;
  definitionAr: string;
  contextScenarioFr: string | null;
  contextScenarioAr: string | null;
  lastGrade?: number | null;
};

export function LessonRecall({
  cards,
  locale,
  hasPractice = false,
  onContinueToQuiz,
}: {
  cards: RecallCard[];
  locale: Locale;
  hasPractice?: boolean;
  onContinueToQuiz?: () => void;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const stageCtx = useLessonStageOptional();

  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [deckCompleted, setDeckCompleted] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [statuses, setStatuses] = useState<Record<string, FlashcardCardStatus>>(() =>
    buildInitialCardStatuses(cards),
  );
  const [failedSaves, setFailedSaves] = useState<Record<string, FlashcardDecision>>({});
  const [retryingSaves, setRetryingSaves] = useState(false);

  const flipCardRef = useRef<HTMLButtonElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);

  const isFullscreen = stageCtx?.isFullscreen ?? false;

  // Entering full screen hides the button that had focus; keep keyboard users inside the deck.
  useEffect(() => {
    if (!isFullscreen) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      const lost = !active || active === document.body || !active.isConnected;
      const card = flipCardRef.current;
      if (lost && card && !card.closest("[inert]")) card.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [isFullscreen]);

  // Close overflow menu on outside pointerdown or Escape.
  useEffect(() => {
    if (!moreMenuOpen) return;
    const handlePointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (moreMenuRef.current?.contains(target)) return;
      setMoreMenuOpen(false);
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setMoreMenuOpen(false);
        moreBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [moreMenuOpen]);

  const activeIndex = Math.min(index, Math.max(0, cards.length - 1));
  const currentCard = cards[activeIndex];
  const { knownCount: understoodCount, reviewCount } = summarizeDeckStatuses(cards, statuses);

  const goToCard = useCallback(
    (nextIndex: number) => {
      const bounded = Math.max(0, Math.min(cards.length - 1, nextIndex));
      setDeckCompleted(false);
      setIndex(bounded);
      setFlipped(false);
    },
    [cards.length],
  );

  if (!cards.length || !currentCard) return null;

  async function persistCardReview(cardId: string, decision: FlashcardDecision): Promise<boolean> {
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
  }

  async function retryFailedSaves() {
    const entries = Object.entries(failedSaves);
    if (!entries.length || retryingSaves) return;
    setRetryingSaves(true);
    try {
      await Promise.all(entries.map(([cardId, decision]) => persistCardReview(cardId, decision)));
    } finally {
      setRetryingSaves(false);
    }
  }

  function markCard(decision: FlashcardDecision) {
    const cardId = currentCard.id;
    const nextStatus: FlashcardCardStatus = decision === "known" ? "understood" : "review";
    setStatuses((prev) => ({ ...prev, [cardId]: nextStatus }));
    void persistCardReview(cardId, decision);

    if (activeIndex + 1 < cards.length) {
      setIndex(activeIndex + 1);
      setFlipped(false);
    } else {
      setFlipped(false);
      setDeckCompleted(true);
    }
  }

  function handleContinueToQuiz(event?: React.MouseEvent<HTMLAnchorElement | HTMLButtonElement>) {
    if (onContinueToQuiz) {
      event?.preventDefault();
      onContinueToQuiz();
      return;
    }
    if (stageCtx) {
      event?.preventDefault();
      stageCtx.goToStage("quiz", { focusPanel: true });
    }
  }

  function handleDeckKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (showAll || deckCompleted) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('[role="tab"], [role="menu"]')) return;

    if (event.key === " " || event.code === "Space") {
      if (target && (target.tagName === "BUTTON" || target.tagName === "A")) {
        return;
      }
      event.preventDefault();
      setFlipped((prev) => !prev);
      return;
    }

    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      const wantsForward = event.key === "ArrowRight" ? !ar : ar;
      if (flipped) {
        markCard(wantsForward ? "known" : "review");
      } else {
        goToCard(activeIndex + (wantsForward ? 1 : -1));
      }
    }
  }

  const cardData: StudyCardData = {
    id: currentCard.id,
    question: ar ? currentCard.conceptAr : currentCard.conceptFr,
    answer: ar ? currentCard.definitionAr : currentCard.definitionFr,
    scenario: ar ? currentCard.contextScenarioAr : currentCard.contextScenarioFr,
    status: statuses[currentCard.id] ?? "unseen",
  };

  const progressPercent = deckCompleted
    ? 100
    : Math.round(((activeIndex + 1) / cards.length) * 100);

  const isRecallActive = !stageCtx || stageCtx.activeStage === "recall";

  const quietQuizLink = (hasPractice || stageCtx) && (onContinueToQuiz || hasPractice) ? (
    <div className="lesson-recall-quiet-footer">
      <button
        type="button"
        data-stage-primary-cta={isRecallActive ? "" : undefined}
        className="lesson-recall-quiet-quiz-link"
        onClick={handleContinueToQuiz}
      >
        <span>
          {ar
            ? "الانتقال إلى الاختبار"
            : en
              ? "Continue to quiz"
              : "Passer au quiz"}
        </span>
        <DirectionalIcon icon={ArrowRight} size={15} />
      </button>
    </div>
  ) : null;

  const summaryPrimaryAction =
    hasPractice || onContinueToQuiz ? (
      <button
        type="button"
        data-stage-primary-cta={isRecallActive ? "" : undefined}
        className="lesson-recall-summary-cta"
        onClick={handleContinueToQuiz}
      >
        <span>
          {ar
            ? "المتابعة إلى الاختبار"
            : en
              ? "Continue to quiz"
              : "Continuer vers le quiz"}
        </span>
        <DirectionalIcon icon={ArrowRight} size={16} />
      </button>
    ) : null;

  const failedSaveCount = Object.keys(failedSaves).length;
  const saveWarningBanner = failedSaveCount > 0 ? (
    <div
      className="lesson-recall-save-warning"
      role="status"
      aria-live="polite"
      data-recall-save-warning
    >
      <span>
        {ar
          ? failedSaveCount > 1
            ? `لم يتم حفظ ${failedSaveCount} بطاقات، أعد المحاولة`
            : "لم يتم الحفظ، أعد المحاولة"
          : en
            ? failedSaveCount > 1
              ? `${failedSaveCount} cards not saved, try again`
              : "Not saved, try again"
            : failedSaveCount > 1
              ? `${failedSaveCount} cartes non enregistrées, réessayez`
              : "Non enregistré, réessayez"}
      </span>
      <button
        type="button"
        className="lesson-recall-save-retry"
        data-recall-save-retry
        disabled={retryingSaves}
        onClick={() => void retryFailedSaves()}
      >
        {ar
          ? retryingSaves
            ? "جارٍ الحفظ..."
            : "إعادة المحاولة"
          : en
            ? retryingSaves
              ? "Saving..."
              : "Retry"
            : retryingSaves
              ? "Enregistrement..."
              : "Réessayer"}
      </button>
    </div>
  ) : null;

  return (
    <section
      className={`lesson-recall flashcard-deck-root${isFullscreen ? " is-stage-fullscreen" : ""}`}
      id="lesson-recall"
      tabIndex={-1}
      aria-labelledby="lesson-recall-title"
      data-fullscreen={isFullscreen ? "true" : "false"}
      onKeyDown={handleDeckKeyDown}
    >
      <div className="lesson-recall-head">
        <div className="lesson-recall-head-title">
          <h2 id="lesson-recall-title">
            {ar ? "استرجع ما تعلّمته" : en ? "Recall what you learned" : "Rappelez-vous l’essentiel"}
          </h2>
          <span className="lesson-recall-counter" aria-live="polite">
            <CheckCircle2 size={14} aria-hidden="true" />
            <span>
              <bdi dir="ltr">
                {understoodCount} / {cards.length}
              </bdi>{" "}
              {ar ? "مفهومة" : en ? "understood" : "comprises"}
            </span>
          </span>
        </div>

        <div className="lesson-recall-meta" ref={moreMenuRef}>
          {showAll ? (
            <button
              type="button"
              className="lesson-recall-mode-btn"
              onClick={() => setShowAll(false)}
              aria-pressed={true}
            >
              <Layers size={14} aria-hidden="true" />
              <span>{ar ? "بطاقة واحدة" : en ? "Card deck" : "Mode carte"}</span>
            </button>
          ) : (
            (cards.length > 1 || (stageCtx && !isFullscreen)) && (
              <div className="lesson-recall-more-wrap">
                <button
                  ref={moreBtnRef}
                  type="button"
                  className="lesson-recall-more-btn"
                  data-recall-more-menu-trigger
                  aria-haspopup="menu"
                  aria-expanded={moreMenuOpen}
                  aria-label={ar ? "خيارات البطاقات" : en ? "Flashcard options" : "Options des cartes"}
                  onClick={() => setMoreMenuOpen((open) => !open)}
                >
                  <MoreHorizontal size={18} aria-hidden="true" />
                </button>

                {moreMenuOpen && (
                  <div
                    className="lesson-recall-more-menu"
                    role="menu"
                    aria-label={ar ? "خيارات البطاقات" : en ? "Flashcard options" : "Options des cartes"}
                  >
                    {cards.length > 1 && (
                      <button
                        type="button"
                        role="menuitem"
                        className="lesson-recall-more-item"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          setShowAll(true);
                        }}
                      >
                        <Layers size={15} aria-hidden="true" />
                        <span>
                          {ar ? "عرض كل البطاقات" : en ? "View all cards" : "Toutes les cartes"}
                        </span>
                      </button>
                    )}
                    {stageCtx && !isFullscreen && (
                      <button
                        type="button"
                        role="menuitem"
                        className="lesson-recall-more-item"
                        data-recall-fullscreen-toggle
                        onClick={() => {
                          setMoreMenuOpen(false);
                          setShowAll(false);
                          void stageCtx.toggleFullscreen().then(() => {
                            requestAnimationFrame(() => {
                              flipCardRef.current?.focus({ preventScroll: true });
                            });
                          });
                        }}
                      >
                        <Maximize2 size={15} aria-hidden="true" />
                        <span>{ar ? "ملء الشاشة" : en ? "Full screen" : "Plein écran"}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          )}
        </div>
      </div>

      {saveWarningBanner}

      {!showAll ? (
        <div className="flashcard-deck-column">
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
                ar
                  ? `البطاقة ${activeIndex + 1} من ${cards.length}`
                  : en
                    ? `Card ${activeIndex + 1} of ${cards.length}`
                    : `Carte ${activeIndex + 1} sur ${cards.length}`
              }
            >
              {activeIndex + 1} / {cards.length}
            </span>
          </div>

          {deckCompleted ? (
            <StudyFlashcardSummary
              locale={locale}
              knownCount={understoodCount}
              reviewCount={reviewCount}
              primaryAction={summaryPrimaryAction}
              onRestart={() => goToCard(0)}
            />
          ) : (
            <>
              <StudyFlashcardStage
                card={cardData}
                cardIndex={activeIndex}
                totalCards={cards.length}
                flipped={flipped}
                onToggleFlip={() => setFlipped((prev) => !prev)}
                onMove={(delta) => goToCard(activeIndex + delta)}
                onGrade={markCard}
                locale={locale}
                allowStageSwipePassthrough={!isFullscreen}
                flipCardRef={flipCardRef}
              />

              <StudyFlashcardControls
                locale={locale}
                flipped={flipped}
                canGoPrevious={activeIndex > 0}
                canGoNext={activeIndex < cards.length - 1}
                onPrevious={() => goToCard(activeIndex - 1)}
                onNext={() => goToCard(activeIndex + 1)}
                onGrade={markCard}
              />

              {quietQuizLink}
            </>
          )}
        </div>
      ) : (
        <>
          <ul className="lesson-recall-grid">
            {cards.map((card, cardIdx) => {
              const status = statuses[card.id] ?? "unseen";
              const question = ar ? card.conceptAr : card.conceptFr;
              const answer = ar ? card.definitionAr : card.definitionFr;
              const scenario = ar ? card.contextScenarioAr : card.contextScenarioFr;

              return (
                <li key={card.id} className="lesson-recall-mini-card">
                  <div className="lesson-recall-face-top">
                    <span className="lesson-recall-face-badge">
                      <bdi dir="ltr">
                        {cardIdx + 1} / {cards.length}
                      </bdi>
                    </span>
                    {status === "understood" ? (
                      <span className="lesson-recall-status-pill is-understood">
                        {ar ? "معروفة" : en ? "Known" : "Sue"}
                      </span>
                    ) : status === "review" ? (
                      <span className="lesson-recall-status-pill is-review">
                        {ar ? "تحتاج مراجعة" : en ? "To review" : "À revoir"}
                      </span>
                    ) : null}
                  </div>
                  <strong className="lesson-recall-mini-question">
                    <BidiText text={question} rtl={ar} />
                  </strong>
                  <div className="lesson-recall-mini-answer">
                    <p>
                      <BidiText text={answer} rtl={ar} />
                    </p>
                    {scenario && (
                      <p className="recall-example">
                        <strong>{ar ? "مثال تطبيقي:" : en ? "Field example:" : "Mise en situation :"}</strong>{" "}
                        <BidiText text={scenario} rtl={ar} />
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {quietQuizLink}
        </>
      )}
    </section>
  );
}
