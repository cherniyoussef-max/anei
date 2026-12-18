export type FlashcardDecision = "review" | "known";
export type FlashcardCardStatus = "unseen" | "review" | "understood";
export type FlashcardSm2Grade = 1 | 3;

export const FLASHCARD_DECISION_TO_SM2_GRADE: Record<FlashcardDecision, FlashcardSm2Grade> = {
  review: 1,
  known: 3,
};

/**
 * Maps the 2-choice study card decision ("À revoir" / "Je savais") to the
 * 1..4 SM-2 grade accepted by `/api/learning/reviews`.
 * - "review" -> 1 (resets repetition counter, schedules next review in 1 day)
 * - "known"  -> 3 (successful recall, maintains ease factor and advances interval)
 */
export function mapDecisionToSm2Grade(decision: FlashcardDecision): FlashcardSm2Grade {
  return FLASHCARD_DECISION_TO_SM2_GRADE[decision];
}

/**
 * Maps a persisted SM-2 grade (`learner_flashcard_reviews.last_grade`) back
 * to the 3-state card status shown in the lesson deck.
 */
export function mapSm2GradeToStatus(lastGrade: number | null | undefined): FlashcardCardStatus {
  if (lastGrade === null || lastGrade === undefined || Number.isNaN(lastGrade)) {
    return "unseen";
  }
  return lastGrade >= 2 ? "understood" : "review";
}

export function buildInitialCardStatuses(
  cards: ReadonlyArray<{ id: string; lastGrade?: number | null }>,
): Record<string, FlashcardCardStatus> {
  const initial: Record<string, FlashcardCardStatus> = {};
  for (const card of cards) {
    const status = mapSm2GradeToStatus(card.lastGrade);
    if (status !== "unseen") {
      initial[card.id] = status;
    }
  }
  return initial;
}

export function summarizeDeckStatuses(
  cards: ReadonlyArray<{ id: string }>,
  statuses: Readonly<Record<string, FlashcardCardStatus>>,
): { knownCount: number; reviewCount: number; unseenCount: number } {
  let knownCount = 0;
  let reviewCount = 0;
  let unseenCount = 0;

  for (const card of cards) {
    const status = statuses[card.id] ?? "unseen";
    if (status === "understood") {
      knownCount += 1;
    } else if (status === "review") {
      reviewCount += 1;
    } else {
      unseenCount += 1;
    }
  }

  return { knownCount, reviewCount, unseenCount };
}
