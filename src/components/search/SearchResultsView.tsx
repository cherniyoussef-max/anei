"use client";

import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { DirectionalIcon } from "@/components/ui/Icon";
import type { Locale } from "@/types";
import {
  SEARCH_ENTITY_TYPES,
  type SearchEntityType,
  type SearchFilterType,
  type SearchResultItem,
  type SiteSearchResponse,
} from "@/lib/search/types";
import {
  clearRecentSearches,
  getRecentSearches,
  getRecentSearchesServerSnapshot,
  saveRecentSearch,
  subscribeRecentSearches,
} from "@/lib/search/recent-searches";
import { HighlightedText } from "@/components/search/HighlightedText";
import { EmptyState } from "@/components/ui/EmptyState";

const TAB_LABELS: Record<SearchFilterType, { fr: string; ar: string; en: string }> = {
  all: { fr: "Tout", ar: "الكل", en: "All" },
  formation: { fr: "Formations", ar: "التكوينات", en: "Courses" },
  resource: { fr: "Bibliothèque", ar: "المكتبة", en: "Library" },
  news: { fr: "Actualités", ar: "الأخبار", en: "News" },
  avs: { fr: "AVS", ar: "المرافقون", en: "AVS" },
  specialist: { fr: "Spécialistes", ar: "الأخصائيون", en: "Specialists" },
};

const SUGGESTIONS: Record<Locale, string[]> = {
  fr: [
    "Autisme (TSA)",
    "AVS",
    "Troubles DYS",
    "Inclusion scolaire",
    "Orthophoniste",
    "Guide pratique",
  ],
  ar: [
    "طيف التوحد",
    "مرافق مدرسي",
    "صعوبات التعلم",
    "الدمج المدرسي",
    "تقويم النطق",
    "دليل عملي",
  ],
  en: [
    "Autism (ASD)",
    "AVS",
    "Learning disorders",
    "School inclusion",
    "Speech therapy",
    "Practical guide",
  ],
};

function TypeIcon({ type }: { type: SearchEntityType }) {
  switch (type) {
    case "formation":
      return <GraduationCap size={16} className="text-[#2559D6] shrink-0" aria-hidden="true" />;
    case "resource":
      return <BookOpen size={16} className="text-[#7A5C1C] shrink-0" aria-hidden="true" />;
    case "news":
      return <Newspaper size={16} className="text-[#14765A] shrink-0" aria-hidden="true" />;
    case "avs":
      return <UserCheck size={16} className="text-[#0B1F4B] shrink-0" aria-hidden="true" />;
    case "specialist":
      return <Stethoscope size={16} className="text-[#1B3A7A] shrink-0" aria-hidden="true" />;
  }
}

function SearchResultCard({
  item,
  locale,
}: {
  item: SearchResultItem;
  locale: Locale;
}) {
  const ar = locale === "ar";
  return (
    <article className="anei-search-card">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-[#4A5468]">
            <TypeIcon type={item.type} />
            <span>{TAB_LABELS[item.type][locale]}</span>
          </span>
          {item.badge && (
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#EEF4FC] text-[#0B1F4B] text-[11.5px] font-semibold">
              {item.badge}
            </span>
          )}
        </div>

        <h3 className="text-[1.0625rem] font-bold text-[#0B1F4B] leading-snug">
          <Link
            href={item.href}
            className="hover:text-[#2559D6] hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6] rounded"
          >
            <HighlightedText text={item.title} ranges={item.highlights.title} />
          </Link>
        </h3>

        {item.snippet && (
          <p className="mt-2 text-[0.9rem] text-[#3D4A5C] leading-relaxed line-clamp-3">
            <HighlightedText text={item.snippet} ranges={item.highlights.snippet} />
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#F1EFE9] text-[12.5px] text-[#5B6B90]">
        <span className="truncate">{item.meta}</span>
        <Link
          href={item.href}
          className="inline-flex items-center gap-1 font-bold text-[#0B1F4B] hover:text-[#2559D6] shrink-0"
        >
          <span>{ar ? "عرض" : locale === "en" ? "Open" : "Consulter"}</span>
          <DirectionalIcon icon={ArrowRight} size={14} />
        </Link>
      </div>
    </article>
  );
}

export function SearchResultsView({
  locale,
  initialQuery,
  initialType,
  initialData,
}: {
  locale: Locale;
  initialQuery: string;
  initialType: SearchFilterType;
  initialData: SiteSearchResponse | null;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";

  const [inputQuery, setInputQuery] = useState(initialQuery);
  const [activeTab, setActiveTab] = useState<SearchFilterType>(initialType);
  const recent = useSyncExternalStore(
    subscribeRecentSearches,
    getRecentSearches,
    getRecentSearchesServerSnapshot,
  );

  useEffect(() => {
    if (initialQuery.trim().length >= 2) {
      saveRecentSearch(initialQuery.trim());
    }
  }, [initialQuery]);

  function submitQuery(nextQuery: string) {
    const clean = nextQuery.trim().slice(0, 100);
    if (clean.length >= 2) {
      saveRecentSearch(clean);
    }
    const params = new URLSearchParams();
    if (clean) params.set("q", clean);
    if (activeTab !== "all") params.set("type", activeTab);
    const qs = params.toString();
    router.push(qs ? `/${locale}/recherche?${qs}` : `/${locale}/recherche`);
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitQuery(inputQuery);
  }

  function selectTab(nextType: SearchFilterType) {
    setActiveTab(nextType);
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (nextType === "all") params.delete("type");
      else params.set("type", nextType);
      const qs = params.toString();
      const nextUrl = qs ? `/${locale}/recherche?${qs}` : `/${locale}/recherche`;
      window.history.replaceState(null, "", nextUrl);
    }
  }

  const trimmedInitial = initialQuery.trim();
  const hasSearched = trimmedInitial.length >= 2;
  const totalResults = initialData?.total ?? 0;

  const visibleItems =
    activeTab === "all"
      ? SEARCH_ENTITY_TYPES.flatMap((t) => initialData?.groups[t].items ?? [])
      : initialData?.groups[activeTab].items ?? [];

  const titleText = hasSearched
    ? ar
      ? `نتائج البحث عن «${trimmedInitial}»`
      : en
        ? `Search results for “${trimmedInitial}”`
        : `Résultats pour « ${trimmedInitial} »`
    : ar
      ? "البحث الشامل في الأكاديمية"
      : en
        ? "Search ANEI"
        : "Rechercher sur ANEI";

  return (
    <div className="anei-search-page" dir={ar ? "rtl" : "ltr"}>
      <header className="anei-search-header">
        <div className="anei-search-shell">
          <nav
            className="anei-search-breadcrumb"
            aria-label={ar ? "مسار التنقل" : en ? "Breadcrumb" : "Fil d’Ariane"}
          >
            <Link href={`/${locale}`}>
              {ar ? "الرئيسية" : en ? "Home" : "Accueil"}
            </Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">
              {ar ? "البحث" : en ? "Search" : "Recherche"}
            </span>
          </nav>

          <h1>{titleText}</h1>
          <p className="mt-2 text-[0.95rem] text-[#4A5468] max-w-[60ch]">
            {ar
              ? "ابحث في الدورات التكوينية والمكتبة البيداغوجية والأخبار ودليل المرافقين والأخصائيين."
              : en
                ? "Search across certified courses, practical guides, academy news, AVS and specialists."
                : "Explorez en un seul endroit les formations certifiantes, guides pratiques, actualités, AVS et spécialistes."}
          </p>

          <form
            action={`/${locale}/recherche`}
            method="get"
            role="search"
            onSubmit={handleFormSubmit}
            className="anei-search-bar-form"
          >
            <Search size={18} className="text-[#4A5468] shrink-0" aria-hidden="true" />
            <label htmlFor="page-search-input" className="sr-only">
              {ar ? "كلمة البحث" : en ? "Search query" : "Terme de recherche"}
            </label>
            <input
              id="page-search-input"
              type="search"
              name="q"
              value={inputQuery}
              onChange={(e) => setInputQuery(e.target.value)}
              maxLength={100}
              autoComplete="off"
              placeholder={
                ar
                  ? "مثال: طيف التوحد، صعوبات التعلم، مرافق مدرسي..."
                  : en
                    ? "e.g. Autism, DYS, AVS, speech therapy..."
                    : "Ex. : autisme, élève, troubles DYS, orthophoniste..."
              }
              className="anei-search-bar-input"
            />
            {inputQuery.length > 0 ? (
              <button
                type="button"
                onClick={() => setInputQuery("")}
                aria-label={ar ? "مسح النص" : en ? "Clear input" : "Effacer"}
                className="inline-flex items-center justify-center w-9 h-9 rounded-full text-[#68758A] hover:text-[#0B172A] hover:bg-[#E8EDF4]"
              >
                <X size={16} aria-hidden="true" />
              </button>
            ) : (
              <span aria-hidden="true" />
            )}
            <button
              type="submit"
              className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-[9px] bg-[#0B1F4B] text-white text-[13.5px] font-bold hover:bg-[#1B3A7A] shrink-0"
            >
              {ar ? "بحث" : en ? "Search" : "Rechercher"}
            </button>
          </form>

          {hasSearched && initialData && (
            <div
              role="tablist"
              aria-label={ar ? "تصفية النتائج حسب النوع" : en ? "Filter results by type" : "Filtrer par catégorie"}
              className="anei-search-tablist mt-4"
            >
              {(["all", ...SEARCH_ENTITY_TYPES] as const).map((tabKey) => {
                const count =
                  tabKey === "all"
                    ? initialData.total
                    : initialData.groups[tabKey].total;
                const selected = activeTab === tabKey;
                return (
                  <button
                    key={tabKey}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => selectTab(tabKey)}
                    className="anei-search-tab"
                  >
                    <span>{TAB_LABELS[tabKey][locale]}</span>
                    <span className="anei-search-tab-count">{count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </header>

      <div className="anei-search-shell anei-search-body">
        {!hasSearched ? (
          <div className="space-y-8">
            {trimmedInitial.length === 1 && (
              <p
                role="status"
                className="rounded-[10px] border border-[#E5E0D6] bg-white px-4 py-3 text-[13.5px] text-[#4A5468]"
              >
                {ar
                  ? "يرجى إدخال حرفين على الأقل لبدء البحث."
                  : en
                    ? "Please enter at least 2 characters to search."
                    : "Veuillez saisir au moins 2 caractères pour lancer la recherche."}
              </p>
            )}

            {recent.length > 0 && (
              <section aria-labelledby="search-recent-title">
                <div className="flex items-center justify-between mb-3">
                  <h2
                    id="search-recent-title"
                    className="text-base font-bold text-[#0B1F4B] flex items-center gap-2"
                  >
                    <Clock size={16} className="text-[#68758A]" aria-hidden="true" />
                    <span>{ar ? "عمليات البحث الأخيرة" : en ? "Recent searches" : "Recherches récentes"}</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => clearRecentSearches()}
                    className="text-xs font-semibold text-[#4A5468] hover:text-[#0B1F4B] underline underline-offset-2"
                  >
                    {ar ? "مسح السجل" : en ? "Clear history" : "Effacer l’historique"}
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {recent.map((term) => (
                    <button
                      key={term}
                      type="button"
                      onClick={() => {
                        setInputQuery(term);
                        submitQuery(term);
                      }}
                      className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-full border border-[#DFE5EE] bg-white text-[13.5px] font-medium text-[#0B1F4B] hover:border-[#0B1F4B]"
                    >
                      <Clock size={13} className="text-[#68758A]" aria-hidden="true" />
                      <span>{term}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section aria-labelledby="search-suggestions-title">
              <h2
                id="search-suggestions-title"
                className="text-base font-bold text-[#0B1F4B] flex items-center gap-2 mb-3"
              >
                <Sparkles size={16} className="text-[#A66F24]" aria-hidden="true" />
                <span>{ar ? "اقتراحات البحث" : en ? "Suggested topics" : "Recherches suggérées"}</span>
              </h2>
              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS[locale].map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => {
                      setInputQuery(suggestion);
                      submitQuery(suggestion);
                    }}
                    className="inline-flex items-center min-h-[40px] px-4 rounded-full border border-[#E5E0D6] bg-white text-[13.5px] font-semibold text-[#0B1F4B] hover:border-[#2559D6] hover:bg-[#EEF4FC]"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </section>
          </div>
        ) : totalResults === 0 || visibleItems.length === 0 ? (
          <div>
            <EmptyState
              locale={locale}
              icon="search"
              title={
                ar
                  ? "لا توجد نتائج مطابقة لهذا البحث"
                  : en
                    ? "No matching results found"
                    : "Aucun résultat trouvé"
              }
              description={
                ar
                  ? `لم نجد نتائج مطابقة لـ «${trimmedInitial}» في هذا القسم. جرّب اختيار تبويب آخر أو استخدام أحد المواضيع المقترحة أدناه.`
                  : en
                    ? `We found no matches for “${trimmedInitial}” in this section. Try another tab or one of the suggested topics below.`
                    : `Aucun contenu ne correspond à « ${trimmedInitial} » dans cette catégorie. Essayez un autre onglet ou l’une des suggestions ci-dessous.`
              }
              action={{
                label: ar ? "استكشاف التكوينات" : en ? "Browse courses" : "Explorer les formations",
                href: `/${locale}/formations`,
              }}
              secondaryAction={{
                label: ar ? "المكتبة البيداغوجية" : en ? "Resource library" : "Bibliothèque pédagogique",
                href: `/${locale}/bibliotheque`,
              }}
            />

            <div className="mt-6">
              <h2 className="text-sm font-bold uppercase tracking-wider text-[#68758A] mb-3">
                {ar ? "جرّب البحث عن" : en ? "Try searching for" : "Suggestions de recherche"}
              </h2>
              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS[locale].map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => {
                      setInputQuery(suggestion);
                      submitQuery(suggestion);
                    }}
                    className="inline-flex items-center min-h-[40px] px-4 rounded-full border border-[#E5E0D6] bg-white text-[13.5px] font-semibold text-[#0B1F4B] hover:border-[#2559D6] hover:bg-[#EEF4FC]"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : activeTab === "all" && initialData ? (
          <div className="space-y-10">
            <p role="status" className="text-[14px] font-semibold text-[#4A5468]">
              {ar
                ? `تم العثور على ${totalResults} نتيجة`
                : en
                  ? `${totalResults} result${totalResults === 1 ? "" : "s"} found`
                  : `${totalResults} résultat${totalResults === 1 ? "" : "s"} trouvé${totalResults === 1 ? "" : "s"}`}
            </p>

            {SEARCH_ENTITY_TYPES.map((groupType) => {
              const group = initialData.groups[groupType];
              if (!group || group.items.length === 0) return null;

              return (
                <section key={groupType} aria-labelledby={`search-sec-${groupType}`}>
                  <div className="flex items-center justify-between gap-3 pb-2.5 mb-4 border-b border-[#E5E0D6]">
                    <h2
                      id={`search-sec-${groupType}`}
                      className="text-lg font-bold text-[#0B1F4B] flex items-center gap-2"
                    >
                      <TypeIcon type={groupType} />
                      <span>{TAB_LABELS[groupType][locale]}</span>
                      <span className="text-sm font-semibold text-[#68758A]">
                        ({group.total})
                      </span>
                    </h2>
                    {group.items.length > 2 && (
                      <button
                        type="button"
                        onClick={() => selectTab(groupType)}
                        className="text-[13px] font-semibold text-[#2559D6] hover:underline underline-offset-2"
                      >
                        {ar ? "تصفية هذا القسم" : en ? "Filter to this section" : "Filtrer cette section"}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {group.items.map((item) => (
                      <SearchResultCard key={`${item.type}-${item.id}`} item={item} locale={locale} />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <div>
            <p role="status" className="text-[14px] font-semibold text-[#4A5468] mb-4">
              {ar
                ? `${visibleItems.length} نتيجة في ${TAB_LABELS[activeTab][locale]}`
                : en
                  ? `${visibleItems.length} result${visibleItems.length === 1 ? "" : "s"} in ${TAB_LABELS[activeTab][locale]}`
                  : `${visibleItems.length} résultat${visibleItems.length === 1 ? "" : "s"} dans ${TAB_LABELS[activeTab][locale]}`}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {visibleItems.map((item) => (
                <SearchResultCard key={`${item.type}-${item.id}`} item={item} locale={locale} />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
