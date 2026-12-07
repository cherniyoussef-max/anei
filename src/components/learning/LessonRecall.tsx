"use client";

import { useState } from "react";
import { ArrowRight, CheckCircle2, ChevronLeft, ChevronRight, Layers, RotateCw } from "lucide-react";
import type { Locale } from "@/types";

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

export function LessonRecall({
  cards,
  locale,
  hasPractice = false,
}: {
  cards: RecallCard[];
  locale: Locale;
  hasPractice?: boolean;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [statuses, setStatuses] = useState<Record<string, CardStatus>>({});
  const [flippedAllIds, setFlippedAllIds] = useState<Record<string, boolean>>({});

  if (!cards.length) return null;

  const activeIndex = Math.min(index, cards.length - 1);
  const currentCard = cards[activeIndex];
  const understoodCount = cards.filter((card) => statuses[card.id] === "understood").length;

  function goToCard(nextIndex: number) {
    const bounded = Math.max(0, Math.min(cards.length - 1, nextIndex));
    setIndex(bounded);
    setFlipped(false);
  }

  function markCard(status: "review" | "understood") {
    setStatuses((prev) => ({ ...prev, [currentCard.id]: status }));
    if (activeIndex + 1 < cards.length) {
      setIndex(activeIndex + 1);
      setFlipped(false);
    }
  }

  const frontTitle = ar ? currentCard.conceptAr : currentCard.conceptFr;
  const backAnswer = ar ? currentCard.definitionAr : currentCard.definitionFr;
  const backScenario = ar ? currentCard.contextScenarioAr : currentCard.contextScenarioFr;
  const currentStatus = statuses[currentCard.id] ?? "unseen";

  return (
    <section className="lesson-recall" id="lesson-recall" aria-labelledby="lesson-recall-title">
      <div className="lesson-recall-head">
        <div>
          <span className="lesson-recall-eyebrow">
            {ar ? "المراجعة النشطة · بطاقات التثبيت" : en ? "Active recall · Flip cards" : "Révision active · Cartes recto / verso"}
          </span>
          <h2 id="lesson-recall-title">
            {ar ? "استرجع ما تعلّمته" : en ? "Recall what you learned" : "Rappelez-vous l’essentiel"}
          </h2>
          <p>
            {ar
              ? "اقرأ السؤال على الوجه الأمامي وفكّر بالإجابة، ثم اضغط على البطاقة لقلبها ومراجعة الإجابة."
              : en
              ? "Read the question on the front, recall the answer, then press the card to flip and check the back."
              : "Lisez la question au recto, formulez votre réponse, puis appuyez sur la carte pour révéler le verso."}
          </p>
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
          {cards.length > 1 && (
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
        </div>
      </div>

      {!showAll ? (
        <div className="lesson-recall-deck">
          <div className="lesson-recall-progress-row">
            <span className="lesson-recall-step">
              {ar ? `البطاقة ${activeIndex + 1} من ${cards.length}` : en ? `Card ${activeIndex + 1} of ${cards.length}` : `Carte ${activeIndex + 1} sur ${cards.length}`}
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

          <div className="lesson-recall-stage">
            <button
              type="button"
              data-recall-flip
              aria-pressed={flipped}
              onClick={() => setFlipped((prev) => !prev)}
              className={`lesson-recall-flipcard ${flipped ? "is-flipped" : ""}`}
            >
              <div className="lesson-recall-flipcard-inner">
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
                        ? "اضغط لقلب البطاقة وإظهار الإجابة"
                        : en
                        ? "Press to flip card and reveal answer"
                        : "Appuyer pour retourner la carte et voir la réponse"}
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
          </div>
        </div>
      ) : (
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
      )}

      {hasPractice && (
        <div className="lesson-recall-next-cta">
          <a href="#validation-quiz" className="lesson-recall-quiz-link">
            <span>
              {ar
                ? "الانتقال إلى اختبار الفهم القصير"
                : en
                ? "Continue to quick check quiz"
                : "Passer au mini-quiz de validation"}
            </span>
            <ArrowRight size={15} className="rtl:rotate-180" aria-hidden="true" />
          </a>
        </div>
      )}
    </section>
  );
}
