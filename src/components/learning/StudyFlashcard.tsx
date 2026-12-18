"use client";

import { useRef, useState, type PointerEvent, type ReactNode, type RefObject } from "react";
import { CheckCircle2, ChevronLeft, ChevronRight, RotateCw } from "lucide-react";
import type { Locale } from "@/types";
import type { FlashcardCardStatus, FlashcardDecision } from "@/lib/flashcard-grading";
import { DirectionalIcon } from "@/components/ui/Icon";
import { BidiText } from "@/components/ui/BidiText";
import "./flashcards.css";

export type StudyCardData = {
  id: string;
  question: string;
  answer: string;
  scenario: string | null;
  contextLabel?: string;
  status?: FlashcardCardStatus;
};

type CardSwipeSession = {
  pointerId: number;
  startX: number;
  startY: number;
  startTime: number;
  lock: "pending" | "horizontal" | "vertical" | "passthrough";
  lastDx: number;
};

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function StudyFlashcardStage({
  card,
  cardIndex,
  totalCards,
  flipped,
  onToggleFlip,
  onMove,
  onGrade,
  locale,
  allowStageSwipePassthrough = false,
  flipCardRef,
  submitting = false,
}: {
  card: StudyCardData;
  cardIndex: number;
  totalCards: number;
  flipped: boolean;
  onToggleFlip: () => void;
  onMove: (delta: -1 | 1) => void;
  onGrade: (decision: FlashcardDecision) => void;
  locale: Locale;
  allowStageSwipePassthrough?: boolean;
  flipCardRef?: RefObject<HTMLButtonElement | null>;
  submitting?: boolean;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const localCardRef = useRef<HTMLButtonElement>(null);
  const resolvedCardRef = flipCardRef ?? localCardRef;
  const swipeRef = useRef<CardSwipeSession | null>(null);
  const suppressNextFlipClick = useRef(false);
  const [isCardDragging, setIsCardDragging] = useState(false);
  const [swipeIntent, setSwipeIntent] = useState<FlashcardDecision | null>(null);

  function resetCardDrag() {
    swipeRef.current = null;
    setIsCardDragging(false);
    setSwipeIntent(null);
    if (resolvedCardRef.current) {
      resolvedCardRef.current.style.transform = "";
    }
  }

  function resolveSwipeAction(dx: number): {
    canPassThrough: boolean;
    decision: FlashcardDecision | null;
    moveDelta: -1 | 1 | null;
  } {
    if (flipped) {
      // Back side: swipe toward inline-start = "À revoir", toward inline-end = "Je savais"
      const isReview = ar ? dx > 0 : dx < 0;
      return {
        canPassThrough: false,
        decision: isReview ? "review" : "known",
        moveDelta: null,
      };
    }

    const wantsNext = ar ? dx > 0 : dx < 0;
    const canMoveCard = wantsNext ? cardIndex < totalCards - 1 : cardIndex > 0;
    if (!canMoveCard) {
      return {
        canPassThrough: allowStageSwipePassthrough,
        decision: null,
        moveDelta: null,
      };
    }
    return {
      canPassThrough: false,
      decision: null,
      moveDelta: wantsNext ? 1 : -1,
    };
  }

  function handleStagePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.pointerType === "mouse" || submitting) return;
    if (!flipped && totalCards <= 1) return;
    suppressNextFlipClick.current = false;
    swipeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: performance.now(),
      lock: "pending",
      lastDx: 0,
    };
  }

  function handleStagePointerMove(event: PointerEvent<HTMLDivElement>) {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== event.pointerId) return;
    const dx = event.clientX - swipe.startX;
    const dy = event.clientY - swipe.startY;
    swipe.lastDx = dx;

    if (swipe.lock === "vertical" || swipe.lock === "passthrough") return;

    if (swipe.lock === "pending") {
      if (Math.hypot(dx, dy) < 10) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        swipe.lock = "vertical";
        return;
      }
      const action = resolveSwipeAction(dx);
      if (action.canPassThrough) {
        swipe.lock = "passthrough";
        return;
      }
      swipe.lock = "horizontal";
      suppressNextFlipClick.current = true;
      setIsCardDragging(true);
      event.stopPropagation();
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore pointer capture errors
      }
    }

    if (swipe.lock === "horizontal") {
      event.stopPropagation();
      const action = resolveSwipeAction(dx);
      if (flipped && Math.abs(dx) >= 18) {
        setSwipeIntent(action.decision);
      } else {
        setSwipeIntent(null);
      }
      if (!prefersReducedMotion() && resolvedCardRef.current) {
        const damped = action.decision || action.moveDelta ? dx * 0.65 : dx * 0.2;
        resolvedCardRef.current.style.transform = `translate3d(${damped}px, 0, 0)`;
      }
    }
  }

  function handleStagePointerUpOrCancel(event: PointerEvent<HTMLDivElement>) {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== event.pointerId) return;
    const wasHorizontal = swipe.lock === "horizontal";
    const dx = event.type !== "pointercancel" ? event.clientX - swipe.startX : swipe.lastDx;
    const elapsed = Math.max(1, performance.now() - swipe.startTime);

    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore release failures
    }

    resetCardDrag();
    if (!wasHorizontal) return;
    event.stopPropagation();

    const width = event.currentTarget.clientWidth || 300;
    const threshold = Math.min(56, width * 0.18);
    const velocity = Math.abs(dx) / elapsed;
    if (event.type !== "pointercancel" && (Math.abs(dx) >= threshold || velocity > 0.25)) {
      const action = resolveSwipeAction(dx);
      if (action.decision) {
        onGrade(action.decision);
      } else if (action.moveDelta) {
        onMove(action.moveDelta);
      }
    }
  }

  const currentStatus = card.status ?? "unseen";

  return (
    <div
      className={`lesson-recall-stage${totalCards - cardIndex > 1 ? " has-deck-depth" : ""}`}
      data-recall-swipe-area
      data-swipe-intent={swipeIntent ?? undefined}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUpOrCancel}
      onPointerCancel={handleStagePointerUpOrCancel}
    >
      <button
        ref={resolvedCardRef}
        type="button"
        data-recall-flip
        aria-pressed={flipped}
        onClick={() => {
          if (suppressNextFlipClick.current) {
            suppressNextFlipClick.current = false;
            return;
          }
          onToggleFlip();
        }}
        className={`lesson-recall-flipcard ${flipped ? "is-flipped" : ""}${
          isCardDragging ? " is-dragging" : ""
        }`}
      >
        <div key={card.id} className="lesson-recall-flipcard-inner">
          {/* Front Face (Question) */}
          <div
            className="lesson-recall-face lesson-recall-front"
            aria-hidden={flipped}
            style={flipped ? { visibility: "hidden" } : undefined}
          >
            <div className="lesson-recall-face-top">
              <div className="lesson-recall-face-badges">
                <span className="lesson-recall-face-badge">
                  {ar ? "السؤال" : en ? "Question" : "Question"}
                </span>
                {card.contextLabel && (
                  <span className="lesson-recall-context-tag" title={card.contextLabel}>
                    <BidiText text={card.contextLabel} rtl={ar} />
                  </span>
                )}
              </div>
              {currentStatus === "understood" ? (
                <span className="lesson-recall-status-pill is-understood">
                  {ar ? "معروفة" : en ? "Known" : "Sue"}
                </span>
              ) : currentStatus === "review" ? (
                <span className="lesson-recall-status-pill is-review">
                  {ar ? "تحتاج مراجعة" : en ? "To review" : "À revoir"}
                </span>
              ) : null}
            </div>

            <div className="lesson-recall-front-body">
              <strong className="lesson-recall-question">
                <BidiText text={card.question} rtl={ar} />
              </strong>
            </div>

            <span className="lesson-recall-flip-cue">
              <RotateCw size={15} aria-hidden="true" />
              <span className="lesson-recall-hint-desktop">
                {ar
                  ? "انقر أو اضغط مسافة لقلب البطاقة"
                  : en
                    ? "Click or press Space to flip"
                    : "Cliquez ou appuyez sur Espace"}
              </span>
              <span className="lesson-recall-hint-touch">
                {ar ? "المس البطاقة" : en ? "Tap the card" : "Touchez la carte"}
              </span>
            </span>
          </div>

          {/* Back Face (Answer + Field Example) */}
          <div
            className="lesson-recall-face lesson-recall-back"
            aria-hidden={!flipped}
            style={!flipped ? { visibility: "hidden" } : undefined}
          >
            <div className="lesson-recall-face-top">
              <span className="lesson-recall-face-badge is-back">
                {ar ? "الإجابة" : en ? "Answer" : "Réponse"}
              </span>
              <span className="lesson-recall-flip-cue-inline">
                <RotateCw size={14} aria-hidden="true" />
                <span>{ar ? "العودة للسؤال" : en ? "Question" : "Voir la question"}</span>
              </span>
            </div>

            <div className="lesson-recall-back-body">
              <p className="lesson-recall-answer">
                <BidiText text={card.answer} rtl={ar} />
              </p>
              {card.scenario && (
                <div className="recall-example">
                  <strong>{ar ? "مثال تطبيقي:" : en ? "Field example:" : "Mise en situation :"}</strong>{" "}
                  <span>
                    <BidiText text={card.scenario} rtl={ar} />
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      </button>
    </div>
  );
}

export function StudyFlashcardControls({
  locale,
  flipped,
  canGoPrevious,
  canGoNext,
  onPrevious,
  onNext,
  onGrade,
  submitting = false,
}: {
  locale: Locale;
  flipped: boolean;
  canGoPrevious: boolean;
  canGoNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onGrade: (decision: FlashcardDecision) => void;
  submitting?: boolean;
}) {
  const ar = locale === "ar";
  const en = locale === "en";

  return (
    <div className="lesson-recall-controls" data-recall-controls>
      <button
        type="button"
        className="lesson-recall-nav-btn lesson-recall-prev-btn"
        disabled={!canGoPrevious || submitting}
        onClick={onPrevious}
        aria-label={ar ? "البطاقة السابقة" : en ? "Previous card" : "Carte précédente"}
      >
        <DirectionalIcon icon={ChevronLeft} size={16} />
        <span className="lesson-recall-nav-label">
          {ar ? "السابق" : en ? "Previous" : "Précédente"}
        </span>
      </button>

      {!flipped && (
        <span className="lesson-recall-kbd-legend" aria-hidden="true">
          <bdi dir="ltr">← →</bdi>{" "}
          {ar ? "للتنقل" : en ? "navigate" : "naviguer"}
        </span>
      )}

      <div className="lesson-recall-right-slot">
        {flipped ? (
          <div className="lesson-recall-selfcheck">
            <button
              type="button"
              disabled={submitting}
              className="lesson-recall-check-btn is-review"
              onClick={() => onGrade("review")}
            >
              {ar ? "تحتاج مراجعة" : en ? "Review again" : "À revoir"}
            </button>
            <button
              type="button"
              disabled={submitting}
              className="lesson-recall-check-btn is-understood"
              onClick={() => onGrade("known")}
            >
              <CheckCircle2 size={15} aria-hidden="true" />
              <span>{ar ? "كنت أعرفها" : en ? "I knew it" : "Je savais"}</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="lesson-recall-nav-btn lesson-recall-next-btn"
            disabled={!canGoNext || submitting}
            onClick={onNext}
            aria-label={ar ? "البطاقة التالية" : en ? "Next card" : "Carte suivante"}
          >
            <span className="lesson-recall-nav-label">
              {ar ? "التالي" : en ? "Next" : "Suivante"}
            </span>
            <DirectionalIcon icon={ChevronRight} size={16} />
          </button>
        )}
      </div>
    </div>
  );
}

export function StudyFlashcardSummary({
  locale,
  knownCount,
  reviewCount,
  primaryAction,
  onRestart,
}: {
  locale: Locale;
  knownCount: number;
  reviewCount: number;
  primaryAction?: ReactNode;
  onRestart: () => void;
}) {
  const ar = locale === "ar";
  const en = locale === "en";

  const summaryLine = ar
    ? `${knownCount} معروفة، ${reviewCount} للمراجعة`
    : en
      ? `${knownCount} known, ${reviewCount} to review`
      : `${knownCount} ${knownCount > 1 ? "sues" : "sue"}, ${reviewCount} à revoir`;

  return (
    <div className="lesson-recall-summary-card" data-recall-summary role="status" aria-live="polite">
      <div className="lesson-recall-summary-icon" aria-hidden="true">
        <CheckCircle2 size={26} />
      </div>

      <h3 className="lesson-recall-summary-title">
        {ar ? "اكتملت المراجعة" : en ? "Deck complete" : "Série terminée"}
      </h3>

      <p className="lesson-recall-summary-counts">
        <BidiText text={summaryLine} rtl={ar} />
      </p>

      <div className="lesson-recall-summary-pills">
        <span className="lesson-recall-status-pill is-understood">
          {ar ? `${knownCount} معروفة` : en ? `${knownCount} known` : `${knownCount} ${knownCount > 1 ? "sues" : "sue"}`}
        </span>
        <span className="lesson-recall-status-pill is-review">
          {ar ? `${reviewCount} للمراجعة` : en ? `${reviewCount} to review` : `${reviewCount} à revoir`}
        </span>
      </div>

      <div className="lesson-recall-summary-actions">
        <button type="button" className="lesson-recall-mode-btn" onClick={onRestart}>
          <RotateCw size={15} aria-hidden="true" />
          <span>{ar ? "إعادة المراجعة" : en ? "Review again" : "Revoir la série"}</span>
        </button>
        {primaryAction}
      </div>
    </div>
  );
}
