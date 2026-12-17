"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DirectionalIcon } from "@/components/ui/Icon";
import {
  ArrowRight,
  BookOpen,
  Clock,
  GraduationCap,
  Newspaper,
  Search,
  Sparkles,
  Stethoscope,
  UserCheck,
  X,
} from "lucide-react";
import type { Locale } from "@/types";
import {
  SEARCH_ENTITY_TYPES,
  type SearchEntityType,
  type SearchResultItem,
  type SiteSearchResponse,
} from "@/lib/search/types";
import {
  clearRecentSearches,
  getRecentSearches,
  getRecentSearchesServerSnapshot,
  removeRecentSearch,
  saveRecentSearch,
  subscribeRecentSearches,
} from "@/lib/search/recent-searches";
import { HighlightedText } from "@/components/search/HighlightedText";

type SelectableOption =
  | { kind: "recent"; id: string; query: string }
  | { kind: "suggestion"; id: string; query: string }
  | { kind: "result"; id: string; item: SearchResultItem }
  | { kind: "view-all"; id: string; href: string };

const GROUP_META: Record<
  SearchEntityType,
  { fr: string; ar: string; en: string }
> = {
  formation: { fr: "Formations", ar: "التكوينات", en: "Courses" },
  resource: { fr: "Bibliothèque & Guides", ar: "المكتبة والأدلة", en: "Library & Guides" },
  news: { fr: "Actualités", ar: "الأخبار", en: "News" },
  avs: { fr: "Accompagnants (AVS)", ar: "المرافقون المدرسيون", en: "AVS Profiles" },
  specialist: { fr: "Spécialistes", ar: "الأخصائيون", en: "Specialists" },
};

const POPULAR_SUGGESTIONS: Record<Locale, string[]> = {
  fr: ["Autisme (TSA)", "AVS", "Troubles DYS", "Inclusion scolaire"],
  ar: ["طيف التوحد", "مرافق مدرسي", "صعوبات التعلم", "الدمج المدرسي"],
  en: ["Autism (ASD)", "AVS", "Learning disorders", "School inclusion"],
};

function GroupIcon({ type }: { type: SearchEntityType }) {
  switch (type) {
    case "formation":
      return <GraduationCap size={15} className="text-[#2559D6] shrink-0" aria-hidden="true" />;
    case "resource":
      return <BookOpen size={15} className="text-[#7A5C1C] shrink-0" aria-hidden="true" />;
    case "news":
      return <Newspaper size={15} className="text-[#14765A] shrink-0" aria-hidden="true" />;
    case "avs":
      return <UserCheck size={15} className="text-[#0B1F4B] shrink-0" aria-hidden="true" />;
    case "specialist":
      return <Stethoscope size={15} className="text-[#1B3A7A] shrink-0" aria-hidden="true" />;
  }
}

export function HeaderSearchCombobox({
  locale,
  variant,
  inputId,
  inputRef: externalRef,
  value: controlledValue,
  onValueChange,
  onNavigate,
  placeholder,
  accessibleLabel,
  showSubmitButton = false,
}: {
  locale: Locale;
  variant: "desktop" | "mobile-bar" | "mobile-drawer";
  inputId: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  value?: string;
  onValueChange?: (value: string) => void;
  onNavigate?: () => void;
  placeholder: string;
  accessibleLabel: string;
  showSubmitButton?: boolean;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";
  const reactId = useId();
  const listboxId = `${inputId}-listbox-${reactId}`;

  const [internalValue, setInternalValue] = useState("");
  const query = controlledValue !== undefined ? controlledValue : internalValue;
  const setQuery = (next: string) => {
    if (onValueChange) onValueChange(next);
    else setInternalValue(next);
  };

  const internalInputRef = useRef<HTMLInputElement>(null);
  const inputRef = externalRef ?? internalInputRef;
  const containerRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [fetchState, setFetchState] = useState<{
    query: string;
    loading: boolean;
    error: string | null;
    data: SiteSearchResponse | null;
  }>({
    query: "",
    loading: false,
    error: null,
    data: null,
  });
  const [activeIndex, setActiveIndex] = useState(-1);

  const recent = useSyncExternalStore(
    subscribeRecentSearches,
    getRecentSearches,
    getRecentSearchesServerSnapshot,
  );

  const trimmed = query.trim().slice(0, 100);
  const hasMinQuery = trimmed.length >= 2;
  const response = hasMinQuery ? fetchState.data : null;
  const errorMsg = hasMinQuery ? fetchState.error : null;
  const loading = open && hasMinQuery && (fetchState.loading || fetchState.query !== trimmed);

  // Close dropdown when clicking/tapping outside
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // Debounced live search fetch
  useEffect(() => {
    if (!open || !hasMinQuery) return;

    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      setFetchState((prev) => ({
        query: trimmed,
        loading: true,
        error: null,
        data: prev.data,
      }));
      try {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(trimmed)}&locale=${locale}&limit=3`,
          { signal: controller.signal },
        );
        if (!res.ok) {
          if (res.status === 429) {
            throw new Error(
              ar
                ? "تم إرسال العديد من طلبات البحث. حاول مجددًا بعد لحظة."
                : en
                  ? "Too many search requests. Please wait a moment."
                  : "Trop de requêtes de recherche. Veuillez patienter un instant.",
            );
          }
          throw new Error(
            ar
              ? "تعذر تحميل النتائج حاليًا."
              : en
                ? "Unable to load results right now."
                : "Impossible de charger les résultats pour le moment.",
          );
        }
        const data = (await res.json()) as SiteSearchResponse;
        setFetchState({ query: trimmed, loading: false, error: null, data });
        setActiveIndex(-1);
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setFetchState({
          query: trimmed,
          loading: false,
          error: (err as Error).message,
          data: null,
        });
      }
    }, 200);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, hasMinQuery, trimmed, locale, ar, en]);

  const viewAllHref = hasMinQuery
    ? `/${locale}/recherche?q=${encodeURIComponent(trimmed)}`
    : `/${locale}/recherche`;

  const options = useMemo<SelectableOption[]>(() => {
    const list: SelectableOption[] = [];
    if (!hasMinQuery) {
      if (recent.length > 0) {
        recent.forEach((item, idx) => {
          list.push({ kind: "recent", id: `${inputId}-recent-${idx}`, query: item });
        });
      } else {
        POPULAR_SUGGESTIONS[locale].forEach((item, idx) => {
          list.push({ kind: "suggestion", id: `${inputId}-sug-${idx}`, query: item });
        });
      }
      return list;
    }

    if (response) {
      for (const groupType of SEARCH_ENTITY_TYPES) {
        const group = response.groups[groupType];
        if (!group || group.items.length === 0) continue;
        for (const item of group.items) {
          list.push({
            kind: "result",
            id: `${inputId}-opt-${groupType}-${item.id}`,
            item,
          });
        }
      }
      list.push({
        kind: "view-all",
        id: `${inputId}-view-all`,
        href: viewAllHref,
      });
    }
    return list;
  }, [hasMinQuery, recent, locale, response, inputId, viewAllHref]);

  const activeOption = activeIndex >= 0 && activeIndex < options.length ? options[activeIndex] : null;

  function navigateToSearchPage(targetQuery: string) {
    const clean = targetQuery.trim().slice(0, 100);
    if (clean.length >= 2) {
      saveRecentSearch(clean);
    }
    setOpen(false);
    setActiveIndex(-1);
    onNavigate?.();
    const url = clean
      ? `/${locale}/recherche?q=${encodeURIComponent(clean)}`
      : `/${locale}/recherche`;
    router.push(url);
  }

  function activateOption(option: SelectableOption) {
    if (option.kind === "recent" || option.kind === "suggestion") {
      setQuery(option.query);
      navigateToSearchPage(option.query);
      return;
    }
    if (option.kind === "result") {
      if (trimmed.length >= 2) {
        saveRecentSearch(trimmed);
      }
      setOpen(false);
      setActiveIndex(-1);
      onNavigate?.();
      router.push(option.item.href);
      return;
    }
    if (option.kind === "view-all") {
      navigateToSearchPage(trimmed);
    }
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (open && activeOption) {
      activateOption(activeOption);
      return;
    }
    navigateToSearchPage(query);
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(options.length > 0 ? 0 : -1);
      } else if (options.length > 0) {
        setActiveIndex((prev) => (prev + 1) % options.length);
      }
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(options.length > 0 ? options.length - 1 : -1);
      } else if (options.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? options.length - 1 : prev - 1));
      }
      return;
    }

    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        setActiveIndex(-1);
      }
      return;
    }

    if (event.key === "Enter" && open && activeOption) {
      event.preventDefault();
      activateOption(activeOption);
    }
  }

  const showDropdown = open && (hasMinQuery || recent.length > 0 || POPULAR_SUGGESTIONS[locale].length > 0);

  const dropdownPositionClass =
    variant === "mobile-drawer"
      ? "mt-2 w-full rounded-[16px] border border-[#E5DFD3] bg-white shadow-[0_12px_32px_rgba(11,31,75,0.12)] max-h-[44dvh] overflow-y-auto"
      : variant === "desktop"
        ? "absolute top-full start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-[70] mt-2 w-[min(560px,calc(100vw-2rem))] rounded-[16px] border border-[#E5DFD3] bg-white shadow-[0_16px_38px_rgba(11,31,75,0.14)] max-h-[min(72dvh,540px)] overflow-y-auto"
        : "absolute top-full start-0 end-0 z-[70] mt-3 rounded-[16px] border border-[#E5DFD3] bg-white shadow-[0_16px_38px_rgba(11,31,75,0.12)] max-h-[calc(100dvh-130px)] overflow-y-auto";

  const pillClasses =
    variant === "desktop"
      ? "public-header-search-pill flex items-center w-full h-[44px] rounded-[12px] border border-[#CFC7B8] bg-white hover:border-[#0B1F4B]/50 px-3.5 gap-2"
      : variant === "mobile-bar"
        ? "public-header-search-pill flex items-center flex-1 min-w-0 h-[44px] rounded-[12px] border border-[#CFC7B8] bg-white px-3.5 gap-2"
        : "public-header-search-pill flex items-center w-full min-h-[44px] rounded-[12px] border border-[#CFC7B8] bg-white focus-within:border-[#2559D6] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#2559D6]/20 px-3.5 gap-2";

  return (
    <div ref={containerRef} className="relative w-full" dir={ar ? "rtl" : "ltr"}>
      <form
        action={`/${locale}/recherche`}
        method="get"
        role="search"
        onSubmit={handleFormSubmit}
        className={variant === "mobile-bar" ? "flex items-center gap-2 w-full" : "w-full"}
      >
        <label htmlFor={inputId} className="sr-only">
          {accessibleLabel}
        </label>

        <div className={pillClasses}>
          {variant === "desktop" ? (
            <button
              type="submit"
              className="-ms-1 inline-flex items-center justify-center w-8 h-8 rounded-full text-[#4A5468] hover:text-[#0B172A] shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2559D6]"
              aria-label={ar ? "تنفيذ البحث" : en ? "Submit search" : "Lancer la recherche"}
            >
              <Search size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          ) : (
            <Search size={16} className="text-[#4A5468] shrink-0" aria-hidden="true" />
          )}

          <input
            ref={inputRef}
            id={inputId}
            type="search"
            name="q"
            role="combobox"
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-expanded={showDropdown}
            aria-controls={listboxId}
            aria-activedescendant={activeOption ? activeOption.id : undefined}
            aria-keyshortcuts={variant === "desktop" ? "Control+k Meta+k" : undefined}
            value={query}
            onFocus={() => setOpen(true)}
            onClick={() => {
              if (!open) setOpen(true);
            }}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
              setActiveIndex(-1);
            }}
            onKeyDown={handleInputKeyDown}
            maxLength={100}
            autoComplete="off"
            placeholder={placeholder}
            className="public-header-search-input w-full min-w-0 bg-transparent text-[13.5px] text-[#0B172A] placeholder:text-[#68758A] focus:outline-none"
          />

          {query.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setFetchState({ query: "", loading: false, error: null, data: null });
                setActiveIndex(-1);
                setOpen(true);
                inputRef.current?.focus();
              }}
              className="inline-flex items-center justify-center w-7 h-7 rounded-full text-[#68758A] hover:text-[#0B172A] hover:bg-[#E8EDF4] shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2559D6]"
              aria-label={ar ? "مسح البحث" : en ? "Clear search" : "Effacer la recherche"}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>

        {showSubmitButton && (
          <button
            type="submit"
            className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-[12px] bg-[#0B1F4B] text-white text-[13px] font-semibold hover:bg-[#16336E] shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
          >
            {ar ? "بحث" : en ? "Search" : "Rechercher"}
          </button>
        )}
      </form>

      {showDropdown && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={
            ar
              ? "اقتراحات ونتائج البحث"
              : en
                ? "Search suggestions and results"
                : "Suggestions et résultats de recherche"
          }
          className={dropdownPositionClass}
        >
          {/* Recent searches / popular suggestions when query < 2 */}
          {!hasMinQuery ? (
            <div className="p-2.5">
              {recent.length > 0 ? (
                <div role="group" aria-labelledby={`${inputId}-recent-heading`}>
                  <div className="flex items-center justify-between px-2 py-1.5">
                    <span
                      id={`${inputId}-recent-heading`}
                      className="text-[11px] font-bold uppercase tracking-wider text-[#68758A]"
                    >
                      {ar ? "عمليات البحث الأخيرة" : en ? "Recent searches" : "Recherches récentes"}
                    </span>
                    <button
                      type="button"
                      onClick={() => clearRecentSearches()}
                      className="text-[11.5px] font-semibold text-[#4A5468] hover:text-[#0B172A] px-1.5 py-0.5 rounded focus-visible:outline-2 focus-visible:outline-[#2559D6]"
                    >
                      {ar ? "مسح الكل" : en ? "Clear" : "Effacer"}
                    </button>
                  </div>
                  <div className="flex flex-col gap-0.5 mt-1">
                    {options.map((opt, idx) => {
                      if (opt.kind !== "recent") return null;
                      const isActive = idx === activeIndex;
                      return (
                        <div
                          key={opt.id}
                          id={opt.id}
                          role="option"
                          aria-selected={isActive}
                          onMouseEnter={() => setActiveIndex(idx)}
                          className={`flex items-center justify-between gap-2 rounded-[9px] px-2.5 min-h-[40px] cursor-pointer ${
                            isActive ? "bg-[#EEF4FC] text-[#0B172A]" : "text-[#2D3A4F] hover:bg-[#F6F8FB]"
                          }`}
                        >
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => activateOption(opt)}
                            className="flex items-center gap-2.5 flex-1 min-w-0 py-1.5 text-start text-[13.5px] font-medium"
                          >
                            <Clock size={14} className="text-[#68758A] shrink-0" aria-hidden="true" />
                            <span className="truncate">{opt.query}</span>
                          </button>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={(e) => {
                              e.stopPropagation();
                              removeRecentSearch(opt.query);
                            }}
                            aria-label={
                              ar
                                ? `حذف ${opt.query} من السجل`
                                : en
                                  ? `Remove ${opt.query}`
                                  : `Supprimer ${opt.query}`
                            }
                            className="inline-flex items-center justify-center w-7 h-7 rounded-full text-[#68758A] hover:text-[#0B172A] hover:bg-white shrink-0"
                          >
                            <X size={13} aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div role="group" aria-labelledby={`${inputId}-pop-heading`}>
                  <div className="px-2 py-1.5">
                    <span
                      id={`${inputId}-pop-heading`}
                      className="text-[11px] font-bold uppercase tracking-wider text-[#68758A]"
                    >
                      {ar ? "مواضيع شائعة" : en ? "Popular searches" : "Recherches populaires"}
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5 mt-1">
                    {options.map((opt, idx) => {
                      if (opt.kind !== "suggestion") return null;
                      const isActive = idx === activeIndex;
                      return (
                        <button
                          key={opt.id}
                          id={opt.id}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => activateOption(opt)}
                          className={`flex items-center gap-2.5 w-full rounded-[9px] px-2.5 min-h-[40px] text-start text-[13.5px] font-medium ${
                            isActive ? "bg-[#EEF4FC] text-[#0B172A]" : "text-[#2D3A4F] hover:bg-[#F6F8FB]"
                          }`}
                        >
                          <Sparkles size={14} className="text-[#A66F24] shrink-0" aria-hidden="true" />
                          <span className="truncate">{opt.query}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : loading && !response ? (
            <div className="p-3 space-y-2.5" aria-busy="true" aria-live="polite">
              <div className="h-3 w-28 rounded bg-[#EEF2F7] motion-safe:animate-pulse" />
              <div className="h-11 w-full rounded-[9px] bg-[#F4F6FA] motion-safe:animate-pulse" />
              <div className="h-11 w-full rounded-[9px] bg-[#F4F6FA] motion-safe:animate-pulse" />
              <div className="h-11 w-full rounded-[9px] bg-[#F4F6FA] motion-safe:animate-pulse" />
            </div>
          ) : errorMsg ? (
            <div className="p-4 text-[13px] text-[#B91C1C]" role="alert">
              {errorMsg}
            </div>
          ) : response && response.total === 0 ? (
            <div className="p-4 text-center">
              <p className="text-[13.5px] font-semibold text-[#0B172A]">
                {ar
                  ? `لم يتم العثور على نتائج لـ "${trimmed}"`
                  : en
                    ? `No results found for "${trimmed}"`
                    : `Aucun résultat pour « ${trimmed} »`}
              </p>
              <p className="text-[12.5px] text-[#68758A] mt-1">
                {ar
                  ? "جرّب كلمات مفتاحية أخرى أو تصفح صفحة البحث الكاملة."
                  : en
                    ? "Try another keyword or open the full search page."
                    : "Essayez un autre mot-clé ou ouvrez la page de recherche complète."}
              </p>
              <Link
                href={viewAllHref}
                onClick={() => navigateToSearchPage(trimmed)}
                className="inline-flex items-center gap-1.5 mt-3 px-3.5 py-2 rounded-full bg-[#EEF4FC] text-[#0B172A] text-[12.5px] font-semibold hover:bg-[#DDE9F8]"
              >
                <span>{ar ? "صفحة البحث" : en ? "Search page" : "Ouvrir la recherche"}</span>
                <DirectionalIcon icon={ArrowRight} size={14} />
              </Link>
            </div>
          ) : response ? (
            <div className="divide-y divide-[#EEF2F7]">
              {SEARCH_ENTITY_TYPES.map((groupType) => {
                const group = response.groups[groupType];
                if (!group || group.items.length === 0) return null;
                const label = GROUP_META[groupType][locale];

                return (
                  <div
                    key={groupType}
                    role="group"
                    aria-labelledby={`${inputId}-grp-${groupType}`}
                    className="p-2"
                  >
                    <div className="flex items-center justify-between px-2.5 py-1">
                      <span
                        id={`${inputId}-grp-${groupType}`}
                        className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#68758A]"
                      >
                        <GroupIcon type={groupType} />
                        <span>{label}</span>
                      </span>
                      <span className="text-[11px] font-semibold text-[#68758A]">
                        {group.total}
                      </span>
                    </div>

                    <div className="flex flex-col gap-0.5 mt-0.5">
                      {group.items.map((item) => {
                        const optIdx = options.findIndex(
                          (o) => o.kind === "result" && o.item.id === item.id && o.item.type === item.type,
                        );
                        const opt = optIdx >= 0 ? options[optIdx] : null;
                        const isActive = optIdx >= 0 && optIdx === activeIndex;

                        return (
                          <Link
                            key={`${item.type}-${item.id}`}
                            id={opt?.id}
                            href={item.href}
                            role="option"
                            aria-selected={isActive}
                            onMouseEnter={() => {
                              if (optIdx >= 0) setActiveIndex(optIdx);
                            }}
                            onClick={() => {
                              if (trimmed.length >= 2) {
                                saveRecentSearch(trimmed);
                              }
                              setOpen(false);
                              setActiveIndex(-1);
                              onNavigate?.();
                            }}
                            className={`flex flex-col gap-0.5 rounded-[9px] px-2.5 py-2 text-start transition-colors ${
                              isActive
                                ? "bg-[#EEF4FC] text-[#0B172A]"
                                : "hover:bg-[#F6F8FB] text-[#0B172A]"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2 min-w-0">
                              <span className="text-[13.5px] font-semibold leading-snug line-clamp-2 min-w-0">
                                <HighlightedText text={item.title} ranges={item.highlights.title} />
                              </span>
                              <span className="text-[11px] font-medium text-[#68758A] shrink-0 max-w-[140px] truncate pt-0.5">
                                {item.badge}
                              </span>
                            </div>
                            {item.meta && (
                              <span className="text-[12px] text-[#4A5468] truncate">
                                {item.meta}
                              </span>
                            )}
                            {item.highlights.title.length === 0 &&
                              item.highlights.snippet.length > 0 &&
                              item.snippet && (
                                <span className="text-[11.5px] text-[#4A5468] line-clamp-1">
                                  <HighlightedText text={item.snippet} ranges={item.highlights.snippet} />
                                </span>
                              )}
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {/* Footer: View all results */}
              {(() => {
                const viewAllIdx = options.findIndex((o) => o.kind === "view-all");
                const viewAllOpt = viewAllIdx >= 0 ? options[viewAllIdx] : null;
                const isActive = viewAllIdx >= 0 && viewAllIdx === activeIndex;

                return (
                  <div className="p-2 bg-[#FAFBFD] sticky bottom-0 border-t border-[#E8EDF4]">
                    <Link
                      id={viewAllOpt?.id}
                      href={viewAllHref}
                      role="option"
                      aria-selected={isActive}
                      onMouseEnter={() => {
                        if (viewAllIdx >= 0) setActiveIndex(viewAllIdx);
                      }}
                      onClick={() => {
                        if (trimmed.length >= 2) {
                          saveRecentSearch(trimmed);
                        }
                        setOpen(false);
                        setActiveIndex(-1);
                        onNavigate?.();
                      }}
                      className={`flex items-center justify-between w-full rounded-[9px] px-3 min-h-[42px] text-[13px] font-bold ${
                        isActive
                          ? "bg-[#0B1F4B] text-white"
                          : "text-[#0B1F4B] hover:bg-[#EEF4FC]"
                      }`}
                    >
                      <span>
                        {ar
                          ? `عرض جميع النتائج (${response.total})`
                          : en
                            ? `View all results (${response.total})`
                            : `Voir tous les résultats (${response.total})`}
                      </span>
                      <DirectionalIcon
                        icon={ArrowRight}
                        size={15}
                        className="shrink-0"
                      />
                    </Link>
                  </div>
                );
              })()}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
