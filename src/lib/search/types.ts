import type { Locale } from "@/types";

export const SEARCH_ENTITY_TYPES = [
  "formation",
  "resource",
  "news",
  "avs",
  "specialist",
] as const;

export type SearchEntityType = (typeof SEARCH_ENTITY_TYPES)[number];
export type SearchFilterType = "all" | SearchEntityType;

export type HighlightRange = {
  start: number;
  end: number;
};

export type SearchMatchKind =
  | "exact_phrase"
  | "all_prefix"
  | "title"
  | "body"
  | "fuzzy";

export type SearchResultItem = {
  id: string;
  type: SearchEntityType;
  slug: string;
  href: string;
  title: string;
  snippet: string;
  badge: string;
  meta: string;
  score: number;
  matchKind: SearchMatchKind;
  highlights: {
    title: HighlightRange[];
    snippet: HighlightRange[];
  };
};

export type SearchGroupResult = {
  type: SearchEntityType;
  total: number;
  items: SearchResultItem[];
};

export type SiteSearchResponse = {
  query: string;
  normalizedQuery: string;
  locale: Locale;
  type: SearchFilterType;
  total: number;
  groups: Record<SearchEntityType, SearchGroupResult>;
};
