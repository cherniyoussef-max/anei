import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { SEARCH_ENTITY_TYPES, type SearchFilterType } from "@/lib/search/types";
import { searchSiteContent } from "@/server/search";
import { publicDataOr } from "@/server/queries/public-fallback";
import { SearchResultsView } from "@/components/search/SearchResultsView";
import "./recherche.css";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
function one(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function parseFilterType(raw: string): SearchFilterType {
  if (raw === "all") return "all";
  if ((SEARCH_ENTITY_TYPES as readonly string[]).includes(raw)) {
    return raw as SearchFilterType;
  }
  return "all";
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<SearchParams>;
}): Promise<Metadata> {
  const { locale } = await params;
  const raw = await searchParams;
  const q = one(raw.q).trim().slice(0, 100);
  const ar = locale === "ar";
  const en = locale === "en";

  const title = q
    ? ar
      ? `نتائج البحث: ${q} | ANEI`
      : en
        ? `Search: ${q} | ANEI`
        : `Recherche : ${q} | ANEI`
    : ar
      ? "البحث الشامل | ANEI"
      : en
        ? "Search | ANEI"
        : "Recherche sur le site | ANEI";

  return {
    title,
    description: ar
      ? "ابحث في الدورات التكوينية والأدلة البيداغوجية والأخبار والمرافقين والأخصائيين في الأكاديمية."
      : en
        ? "Search across ANEI courses, practical guides, news, AVS profiles and specialists."
        : "Recherchez parmi les formations certifiantes, guides pratiques, actualités, AVS et spécialistes de l’ANEI.",
    alternates: {
      canonical: `/${locale}/recherche`,
      languages: {
        fr: "/fr/recherche",
        ar: "/ar/recherche",
        en: "/en/recherche",
      },
    },
    robots: q ? { index: false, follow: true } : undefined,
  };
}

export default async function SearchPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const raw = await searchParams;
  const query = one(raw.q).normalize("NFKC").trim().slice(0, 100);
  const filterType = parseFilterType(one(raw.type));

  const data =
    query.length >= 2
      ? await publicDataOr(
          "site-search-page",
          () =>
            searchSiteContent({
              query,
              locale,
              type: "all",
              limitPerGroup: 24,
            }),
          null,
        )
      : null;

  return (
    <SearchResultsView
      key={`${query}:${filterType}`}
      locale={locale}
      initialQuery={query}
      initialType={filterType}
      initialData={data}
    />
  );
}
