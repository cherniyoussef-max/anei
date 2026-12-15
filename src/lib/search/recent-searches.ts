import { normalizeSearchText } from "@/lib/search/normalize";

const STORAGE_KEY = "anei.search.recent.v1";
const RECENT_EVENT = "anei:recent-searches-updated";
const MAX_RECENT_SEARCHES = 5;
const EMPTY_RECENT: string[] = [];

let cachedRaw: string | null = null;
let cachedParsed: string[] = EMPTY_RECENT;

function notifyRecentUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(RECENT_EVENT));
  }
}

export function getRecentSearches(): string[] {
  if (typeof window === "undefined") return EMPTY_RECENT;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedParsed;
    cachedRaw = raw;
    if (!raw) {
      cachedParsed = EMPTY_RECENT;
      return cachedParsed;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedParsed = EMPTY_RECENT;
      return cachedParsed;
    }
    cachedParsed = parsed
      .filter((item): item is string => typeof item === "string" && item.trim().length >= 2)
      .map((item) => item.trim().slice(0, 100))
      .slice(0, MAX_RECENT_SEARCHES);
    return cachedParsed;
  } catch {
    return EMPTY_RECENT;
  }
}

export function getRecentSearchesServerSnapshot(): string[] {
  return EMPTY_RECENT;
}

export function subscribeRecentSearches(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => callback();
  window.addEventListener(RECENT_EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(RECENT_EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

export function saveRecentSearch(query: string): string[] {
  const clean = query.trim().slice(0, 100);
  if (clean.length < 2 || !normalizeSearchText(clean)) {
    return getRecentSearches();
  }
  const normClean = normalizeSearchText(clean);
  const existing = getRecentSearches().filter(
    (item) => normalizeSearchText(item) !== normClean,
  );
  const next = [clean, ...existing].slice(0, MAX_RECENT_SEARCHES);
  if (typeof window !== "undefined") {
    try {
      const serialized = JSON.stringify(next);
      window.localStorage.setItem(STORAGE_KEY, serialized);
      cachedRaw = serialized;
      cachedParsed = next;
      notifyRecentUpdated();
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }
  return next;
}

export function removeRecentSearch(query: string): string[] {
  const normTarget = normalizeSearchText(query);
  const next = getRecentSearches().filter(
    (item) => normalizeSearchText(item) !== normTarget && item !== query,
  );
  if (typeof window !== "undefined") {
    try {
      const serialized = JSON.stringify(next);
      window.localStorage.setItem(STORAGE_KEY, serialized);
      cachedRaw = serialized;
      cachedParsed = next;
      notifyRecentUpdated();
    } catch {
      // Ignore storage errors
    }
  }
  return next;
}

export function clearRecentSearches(): string[] {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      cachedRaw = null;
      cachedParsed = EMPTY_RECENT;
      notifyRecentUpdated();
    } catch {
      // Ignore storage errors
    }
  }
  return EMPTY_RECENT;
}
