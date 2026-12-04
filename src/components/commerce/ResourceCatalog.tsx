"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import type { Locale } from "@/types";
import type { PaymentProvider } from "@/server/payments/types";
import { formatMillimes } from "@/lib/i18n";
import { Icon } from "@/components/ui/Icon";
import { CheckoutButton } from "@/components/commerce/CheckoutButton";
import { Pagination } from "@/components/ui/Pagination";
import { EmptyState } from "@/components/ui/EmptyState";

export type CatalogResource = {
  id: string;
  title: string;
  description: string;
  audience: string;
  type: string;
  level: string;
  priceMillimes: number;
  coverImageUrl?: string | null;
  downloadUrl?: string | null;
  previewUrl?: string | null;
};

const LEVEL_LABEL: Record<string, { en: string; fr: string; ar: string }> = {
  beginner: { en: "Beginner", fr: "Débutant", ar: "مبتدئ" },
  intermediate: { en: "Intermediate", fr: "Intermédiaire", ar: "متوسط" },
  advanced: { en: "Advanced", fr: "Avancé", ar: "متقدم" },
};

const TYPE_LABEL: Record<string, { en: string; fr: string; ar: string }> = {
  guide: { en: "Practical guide", fr: "Guide pratique", ar: "دليل عملي" },
  sheet: { en: "Working framework", fr: "Grille de travail", ar: "شبكة عمل" },
  tool: { en: "Toolkit", fr: "Boîte à outils", ar: "حقيبة أدوات" },
  manual: { en: "Professional manual", fr: "Manuel professionnel", ar: "دليل مهني" },
};

function ResourceCover({ src }: { src?: string | null }) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="anei-library-cover" aria-hidden="true">
      <div className="anei-library-cover-fallback"><Icon name="book" size={36} /></div>
      {src && !failed && (
        <Image
          src={src}
          alt=""
          fill
          sizes="(min-width: 48rem) 180px, 152px"
          unoptimized={!src.startsWith("/")}
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}

export function ResourceCatalog({
  locale,
  resources,
  capabilities,
  types,
  filters,
  page,
  totalPages,
  total,
}: {
  locale: Locale;
  resources: CatalogResource[];
  capabilities: Array<{ provider: PaymentProvider; configured: boolean }>;
  types: string[];
  filters: { q?: string; type?: string; price?: string; sort?: string };
  page: number;
  totalPages: number;
  total: number;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const activeFilters = Number(Boolean(filters.type)) + Number(Boolean(filters.price));
  const hasFilters = Boolean(filters.q || activeFilters || (filters.sort && filters.sort !== "relevance"));
  const formId = "anei-library-search-form";
  const resultLabel = ar ? `الموارد (${total})` : en
    ? `${total} resource${total === 1 ? "" : "s"}`
    : `${total} ressource${total === 1 ? "" : "s"}`;

  return (
    <>
      <form id={formId} className="anei-library-search" method="get" role="search" aria-label={ar ? "البحث في المكتبة" : en ? "Search the library" : "Rechercher dans la bibliothèque"}>
        <label className="sr-only" htmlFor="resource-search">
          {ar ? "ابحث في المكتبة" : en ? "Search the library" : "Rechercher une ressource"}
        </label>
        <Icon name="search" size={21} aria-hidden="true" />
        <input
          id="resource-search"
          name="q"
          type="search"
          maxLength={100}
          defaultValue={filters.q}
          autoComplete="off"
          placeholder={ar ? "كلمة مفتاحية أو موضوع" : en ? "Keyword or topic…" : "Mot-clé ou sujet…"}
        />
        <button type="submit" className="anei-library-primary">
          {ar ? "بحث" : en ? "Search" : "Rechercher"}
        </button>
      </form>

      <section aria-labelledby="anei-library-results">
        <div className="anei-library-results-heading">
          <div className="anei-library-results-label">
            <h2 id="anei-library-results">{resultLabel}</h2>
            {filters.q && <p>{ar ? "نتائج البحث عن" : en ? "Results for" : "Résultats pour"} <bdi>«{filters.q}»</bdi></p>}
          </div>
          <div className="anei-library-controls">
            <details className="anei-library-filter-disclosure" onKeyDown={(event) => {
              const details = event.currentTarget;
              if (event.key === "Escape" && details.open) {
                details.open = false;
                details.querySelector("summary")?.focus();
              }
            }}>
              <summary>
                <SlidersHorizontal size={17} aria-hidden="true" />
                {ar ? "تصفية" : en ? "Filters" : "Filtres"}
                {activeFilters > 0 && <span className="anei-library-filter-count">{activeFilters}</span>}
              </summary>
              <div className="anei-library-filter-panel">
                <div>
                  <label htmlFor="resource-filter-type">{ar ? "نوع المورد" : en ? "Resource type" : "Type de ressource"}</label>
                  <select id="resource-filter-type" name="type" form={formId} defaultValue={filters.type ?? ""}>
                    <option value="">{ar ? "كل الموارد" : en ? "All types" : "Tous les types"}</option>
                    {types.map((item) => <option key={item} value={item}>{TYPE_LABEL[item]?.[locale] ?? item}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="resource-filter-price">{ar ? "السعر" : en ? "Price" : "Prix"}</label>
                  <select id="resource-filter-price" name="price" form={formId} defaultValue={filters.price ?? ""}>
                    <option value="">{ar ? "كل الأسعار" : en ? "All prices" : "Tous les prix"}</option>
                    <option value="free">{ar ? "مجاني" : en ? "Free" : "Gratuit"}</option>
                    <option value="paid">{ar ? "مدفوع" : en ? "Paid" : "Payant"}</option>
                  </select>
                </div>
                <button type="submit" className="anei-library-primary" form={formId}>
                  {ar ? "تطبيق الفلاتر" : en ? "Apply filters" : "Appliquer les filtres"}
                </button>
              </div>
            </details>
            <div className="anei-library-sort">
              <label className="sr-only" htmlFor="resource-filter-sort">{ar ? "الترتيب" : en ? "Sort by" : "Trier par"}</label>
              <select
                id="resource-filter-sort"
                name="sort"
                form={formId}
                defaultValue={filters.sort ?? "relevance"}
                onChange={(event) => event.target.form?.requestSubmit()}
              >
                <option value="relevance">{ar ? "الأكثر صلة" : en ? "Most relevant" : "Pertinence"}</option>
                <option value="newest">{ar ? "الأحدث" : en ? "Newest" : "Plus récents"}</option>
                <option value="price-asc">{ar ? "السعر تصاعديًا" : en ? "Price: low to high" : "Prix croissant"}</option>
                <option value="price-desc">{ar ? "السعر تنازليًا" : en ? "Price: high to low" : "Prix décroissant"}</option>
              </select>
              <ChevronDown size={16} aria-hidden="true" />
            </div>
          </div>
          {hasFilters && (
            <Link className="anei-library-reset" href={`/${locale}/bibliotheque`}>
              <Icon name="close" size={16} aria-hidden="true" />
              {ar ? "إعادة ضبط البحث والفلاتر" : en ? "Clear search and filters" : "Réinitialiser la recherche et les filtres"}
            </Link>
          )}
        </div>

        {resources.length ? (
          <div className="anei-library-list">
            {resources.map((resource) => {
              const typeLabel = TYPE_LABEL[resource.type]?.[locale] ?? resource.type;
              const levelLabel = LEVEL_LABEL[resource.level]?.[locale] ?? resource.level;
              const isFree = resource.priceMillimes === 0;
              return (
                <article className="anei-library-item" key={resource.id}>
                  <ResourceCover key={resource.coverImageUrl} src={resource.coverImageUrl} />
                  <div className="anei-library-item-content">
                    <div className="anei-library-item-meta">
                      <span>{typeLabel}</span>
                      {levelLabel && <span>{levelLabel}</span>}
                      <span className="anei-library-price">{formatMillimes(resource.priceMillimes, locale)}</span>
                    </div>
                    <h3>{resource.title}</h3>
                    <p className="anei-library-description">{resource.description}</p>
                    {resource.audience && (
                      <dl className="anei-library-audience">
                        <dt>{ar ? "موجّه إلى" : en ? "Audience" : "Public"}</dt>
                        <dd>{resource.audience}</dd>
                      </dl>
                    )}
                    <div className="anei-library-actions">
                      {isFree ? (
                        <>
                          {resource.downloadUrl ? (
                            <a className="anei-library-primary" href={resource.downloadUrl} download target="_blank" rel="noopener noreferrer">
                              <Icon name="download" size={18} aria-hidden="true" />
                              {resource.previewUrl
                                ? ar ? "تحميل PDF" : en ? "Download PDF" : "Télécharger le PDF"
                                : ar ? "تحميل المورد" : en ? "Download resource" : "Télécharger la ressource"}
                            </a>
                          ) : (
                            <p className="anei-library-description">{ar ? "الملف غير متاح حاليًا." : en ? "File currently unavailable." : "Fichier actuellement indisponible."}</p>
                          )}
                          {resource.previewUrl && (
                            <a className="anei-library-secondary" href={resource.previewUrl} target="_blank" rel="noopener noreferrer">
                              <Icon name="eye" size={18} aria-hidden="true" />
                              {ar ? "اقرأ على الإنترنت" : en ? "Read online" : "Lire en ligne"}
                            </a>
                          )}
                        </>
                      ) : (
                        <CheckoutButton itemType="resource" itemId={resource.id} locale={locale} capabilities={capabilities} label={ar ? "شراء المورد" : en ? "Purchase resource" : "Acheter la ressource"} />
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            locale={locale}
            icon="book"
            title={ar ? "لا توجد موارد مطابقة" : en ? "No matching resources" : "Aucune ressource trouvée"}
            description={ar
              ? "جرّب كلمة أخرى أو أعد ضبط الفلاتر."
              : en
                ? "Try a different search or clear the filters."
                : "Essayez un autre mot-clé ou effacez les filtres."}
            action={hasFilters ? {
              label: ar ? "عرض كل الموارد" : en ? "View all resources" : "Afficher toutes les ressources",
              href: `/${locale}/bibliotheque`,
            } : undefined}
          />
        )}
      </section>
      <Pagination locale={locale} basePath={`/${locale}/bibliotheque`} page={page} totalPages={totalPages} params={filters} />
    </>
  );
}
