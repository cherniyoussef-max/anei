import type { HighlightRange } from "@/lib/search/types";

const INVISIBLE_FORMAT_RE = /[\u200B-\u200F\uFEFF\u061C\u202A-\u202E\u2066-\u2069]/g;
const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const LATIN_COMBINING_RE = /[\u0300-\u036f]/g;
const FRENCH_ELISION_RE = /(^|[^\p{L}\p{N}])(?:l|d|qu|c|j|m|n|s|t)['’ʼ`](?=[\p{L}\p{N}])/giu;
const PUNCTUATION_TO_SPACE_RE = /[^\p{L}\p{N}\s]+/gu;
const ARABIC_WORD_RE = /^[\u0600-\u06FF]+$/;
const LATIN_ALPHA_RE = /^[a-z]+$/;

const ARABIC_RELATIVE_PRONOUNS = new Set([
  "التي",
  "الذي",
  "الذين",
  "اللواتي",
  "اللاتي",
]);

const FRENCH_INVARIANT_S = new Set([
  "acces",
  "alors",
  "anglais",
  "apres",
  "autrefois",
  "avis",
  "bois",
  "brebis",
  "cas",
  "concours",
  "congres",
  "corps",
  "cours",
  "dans",
  "deces",
  "depuis",
  "deux",
  "discours",
  "divers",
  "dix",
  "fois",
  "francais",
  "hors",
  "jamais",
  "marais",
  "moins",
  "mois",
  "nous",
  "palais",
  "parcours",
  "parfois",
  "pays",
  "permis",
  "plus",
  "plusieurs",
  "poids",
  "progres",
  "quelquefois",
  "radis",
  "recours",
  "sans",
  "secours",
  "six",
  "souris",
  "sous",
  "succes",
  "tapis",
  "temps",
  "toujours",
  "tous",
  "travers",
  "trois",
  "tunis",
  "univers",
  "vers",
  "vous",
]);

export type NormalizeSearchOptions = {
  stripArabicDefiniteArticle?: boolean;
  stemFrenchPlural?: boolean;
};

function mapArabicAndDigits(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    // أ إ آ ٱ -> ا
    if (code === 0x0623 || code === 0x0625 || code === 0x0622 || code === 0x0671) {
      out += "ا";
    } else if (code === 0x0629) {
      // ة -> ه
      out += "ه";
    } else if (code === 0x0649) {
      // ى -> ي
      out += "ي";
    } else if (code === 0x0624) {
      // ؤ -> و
      out += "و";
    } else if (code === 0x0626) {
      // ئ -> ي
      out += "ي";
    } else if (code >= 0x0660 && code <= 0x0669) {
      // Arabic-Indic digits ٠-٩ -> 0-9
      out += String.fromCharCode(0x0030 + (code - 0x0660));
    } else if (code >= 0x06f0 && code <= 0x06f9) {
      // Extended Arabic-Indic digits ۰-۹ -> 0-9
      out += String.fromCharCode(0x0030 + (code - 0x06f0));
    } else {
      out += input[i];
    }
  }
  return out;
}

function normalizeToken(token: string, options: Required<NormalizeSearchOptions>): string {
  let current = token;

  if (options.stripArabicDefiniteArticle && ARABIC_WORD_RE.test(current)) {
    if (current.length >= 4 && current.startsWith("ال") && !ARABIC_RELATIVE_PRONOUNS.has(current)) {
      current = current.slice(2);
    }
    return current;
  }

  if (options.stemFrenchPlural && LATIN_ALPHA_RE.test(current) && current.length >= 4) {
    if (FRENCH_INVARIANT_S.has(current)) {
      return current;
    }
    if (current.length >= 6 && current.endsWith("eaux")) {
      return current.slice(0, -1);
    }
    if (
      current.endsWith("s")
      && !current.endsWith("ss")
      && !current.endsWith("us")
      && !current.endsWith("is")
      && !current.endsWith("as")
      && !current.endsWith("os")
    ) {
      return current.slice(0, -1);
    }
  }

  return current;
}

/**
 * Shared bilingual (French / Arabic / English) search text normalizer.
 * Used identically across query parsing, ranking, highlight mapping, and tests.
 */
export function normalizeSearchText(
  input: string,
  options?: NormalizeSearchOptions,
): string {
  if (!input) return "";

  const resolvedOptions: Required<NormalizeSearchOptions> = {
    stripArabicDefiniteArticle: options?.stripArabicDefiniteArticle ?? true,
    stemFrenchPlural: options?.stemFrenchPlural ?? true,
  };

  let value = input
    .normalize("NFKC")
    .replace(INVISIBLE_FORMAT_RE, "")
    .replace(ARABIC_DIACRITICS_RE, "");

  value = mapArabicAndDigits(value);

  value = value
    .replace(/Œ/g, "oe")
    .replace(/œ/g, "oe")
    .replace(/Æ/g, "ae")
    .replace(/æ/g, "ae")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .normalize("NFD")
    .replace(LATIN_COMBINING_RE, "");

  // Strip French elisions (l', d', qu', etc.) before converting punctuation to spaces
  value = value.replace(FRENCH_ELISION_RE, "$1");
  value = value.replace(PUNCTUATION_TO_SPACE_RE, " ");

  const tokens = value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => normalizeToken(token, resolvedOptions));

  return tokens.join(" ");
}

export function tokenizeSearchText(
  input: string,
  options?: NormalizeSearchOptions & { maxTokens?: number },
): string[] {
  const normalized = normalizeSearchText(input, options);
  if (!normalized) return [];
  const maxTokens = options?.maxTokens ?? 10;
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const part of normalized.split(" ")) {
    if (!part || seen.has(part)) continue;
    seen.add(part);
    tokens.push(part);
    if (tokens.length >= maxTokens) break;
  }
  return tokens;
}

/**
 * Computes Damerau-Levenshtein-like normalized similarity (0..1) using bigrams/trigrams
 * for fuzzy typo tolerance in both Latin and Arabic scripts.
 */
export function trigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;

  const paddedA = `  ${a} `;
  const paddedB = `  ${b} `;
  const gramsA = new Map<string, number>();
  for (let i = 0; i <= paddedA.length - 3; i += 1) {
    const g = paddedA.slice(i, i + 3);
    gramsA.set(g, (gramsA.get(g) ?? 0) + 1);
  }
  let intersection = 0;
  let totalB = 0;
  for (let i = 0; i <= paddedB.length - 3; i += 1) {
    const g = paddedB.slice(i, i + 3);
    totalB += 1;
    const count = gramsA.get(g) ?? 0;
    if (count > 0) {
      intersection += 1;
      gramsA.set(g, count - 1);
    }
  }
  const totalA = Math.max(0, paddedA.length - 2);
  if (totalA + totalB === 0) return 0;
  return (2 * intersection) / (totalA + totalB);
}

const DISPLAY_WORD_SPAN_RE = /[\p{L}\p{N}\p{M}]+/gu;
const ELISION_SINGLE_LETTER_RE = /^(?:l|d|c|j|m|n|s|t|qu)$/i;

/**
 * Computes non-overlapping UTF-16 character highlight offsets `[start, end)`
 * against the original un-normalized display text.
 */
export function computeHighlightOffsets(
  text: string,
  query: string,
  maxRanges = 12,
): HighlightRange[] {
  if (!text || !query) return [];
  const queryTokens = tokenizeSearchText(query, { maxTokens: 8 });
  if (queryTokens.length === 0) return [];

  const spans: Array<{ start: number; end: number; raw: string; norm: string; normKeepAl: string }> = [];
  for (const match of text.matchAll(DISPLAY_WORD_SPAN_RE)) {
    const raw = match[0];
    const start = match.index ?? 0;
    const end = start + raw.length;
    // Skip standalone single-letter French elision prefix immediately followed by apostrophe
    if (
      ELISION_SINGLE_LETTER_RE.test(raw)
      && (text[end] === "'" || text[end] === "’")
      && end + 1 < text.length
      && /\p{L}/u.test(text[end + 1] ?? "")
    ) {
      continue;
    }
    const norm = normalizeSearchText(raw);
    const normKeepAl = normalizeSearchText(raw, { stripArabicDefiniteArticle: false });
    if (norm) {
      spans.push({ start, end, raw, norm, normKeepAl });
    }
  }

  if (spans.length === 0) return [];

  const ranges: HighlightRange[] = [];

  for (const span of spans) {
    let matched = false;
    for (const qt of queryTokens) {
      if (span.norm === qt || span.normKeepAl === qt) {
        ranges.push({ start: span.start, end: span.end });
        matched = true;
        break;
      }
      if (qt.length >= 2 && (span.norm.startsWith(qt) || span.normKeepAl.startsWith(qt))) {
        ranges.push({ start: span.start, end: span.end });
        matched = true;
        break;
      }
      if (qt.length >= 3 && (span.norm.includes(qt) || span.normKeepAl.includes(qt))) {
        ranges.push({ start: span.start, end: span.end });
        matched = true;
        break;
      }
    }
    if (!matched) {
      for (const qt of queryTokens) {
        if (qt.length >= 4 && span.norm.length >= 4 && trigramSimilarity(span.norm, qt) >= 0.48) {
          ranges.push({ start: span.start, end: span.end });
          break;
        }
      }
    }
    if (ranges.length >= maxRanges) break;
  }

  if (ranges.length <= 1) return ranges;

  // Merge ranges separated only by single whitespace so phrase matches render as a single clean <mark>
  ranges.sort((a, b) => a.start - b.start);
  const merged: HighlightRange[] = [ranges[0]];
  for (let i = 1; i < ranges.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = ranges[i];
    const between = text.slice(prev.end, curr.start);
    if (curr.start <= prev.end || /^\s+$/.test(between)) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push(curr);
    }
  }

  return merged;
}
