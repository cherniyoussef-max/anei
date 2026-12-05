import type { Locale } from "@/types";

type RecallCard = {
  id: string;
  conceptFr: string;
  conceptAr: string;
  definitionFr: string;
  definitionAr: string;
  contextScenarioFr: string | null;
  contextScenarioAr: string | null;
};

export function LessonRecall({ cards, locale }: { cards: RecallCard[]; locale: Locale }) {
  const ar = locale === "ar";
  const en = locale === "en";
  return (
    <section className="lesson-recall" id="lesson-recall" aria-labelledby="lesson-recall-title">
      <h2 id="lesson-recall-title">{ar ? "استرجع ما تعلّمته" : en ? "Recall what you learned" : "Rappelez-vous l’essentiel"}</h2>
      <p>{ar ? "حاول شرح كل مفهوم بكلماتك، ثم افتح البطاقة للتحقّق."
        : en ? "Explain each concept in your own words, then open the card to check."
        : "Expliquez chaque notion avec vos mots, puis ouvrez la fiche pour vérifier."}</p>
      <ul>
        {cards.map(card => {
          const scenario = ar ? card.contextScenarioAr : card.contextScenarioFr;
          return <li key={card.id}>
            <details>
              <summary>{ar ? card.conceptAr : card.conceptFr}<span>{ar ? "إظهار الإجابة" : en ? "Show answer" : "Voir la réponse"}</span></summary>
              <div>
                <p>{ar ? card.definitionAr : card.definitionFr}</p>
                {scenario && <p className="recall-example">{scenario}</p>}
              </div>
            </details>
          </li>;
        })}
      </ul>
    </section>
  );
}
