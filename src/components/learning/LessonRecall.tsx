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
  Minimize2,
  RotateCw,
  X,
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

type FullscreenElementWithWebkit = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type DocumentWithWebkitFullscreen = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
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
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isCssFullscreen, setIsCssFullscreen] = useState(false);
  const [isCardDragging, setIsCardDragging] = useState(false);

  const sectionRef = useRef<HTMLElement>(null);
  const fullscreenBtnRef = useRef<HTMLButtonElement>(null);
  const flipCardRef = useRef<HTMLButtonElement>(null);
  const swipeRef = useRef<CardSwipeSession | null>(null);
  const suppressNextFlipClick = useRef(false);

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

  const exitFullscreen = useCallback(async () => {
    const doc = document as DocumentWithWebkitFullscreen;
    const nativeFsEl = doc.fullscreenElement || doc.webkitFullscreenElement;
    if (nativeFsEl) {
      try {
        if (doc.exitFullscreen) {
          await doc.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } catch {
        // Fallback below handles state cleanup
      }
    }
    setIsCssFullscreen(false);
    setIsFullscreen(false);
    requestAnimationFrame(() => {
      fullscreenBtnRef.current?.focus({ preventScroll: true });
    });
  }, []);

  const enterFullscreen = useCallback(async () => {
    setShowAll(false);
    const el = sectionRef.current as FullscreenElementWithWebkit | null;
    if (!el) return;

    const canTryNative = Boolean(
      document.fullscreenEnabled && (el.requestFullscreen || el.webkitRequestFullscreen),
    );

    if (canTryNative) {
      try {
        if (el.requestFullscreen) {
          await el.requestFullscreen();
        } else if (el.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen();
        }
        const doc = document as DocumentWithWebkitFullscreen;
        if (doc.fullscreenElement === el || doc.webkitFullscreenElement === el) {
          setIsCssFullscreen(false);
          setIsFullscreen(true);
          requestAnimationFrame(() => {
            flipCardRef.current?.focus({ preventScroll: true });
          });
          return;
        }
      } catch {
        // Fall through to CSS fullscreen fallback (e.g. iOS Safari or permission restriction)
      }
    }

    setIsCssFullscreen(true);
    setIsFullscreen(true);
    requestAnimationFrame(() => {
      flipCardRef.current?.focus({ preventScroll: true });
    });
  }, []);

  // Sync native fullscreen exits (Escape or browser UI)
  useEffect(() => {
    const onFullscreenChange = () => {
      const doc = document as DocumentWithWebkitFullscreen;
      const nativeActive =
        doc.fullscreenElement === sectionRef.current ||
        doc.webkitFullscreenElement === sectionRef.current;
      if (nativeActive) {
        setIsFullscreen(true);
        setIsCssFullscreen(false);
      } else if (!isCssFullscreen) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
    };
  }, [isCssFullscreen]);

  // Lock page scroll in CSS fallback and handle Escape in both native & CSS fullscreen
  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = isCssFullscreen ? document.documentElement.style.overflow : null;
    if (isCssFullscreen) {
      document.documentElement.style.overflow = "hidden";
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void exitFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      if (prevOverflow !== null) {
        document.documentElement.style.overflow = prevOverflow;
      }
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [exitFullscreen, isCssFullscreen, isFullscreen]);

  if (!cards.length || !currentCard) return null;

  function markCard(status: "review" | "understood") {
    setStatuses((prev) => ({ ...prev, [currentCard.id]: status }));
    if (activeIndex + 1 < cards.length) {
      setIndex(activeIndex + 1);
      setFlipped(false);
    }
  }

  function handleContinueToQuiz(event: React.MouseEvent<HTMLAnchorElement>) {
    if (isFullscreen) {
      void exitFullscreen();
    }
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

  function handleFullscreenKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!isFullscreen) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      void exitFullscreen();
      return;
    }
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
      ref={sectionRef}
      className={`lesson-recall${isFullscreen ? " is-fullscreen" : ""}`}
      id="lesson-recall"
      tabIndex={-1}
      aria-labelledby="lesson-recall-title"
      data-fullscreen={isFullscreen ? "true" : "false"}
      onKeyDown={handleFullscreenKeyDown}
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

          <button
            ref={fullscreenBtnRef}
            type="button"
            className="lesson-recall-mode-btn lesson-recall-fullscreen-btn"
            data-recall-fullscreen-toggle
            aria-pressed={isFullscreen}
            aria-label={
              isFullscreen
                ? ar
                  ? "إغلاق وضع ملء الشاشة"
                  : en
                    ? "Exit full screen"
                    : "Quitter le plein écran"
                : ar
                  ? "فتح البطاقات في وضع ملء الشاشة"
                  : en
                    ? "Open flashcards in full screen"
                    : "Afficher les cartes en plein écran"
            }
            onClick={() => {
              if (isFullscreen) {
                void exitFullscreen();
              } else {
                void enterFullscreen();
              }
            }}
          >
            {isFullscreen ? (
              <>
                <Minimize2 size={14} aria-hidden="true" />
                <span>{ar ? "خروج" : en ? "Exit" : "Quitter"}</span>
                <X size={14} aria-hidden="true" className="hidden sm:inline" />
              </>
            ) : (
              <>
                <Maximize2 size={14} aria-hidden="true" />
                <span>{ar ? "ملء الشاشة" : en ? "Full screen" : "Plein écran"}</span>
              </>
            )}
          </button>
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

          <div className="lesson-recall-controls">
            <div className="lesson-recall-nav-group">
              <button
                type="button"
                className="lesson-recall-nav-btn"
                disabled={activeIndex === 0}
                onClick={() => goToCard(activeIndex - 1)}
              >
                <ChevronLeft size={16} className="rtl:rotate-180" aria-hidden="true" />
                <span>{ar ? "السابق" : en ? "Previous" : "Précédente"}</span>
              </button>
              <button
                type="button"
                className="lesson-recall-nav-btn"
                disabled={activeIndex >= cards.length - 1}
                onClick={() => goToCard(activeIndex + 1)}
              >
                <span>{ar ? "التالي" : en ? "Next" : "Suivante"}</span>
                <ChevronRight size={16} className="rtl:rotate-180" aria-hidden="true" />
              </button>
            </div>

            {flipped && (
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
                  <span>{ar ? "فهمتها جيداً" : en ? "Got it" : "Compris"}</span>
                </button>
              </div>
            )}

            {hasPractice && (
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
                  <ArrowRight size={15} className="rtl:rotate-180" aria-hidden="true" />
                </a>
              </div>
            )}
          </div>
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
        {hasPractice && (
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
              <ArrowRight size={15} className="rtl:rotate-180" aria-hidden="true" />
            </a>
          </div>
        )}
        </>
      )}
    </section>
  );
}
