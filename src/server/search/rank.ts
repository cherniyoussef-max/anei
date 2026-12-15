import { normalizeSearchText, trigramSimilarity } from "@/lib/search/normalize";
import type { SearchMatchKind } from "@/lib/search/types";

export type SearchCandidateInput = {
  titlePrimary: string;
  titleSecondary?: string;
  bodyPrimary?: string;
  bodySecondary?: string;
  /** Small tie-breaker bonus (clamped 0..50) so it never overrides ranking tiers. */
  boost?: number;
};

export type SearchScoreResult = {
  score: number;
  matchKind: SearchMatchKind;
};

function hasWordBoundaryPhrase(haystack: string, phrase: string): boolean {
  if (!haystack || !phrase) return false;
  if (haystack === phrase) return true;
  if (haystack.startsWith(`${phrase} `) || haystack.endsWith(` ${phrase}`)) return true;
  return haystack.includes(` ${phrase} `);
}

function allTokensPrefixMatch(words: string[], tokens: string[]): boolean {
  if (words.length === 0 || tokens.length === 0) return false;
  return tokens.every((token) => words.some((word) => word.startsWith(token)));
}

function countTokensMatched(haystack: string, words: string[], tokens: string[]): number {
  let matched = 0;
  for (const token of tokens) {
    if (
      words.some((word) => word === token || word.startsWith(token))
      || (token.length >= 3 && haystack.includes(token))
    ) {
      matched += 1;
    }
  }
  return matched;
}

function bestFuzzySimilarity(words: string[], tokens: string[]): number {
  let sumBest = 0;
  let strongMatches = 0;
  const eligibleTokens = tokens.filter((t) => t.length >= 3);
  if (eligibleTokens.length === 0) return 0;

  for (const token of eligibleTokens) {
    let bestForToken = 0;
    for (const word of words) {
      if (word.length < 3) continue;
      const sim = trigramSimilarity(token, word);
      if (sim > bestForToken) bestForToken = sim;
    }
    if (bestForToken >= 0.36) {
      strongMatches += 1;
    }
    sumBest += bestForToken;
  }
  if (strongMatches === 0) return 0;
  return sumBest / eligibleTokens.length;
}

/**
 * Deterministic bilingual search ranker.
 * Guarantees strict tier ordering:
 *   exact phrase > all tokens prefix > title match > body match > fuzzy (typo tolerance).
 */
export function scoreSearchCandidate(
  candidate: SearchCandidateInput,
  normalizedQuery: string,
  tokens: string[],
): SearchScoreResult | null {
  if (!normalizedQuery || tokens.length === 0) return null;

  const titlePrimary = normalizeSearchText(candidate.titlePrimary);
  const titleSecondary = normalizeSearchText(candidate.titleSecondary ?? "");
  const bodyPrimary = normalizeSearchText(candidate.bodyPrimary ?? "");
  const bodySecondary = normalizeSearchText(candidate.bodySecondary ?? "");

  const combinedTitle = [titlePrimary, titleSecondary].filter(Boolean).join(" ");
  const combinedBody = [bodyPrimary, bodySecondary].filter(Boolean).join(" ");
  const combinedAll = [combinedTitle, combinedBody].filter(Boolean).join(" ");

  const titlePrimaryWords = titlePrimary ? titlePrimary.split(" ") : [];
  const titleAllWords = combinedTitle ? combinedTitle.split(" ") : [];
  const bodyAllWords = combinedBody ? combinedBody.split(" ") : [];
  const allWords = combinedAll ? combinedAll.split(" ") : [];

  const tieBreaker = Math.min(50, Math.max(0, candidate.boost ?? 0));
  const primaryLocaleTitleBonus =
    titlePrimary && countTokensMatched(titlePrimary, titlePrimaryWords, tokens) > 0 ? 25 : 0;

  // Tier 1: Exact phrase match in title, or multi-word exact phrase in body
  if (titlePrimary === normalizedQuery || titleSecondary === normalizedQuery) {
    return {
      score: 12000 + (titlePrimary === normalizedQuery ? 25 : 0) + tieBreaker,
      matchKind: "exact_phrase",
    };
  }
  if (
    hasWordBoundaryPhrase(titlePrimary, normalizedQuery)
    || hasWordBoundaryPhrase(titleSecondary, normalizedQuery)
  ) {
    return {
      score: 10000 + primaryLocaleTitleBonus + tieBreaker,
      matchKind: "exact_phrase",
    };
  }
  if (
    tokens.length >= 2
    && (hasWordBoundaryPhrase(bodyPrimary, normalizedQuery)
      || hasWordBoundaryPhrase(bodySecondary, normalizedQuery))
  ) {
    return {
      score: 8000 + (hasWordBoundaryPhrase(bodyPrimary, normalizedQuery) ? 25 : 0) + tieBreaker,
      matchKind: "exact_phrase",
    };
  }

  // Tier 2: All tokens prefix match in title
  if (allTokensPrefixMatch(titleAllWords, tokens)) {
    return {
      score: 6500 + primaryLocaleTitleBonus + tieBreaker,
      matchKind: "all_prefix",
    };
  }

  // Tier 3: Title match (all tokens or partial tokens in title)
  const titleMatchedCount = countTokensMatched(combinedTitle, titleAllWords, tokens);
  if (titleMatchedCount === tokens.length) {
    return {
      score: 4000 + primaryLocaleTitleBonus + tieBreaker,
      matchKind: "title",
    };
  }
  if (titleMatchedCount > 0) {
    const ratio = titleMatchedCount / tokens.length;
    const bodyBoost = allTokensPrefixMatch(allWords, tokens) ? 300 : 0;
    return {
      score: 2600 + Math.round(ratio * 600) + bodyBoost + primaryLocaleTitleBonus + tieBreaker,
      matchKind: "title",
    };
  }

  // Tier 4: Body / modules / meta match
  if (allTokensPrefixMatch(bodyAllWords, tokens)) {
    return {
      score: 1900 + tieBreaker,
      matchKind: "body",
    };
  }

  // Tier 4: Body / modules / meta match
  const bodyMatchedCount = countTokensMatched(combinedBody, bodyAllWords, tokens);
  if (bodyMatchedCount === tokens.length) {
    return {
      score: 1800 + tieBreaker,
      matchKind: "body",
    };
  }
  if (bodyMatchedCount > 0) {
    const ratio = bodyMatchedCount / tokens.length;
    return {
      score: 1000 + Math.round(ratio * 400) + tieBreaker,
      matchKind: "body",
    };
  }

  // Tier 5: Fuzzy (typo tolerance)
  const titleFuzzy = Math.max(
    bestFuzzySimilarity(titleAllWords, tokens),
    trigramSimilarity(normalizedQuery, titlePrimary),
    titleSecondary ? trigramSimilarity(normalizedQuery, titleSecondary) : 0,
  );
  if (titleFuzzy >= 0.36) {
    return {
      score: 300 + Math.round(titleFuzzy * 400) + primaryLocaleTitleBonus + tieBreaker,
      matchKind: "fuzzy",
    };
  }

  const bodyFuzzy = bestFuzzySimilarity(bodyAllWords, tokens);
  if (bodyFuzzy >= 0.40) {
    return {
      score: 100 + Math.round(bodyFuzzy * 200) + tieBreaker,
      matchKind: "fuzzy",
    };
  }

  return null;
}
