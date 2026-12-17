"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  Clock,
  GraduationCap,
  Newspaper,
  Sparkles,
  Stethoscope,
  UserCheck,
} from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";
import { PageHero } from "@/components/ui/PageHero";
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
      return <GraduationCap size={16} className="text-[var(--brand-navy)] shrink-0" aria-hidden="true" />;
    case "resource":
      return <BookOpen size={16} className="text-[var(--brand-gold-accent)] shrink-0" aria-hidden="true" />;
    case "news":
      return <Newspaper size={16} className="text-[#14765A] shrink-0" aria-hidden="true" />;
    case "avs":
      return <UserCheck size={16} className="text-[var(--brand-navy)] shrink-0" aria-hidden="true" />;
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
    <article className="anei-search-card flex flex-col justify-between gap-4 p-6 bg-white border border-[var(--border-warm)] rounded-[20px]">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-bold uppercase tracking-wider rtl:tracking-normal text-[var(--brand-gold-accent)]">
            <TypeIcon type={item.type} />
            <span>{TAB_LABELS[item.type][locale]}</span>
          </span>
          {item.badge && (
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[var(--surface-page-warm)] border border-[var(--border-warm)] text-[var(--brand-navy)] text-[11.5px] font-semibold">
              {item.badge}
            </span>
          )}
        </div>

        <h3 className="text-lg font-bold text-[var(--brand-navy)] leading-snug m-0">
          <Link
            href={item.href}
            className="hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-navy)] rounded"
          >
            <HighlightedText text={item.title} ranges={item.highlights.title} />
          </Link>
        </h3>

        {item.snippet && (
          <p className="mt-2 text-sm text-[var(--text-secondary-warm)] leading-relaxed line-clamp-3 mb-0">
            <HighlightedText text={item.snippet} ranges={item.highlights.snippet} />
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 pt-3.5 mt-auto border-t border-[var(--border-warm)] text-xs text-[var(--text-muted-warm)]">
        <span className="truncate">{item.meta}</span>
        <Link
          href={item.href}
          className="anei-text-link inline-flex items-center gap-1.5 font-bold text-[var(--brand-navy)] shrink-0 min-h-[36px]"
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

  function runTopicSearch(term: string) {
    const clean = term.trim().slice(0, 100);
    if (clean.length >= 2) {
      saveRecentSearch(clean);
    }
    const params = new URLSearchParams();
    if (clean) params.set("q", clean);
    if (activeTab !== "all") params.set("type", activeTab);
    const qs = params.toString();
    router.push(qs ? `/${locale}/recherche?${qs}` : `/${locale}/recherche`);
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

  const breadcrumbs = [
    { label: ar ? "الرئيسية" : en ? "Home" : "Accueil", href: `/${locale}` },
    { label: ar ? "البحث" : en ? "Search" : "Recherche" },
  ];

  return (
    <div className="anei-search-page min-h-screen" dir={ar ? "rtl" : "ltr"}>
      <PageHero
        breadcrumbLabel={ar ? "مسار التنقل" : en ? "Breadcrumb" : "Fil d’Ariane"}
        breadcrumbs={breadcrumbs}
        eyebrow={ar ? "البحث في المنصة" : en ? "Site search" : "Recherche sur le site"}
        title={titleText}
        description={
          ar
            ? "تصفّح النتائج عبر التكوينات والمكتبة البيداغوجية والأخبار ودليل المرافقين والأخصائيين."
            : en
              ? "Browse matching certified courses, practical guides, news, AVS and specialists."
              : "Explorez en un seul endroit les formations certifiantes, guides pratiques, actualités, AVS et spécialistes."
        }
      >
        {hasSearched && initialData ? (
          <div
            role="tablist"
            aria-label={ar ? "تصفية النتائج حسب النوع" : en ? "Filter results by type" : "Filtrer par catégorie"}
            className="anei-search-tablist w-full"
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
                  className="anei-search-tab anei-chip"
                >
                  <span>{TAB_LABELS[tabKey][locale]}</span>
                  <span className="anei-search-tab-count">{count}</span>
                </button>
              );
            })}
          </div>
        ) : null}
      </PageHero>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10">
        {!hasSearched ? (
          <div className="space-y-8">
            {trimmedInitial.length === 1 && (
              <p
                role="status"
                className="rounded-[12px] border border-[var(--border-warm)] bg-white px-4 py-3 text-sm text-[var(--text-secondary-warm)]"
              >
                {ar
                  ? "يرجى إدخال حرفين على الأقل في شريط البحث العلوي."
                  : en
                    ? "Please enter at least 2 characters in the header search bar."
                    : "Veuillez saisir au moins 2 caractères dans la barre de recherche en haut."}
              </p>
            )}

            {recent.length > 0 && (
              <section aria-labelledby="search-recent-title">
                <div className="flex items-center justify-between mb-3">
                  <h2
                    id="search-recent-title"
                    className="text-base font-bold text-[var(--brand-navy)] flex items-center gap-2"
                  >
                    <Clock size={16} className="text-[var(--text-muted-warm)]" aria-hidden="true" />
                    <span>{ar ? "عمليات البحث الأخيرة" : en ? "Recent searches" : "Recherches récentes"}</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => clearRecentSearches()}
                    className="text-xs font-semibold text-[var(--text-muted-warm)] hover:text-[var(--brand-navy)] underline underline-offset-2 min-h-[44px] px-2"
                  >
                    {ar ? "مسح السجل" : en ? "Clear history" : "Effacer l’historique"}
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {recent.map((term) => (
                    <button
                      key={term}
                      type="button"
                      onClick={() => runTopicSearch(term)}
                      className="anei-chip inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-full border border-[var(--border-warm)] bg-white text-sm font-medium text-[var(--brand-navy)] hover:border-[var(--brand-navy)]"
                    >
                      <Clock size={13} className="text-[var(--text-muted-warm)]" aria-hidden="true" />
                      <span>{term}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section aria-labelledby="search-suggestions-title">
              <h2
                id="search-suggestions-title"
                className="text-base font-bold text-[var(--brand-navy)] flex items-center gap-2 mb-3"
              >
                <Sparkles size={16} className="text-[var(--brand-gold-accent)]" aria-hidden="true" />
                <span>{ar ? "اقتراحات البحث" : en ? "Suggested topics" : "Recherches suggérées"}</span>
              </h2>
              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS[locale].map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => runTopicSearch(suggestion)}
                    className="anei-chip inline-flex items-center min-h-[44px] px-4 rounded-full border border-[var(--border-warm)] bg-white text-sm font-semibold text-[var(--brand-navy)] hover:border-[var(--brand-navy)]"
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
              <h2 className="text-sm font-bold uppercase tracking-wider rtl:tracking-normal text-[var(--text-muted-warm)] mb-3">
                {ar ? "جرّب البحث عن" : en ? "Try searching for" : "Suggestions de recherche"}
              </h2>
              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS[locale].map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => runTopicSearch(suggestion)}
                    className="anei-chip inline-flex items-center min-h-[44px] px-4 rounded-full border border-[var(--border-warm)] bg-white text-sm font-semibold text-[var(--brand-navy)] hover:border-[var(--brand-navy)]"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div>
            <p role="status" className="text-sm font-semibold text-[var(--text-secondary-warm)] mb-5 pb-3 border-b border-[var(--border-warm)]">
              {activeTab === "all"
                ? ar
                  ? `تم العثور على ${totalResults} نتيجة`
                  : en
                    ? `${totalResults} result${totalResults === 1 ? "" : "s"} found`
                    : `${totalResults} résultat${totalResults === 1 ? "" : "s"} trouvé${totalResults === 1 ? "" : "s"}`
                : ar
                  ? `${visibleItems.length} نتيجة في ${TAB_LABELS[activeTab][locale]}`
                  : en
                    ? `${visibleItems.length} result${visibleItems.length === 1 ? "" : "s"} in ${TAB_LABELS[activeTab][locale]}`
                    : `${visibleItems.length} résultat${visibleItems.length === 1 ? "" : "s"} dans ${TAB_LABELS[activeTab][locale]}`}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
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
