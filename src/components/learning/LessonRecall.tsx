"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Layers,
  Maximize2,
  RotateCw,
} from "lucide-react";
import type { Locale } from "@/types";
import { useLessonStageOptional } from "./LessonStageContext";

export type RecallCard = {
  id: string;
  conceptFr: string;
  conceptAr: string;
  definitionFr: string;
  definitionAr: string;
  contextScenarioFr: string | null;
  contextScenarioAr: string | null;
};

type CardStatus = "unseen" | "review" | "understood";

type CardSwipeSession = {
  pointerId: number;
  startX: number;
  startY: number;
  startTime: number;
  lock: "pending" | "horizontal" | "vertical" | "passthrough";
  lastDx: number;
};

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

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
  const [statuses, setStatuses] = useState<Record<string, CardStatus>>({});
  const [flippedAllIds, setFlippedAllIds] = useState<Record<string, boolean>>({});
  const [isCardDragging, setIsCardDragging] = useState(false);

  const flipCardRef = useRef<HTMLButtonElement>(null);
  const swipeRef = useRef<CardSwipeSession | null>(null);
  const suppressNextFlipClick = useRef(false);

  const isFullscreen = stageCtx?.isFullscreen ?? false;

  // Entering full screen hides the button that had focus; keep keyboard users inside the deck
  // so Space/arrow keys keep working instead of focus falling back to <body>.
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

  const activeIndex = Math.min(index, Math.max(0, cards.length - 1));
  const currentCard = cards[activeIndex];
  const understoodCount = cards.filter((card) => statuses[card.id] === "understood").length;

  const goToCard = useCallback(
    (nextIndex: number) => {
      const bounded = Math.max(0, Math.min(cards.length - 1, nextIndex));
      setIndex(bounded);
      setFlipped(false);
    },
    [cards.length],
  );

  if (!cards.length || !currentCard) return null;

  function persistCardReview(cardId: string, status: "review" | "understood") {
    const grade = status === "understood" ? 3 : 1;
    void fetch("/api/learning/reviews", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cardId, grade }),
    }).catch(() => undefined);
  }

  function markCard(status: "review" | "understood") {
    const cardId = currentCard.id;
    setStatuses((prev) => ({ ...prev, [cardId]: status }));
    persistCardReview(cardId, status);
    if (activeIndex + 1 < cards.length) {
      setIndex(activeIndex + 1);
      setFlipped(false);
    }
  }

  function handleContinueToQuiz(event: React.MouseEvent<HTMLAnchorElement>) {
    if (onContinueToQuiz) {
      event.preventDefault();
      onContinueToQuiz();
      return;
    }
    if (stageCtx) {
      event.preventDefault();
      stageCtx.goToStage("quiz", { focusPanel: true });
    }
  }

  function handleDeckKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!isFullscreen) return;
    const target = event.target as HTMLElement | null;
    if (event.key === " " || event.code === "Space") {
      if (target && (target.tagName === "BUTTON" || target.tagName === "A")) {
        return;
      }
      event.preventDefault();
      setFlipped((prev) => !prev);
      return;
    }
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      if (target?.closest('[role="tab"]')) return;
      event.preventDefault();
      event.stopPropagation();
      const wantsNext = event.key === "ArrowRight" ? !ar : ar;
      goToCard(activeIndex + (wantsNext ? 1 : -1));
    }
  }

  function resetCardDrag() {
    swipeRef.current = null;
    setIsCardDragging(false);
    if (flipCardRef.current) {
      flipCardRef.current.style.transform = "";
    }
  }

  function handleStagePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.pointerType === "mouse" || cards.length <= 1) return;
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
      const wantsNext = ar ? dx > 0 : dx < 0;
      const canMoveCard = wantsNext ? activeIndex < cards.length - 1 : activeIndex > 0;
      if (!canMoveCard && !isFullscreen) {
        // Let boundary horizontal swipe bubble up to the stage switcher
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
        // Ignore capture failures
      }
    }

    if (swipe.lock === "horizontal") {
      event.stopPropagation();
      if (!prefersReducedMotion() && flipCardRef.current) {
        const wantsNext = ar ? dx > 0 : dx < 0;
        const canMoveCard = wantsNext ? activeIndex < cards.length - 1 : activeIndex > 0;
        const damped = canMoveCard ? dx * 0.65 : dx * 0.22;
        flipCardRef.current.style.transform = `translate3d(${damped}px, 0, 0)`;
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
      const wantsNext = ar ? dx > 0 : dx < 0;
      const targetIndex = activeIndex + (wantsNext ? 1 : -1);
      if (targetIndex >= 0 && targetIndex < cards.length) {
        goToCard(targetIndex);
      }
    }
  }

  const frontTitle = ar ? currentCard.conceptAr : currentCard.conceptFr;
  const backAnswer = ar ? currentCard.definitionAr : currentCard.definitionFr;
  const backScenario = ar ? currentCard.contextScenarioAr : currentCard.contextScenarioFr;
  const currentStatus = statuses[currentCard.id] ?? "unseen";

  return (
    <section
      className={`lesson-recall${isFullscreen ? " is-stage-fullscreen" : ""}`}
      id="lesson-recall"
      tabIndex={-1}
      aria-labelledby="lesson-recall-title"
      data-fullscreen={isFullscreen ? "true" : "false"}
      onKeyDown={handleDeckKeyDown}
    >
      <div className="lesson-recall-head">
        <div>
          <span className="lesson-recall-eyebrow">
            {ar ? "المراجعة النشطة · بطاقات التثبيت" : en ? "Active recall · Flip cards" : "Révision active · Cartes recto / verso"}
          </span>
          <h2 id="lesson-recall-title">
            {ar ? "استرجع ما تعلّمته" : en ? "Recall what you learned" : "Rappelez-vous l’essentiel"}
          </h2>
          {!isFullscreen && (
            <p>
              {ar
                ? "اقرأ السؤال على الوجه الأمامي وفكّر بالإجابة، ثم اضغط على البطاقة لقلبها ومراجعة الإجابة."
                : en
                  ? "Read the question on the front, recall the answer, then press the card to flip and check the back."
                  : "Lisez la question au recto, formulez votre réponse, puis appuyez sur la carte pour révéler le verso."}
            </p>
          )}
        </div>

        <div className="lesson-recall-meta">
          <span className="lesson-recall-counter" aria-live="polite">
            <CheckCircle2 size={14} aria-hidden="true" />
            <span>
              {ar
                ? `${understoodCount} / ${cards.length} مفهومة`
                : en
                  ? `${understoodCount} / ${cards.length} understood`
                  : `${understoodCount} / ${cards.length} comprises`}
            </span>
          </span>

          {!isFullscreen && cards.length > 1 && (
            <button
              type="button"
              className="lesson-recall-mode-btn"
              onClick={() => setShowAll((prev) => !prev)}
              aria-pressed={showAll}
            >
              <Layers size={14} aria-hidden="true" />
              <span>
                {showAll
                  ? ar
                    ? "بطاقة واحدة"
                    : en
                      ? "Card deck"
                      : "Mode carte"
                  : ar
                    ? "عرض كل البطاقات"
                    : en
                      ? "View all cards"
                      : "Toutes les cartes"}
              </span>
            </button>
          )}

          {stageCtx && !isFullscreen && (
            <button
              type="button"
              className="lesson-recall-mode-btn lesson-recall-fullscreen-btn"
              data-recall-fullscreen-toggle
              aria-pressed={false}
              aria-label={
                ar
                  ? "فتح البطاقات في وضع ملء الشاشة"
                  : en
                    ? "Open flashcards in full screen"
                    : "Afficher les cartes en plein écran"
              }
              onClick={() => {
                setShowAll(false);
                void stageCtx.toggleFullscreen().then(() => {
                  requestAnimationFrame(() => {
                    flipCardRef.current?.focus({ preventScroll: true });
                  });
                });
              }}
            >
              <Maximize2 size={14} aria-hidden="true" />
              <span>{ar ? "ملء الشاشة" : en ? "Full screen" : "Plein écran"}</span>
            </button>
          )}
        </div>
      </div>

      {!showAll ? (
        <div className="lesson-recall-deck">
          <div className="lesson-recall-progress-row">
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
            <div className="lesson-recall-dots" role="tablist" aria-label={ar ? "بطاقات المراجعة" : en ? "Revision cards" : "Cartes de révision"}>
              {cards.map((card, cardIdx) => {
                const status = statuses[card.id];
                return (
                  <button
                    key={card.id}
                    type="button"
                    role="tab"
                    aria-selected={cardIdx === activeIndex}
                    aria-label={ar ? `البطاقة ${cardIdx + 1}` : en ? `Card ${cardIdx + 1}` : `Carte ${cardIdx + 1}`}
                    onClick={() => goToCard(cardIdx)}
                    className={`lesson-recall-dot ${cardIdx === activeIndex ? "is-active" : ""} ${
                      status === "understood" ? "is-understood" : status === "review" ? "is-review" : ""
                    }`}
                  />
                );
              })}
            </div>
          </div>

          <div
            className="lesson-recall-stage"
            data-recall-swipe-area
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUpOrCancel}
            onPointerCancel={handleStagePointerUpOrCancel}
          >
            <button
              ref={flipCardRef}
              type="button"
              data-recall-flip
              aria-pressed={flipped}
              onClick={() => {
                if (suppressNextFlipClick.current) {
                  suppressNextFlipClick.current = false;
                  return;
                }
                setFlipped((prev) => !prev);
              }}
              className={`lesson-recall-flipcard ${flipped ? "is-flipped" : ""}${
                isCardDragging ? " is-dragging" : ""
              }`}
            >
              <div key={currentCard.id} className="lesson-recall-flipcard-inner">
                {/* Front Face (Question / Concept) */}
                <div
                  className="lesson-recall-face lesson-recall-front"
                  aria-hidden={flipped}
                  style={flipped ? { visibility: "hidden" } : undefined}
                >
                  <div className="lesson-recall-face-top">
                    <span className="lesson-recall-face-badge">
                      {ar ? "الوجه الأمامي · سؤال" : en ? "Front · Question" : "Recto · Question"}
                    </span>
                    {currentStatus === "understood" ? (
                      <span className="lesson-recall-status-pill is-understood">
                        {ar ? "مفهومة" : en ? "Understood" : "Compris"}
                      </span>
                    ) : currentStatus === "review" ? (
                      <span className="lesson-recall-status-pill is-review">
                        {ar ? "للمراجعة" : en ? "To review" : "À revoir"}
                      </span>
                    ) : null}
                  </div>
                  <strong className="lesson-recall-question">{frontTitle}</strong>
                  <span className="lesson-recall-flip-cue">
                    <RotateCw size={15} aria-hidden="true" />
                    <span>
                      {ar
                        ? "اضغط أو استعمل مسافة لقلب البطاقة وإظهار الإجابة"
                        : en
                          ? "Tap or press Space to flip card and reveal answer"
                          : "Toucher ou appuyer sur Espace pour retourner la carte"}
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
                      {ar ? "الوجه الخلفي · الإجابة" : en ? "Back · Answer" : "Verso · Réponse"}
                    </span>
                    <span className="lesson-recall-flip-cue-inline">
                      <RotateCw size={14} aria-hidden="true" />
                      <span>{ar ? "العودة للسؤال" : en ? "Flip back" : "Voir la question"}</span>
                    </span>
                  </div>
                  <p className="lesson-recall-answer">{backAnswer}</p>
                  {backScenario && (
                    <div className="recall-example">
                      <strong>{ar ? "مثال تطبيقي:" : en ? "Field example:" : "Mise en situation :"}</strong>{" "}
                      <span>{backScenario}</span>
                    </div>
                  )}
                </div>
              </div>
            </button>
          </div>

          {/* Stable single-row controls: flip never moves Previous; Know it / Review again replaces Next */}
          <div className="lesson-recall-controls" data-recall-controls>
            <button
              type="button"
              className="lesson-recall-nav-btn lesson-recall-prev-btn"
              disabled={activeIndex === 0}
              onClick={() => goToCard(activeIndex - 1)}
              aria-label={ar ? "البطاقة السابقة" : en ? "Previous card" : "Carte précédente"}
            >
              <ChevronLeft size={16} className="rtl:-scale-x-100" aria-hidden="true" />
              <span className="lesson-recall-nav-label">{ar ? "السابق" : en ? "Previous" : "Précédente"}</span>
            </button>

            <div className="lesson-recall-right-slot">
              {flipped ? (
                <div className="lesson-recall-selfcheck">
                  <button
                    type="button"
                    className="lesson-recall-check-btn is-review"
                    onClick={() => markCard("review")}
                  >
                    {ar ? "تحتاج مراجعة" : en ? "Review again" : "À revoir"}
                  </button>
                  <button
                    type="button"
                    className="lesson-recall-check-btn is-understood"
                    onClick={() => markCard("understood")}
                  >
                    <CheckCircle2 size={15} aria-hidden="true" />
                    <span>{ar ? "فهمتها جيداً" : en ? "Know it" : "Compris"}</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="lesson-recall-nav-btn lesson-recall-next-btn"
                  disabled={activeIndex >= cards.length - 1}
                  onClick={() => goToCard(activeIndex + 1)}
                  aria-label={ar ? "البطاقة التالية" : en ? "Next card" : "Carte suivante"}
                >
                  <span className="lesson-recall-nav-label">{ar ? "التالي" : en ? "Next" : "Suivante"}</span>
                  <ChevronRight size={16} className="rtl:-scale-x-100" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {!stageCtx && hasPractice && (
            <div className="lesson-recall-next-cta">
              <a
                href="#validation-quiz"
                className="lesson-recall-quiz-link"
                onClick={handleContinueToQuiz}
              >
                <span>
                  {ar
                    ? "الانتقال إلى الاختبار"
                    : en
                      ? "Continue to quiz"
                      : "Passer au quiz"}
                </span>
                <ArrowRight size={15} className="rtl:-scale-x-100" aria-hidden="true" />
              </a>
            </div>
          )}
        </div>
      ) : (
        <>
          <ul className="lesson-recall-grid">
            {cards.map((card, cardIdx) => {
              const isCardFlipped = Boolean(flippedAllIds[card.id]);
              const scenario = ar ? card.contextScenarioAr : card.contextScenarioFr;
              return (
                <li key={card.id}>
                  <button
                    type="button"
                    data-recall-flip
                    aria-pressed={isCardFlipped}
                    onClick={() =>
                      setFlippedAllIds((prev) => ({ ...prev, [card.id]: !prev[card.id] }))
                    }
                    className={`lesson-recall-mini-card ${isCardFlipped ? "is-flipped" : ""}`}
                  >
                    <div className="lesson-recall-face-top">
                      <span className="lesson-recall-face-badge">
                        {isCardFlipped
                          ? ar
                            ? `البطاقة ${cardIdx + 1} · الإجابة`
                            : en
                              ? `Card ${cardIdx + 1} · Answer`
                              : `Fiche ${cardIdx + 1} · Verso`
                          : ar
                            ? `البطاقة ${cardIdx + 1} · سؤال`
                            : en
                              ? `Card ${cardIdx + 1} · Question`
                              : `Fiche ${cardIdx + 1} · Recto`}
                      </span>
                      <span className="lesson-recall-flip-cue-inline">
                        <RotateCw size={13} aria-hidden="true" />
                        <span>
                          {isCardFlipped
                            ? ar
                              ? "السؤال"
                              : en
                                ? "Question"
                                : "Recto"
                            : ar
                              ? "إظهار الإجابة"
                              : en
                                ? "Show answer"
                                : "Voir la réponse"}
                        </span>
                      </span>
                    </div>
                    {!isCardFlipped ? (
                      <strong className="lesson-recall-mini-question">
                        {ar ? card.conceptAr : card.conceptFr}
                      </strong>
                    ) : (
                      <div className="lesson-recall-mini-answer">
                        <p>{ar ? card.definitionAr : card.definitionFr}</p>
                        {scenario && <p className="recall-example">{scenario}</p>}
                      </div>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          {!stageCtx && hasPractice && (
            <div className="lesson-recall-next-cta">
              <a
                href="#validation-quiz"
                className="lesson-recall-quiz-link"
                onClick={handleContinueToQuiz}
              >
                <span>
                  {ar
                    ? "الانتقال إلى الاختبار"
                    : en
                      ? "Continue to quiz"
                      : "Passer au quiz"}
                </span>
                <ArrowRight size={15} className="rtl:-scale-x-100" aria-hidden="true" />
              </a>
            </div>
          )}
        </>
      )}
    </section>
  );
}
