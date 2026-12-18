"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Locale } from "@/types";
import type { PaymentProvider } from "@/server/payments/types";
import { formatMillimes } from "@/lib/i18n";
import { Icon } from "@/components/ui/Icon";
import { CheckoutButton } from "@/components/commerce/CheckoutButton";
import { Pagination } from "@/components/ui/Pagination";
import { EmptyState } from "@/components/ui/EmptyState";
import { FilterBottomSheet } from "@/components/ui/FilterBottomSheet";
import { ResourceTypeCover } from "@/components/resources/ResourceTypeCover";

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

function ResourceCover({
  src,
  type,
  typeLabel,
}: {
  src?: string | null;
  type: string;
  typeLabel: string;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="anei-library-cover" aria-hidden="true">
      <div className="anei-library-cover-fallback">
        <ResourceTypeCover type={type} label={typeLabel} variant="cover" />
      </div>
      {src && !failed && (
        <Image
          src={src}
          alt=""
          fill
          sizes="(min-width: 48rem) 160px, 140px"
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
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";
  const basePath = `/${locale}/bibliotheque`;
  const activeExtraCount = Number(Boolean(filters.price));
  const hasFilters = Boolean(
    filters.q || filters.type || filters.price || (filters.sort && filters.sort !== "relevance"),
  );
  const resultLabel = ar
    ? `الموارد (${total})`
    : en
      ? `${total} resource${total === 1 ? "" : "s"}`
      : `${total} ressource${total === 1 ? "" : "s"}`;

  function buildUrl(patch: Partial<typeof filters>) {
    const merged = { ...filters, ...patch };
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(merged)) {
      if (value) params.set(key, value);
    }
    const qs = params.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  }

  function applyFilter(patch: Partial<typeof filters>) {
    router.push(buildUrl(patch), { scroll: false });
  }

  const priceField = (idPrefix: string) => (
    <div className="flex flex-col gap-1.5 min-w-0">
      <label htmlFor={`${idPrefix}-price`} className="text-xs font-bold text-[var(--brand-navy)] md:sr-only">
        {ar ? "السعر" : en ? "Price" : "Tarif"}
      </label>
      <select
        id={`${idPrefix}-price`}
        value={filters.price ?? ""}
        onChange={(e) => applyFilter({ price: e.target.value || undefined })}
        aria-label={ar ? "السعر" : en ? "Price" : "Tarif"}
        className="min-h-[44px] px-3 rounded-[12px] border border-[var(--border-control)] bg-white text-sm font-medium text-[var(--brand-navy)]"
      >
        <option value="">{ar ? "كل الأسعار" : en ? "All prices" : "Tous les tarifs"}</option>
        <option value="free">{ar ? "مجاني" : en ? "Free" : "Gratuit"}</option>
        <option value="paid">{ar ? "مدفوع" : en ? "Paid" : "Payant"}</option>
      </select>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Instant Resource Type Filter Chips */}
      <nav
        className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none"
        aria-label={ar ? "أنواع الموارد" : en ? "Resource types" : "Types de ressources"}
      >
        <Link
          href={buildUrl({ type: undefined })}
          scroll={false}
          aria-current={!filters.type ? "true" : undefined}
          className={`anei-chip inline-flex items-center justify-center min-h-[44px] px-4 rounded-full text-sm font-semibold whitespace-nowrap border transition-colors ${
            !filters.type
              ? "bg-[var(--brand-navy)] border-[var(--brand-navy)] text-white"
              : "bg-white border-[var(--border-warm)] text-[var(--brand-navy)] hover:border-[var(--brand-navy)]"
          }`}
        >
          {ar ? "الكل" : en ? "All" : "Toutes"}
        </Link>
        {types.map((item) => {
          const isCurrent = filters.type === item;
          return (
            <Link
              key={item}
              href={buildUrl({ type: isCurrent ? undefined : item })}
              scroll={false}
              aria-current={isCurrent ? "true" : undefined}
              className={`anei-chip inline-flex items-center justify-center min-h-[44px] px-4 rounded-full text-sm font-semibold whitespace-nowrap border transition-colors ${
                isCurrent
                  ? "bg-[var(--brand-navy)] border-[var(--brand-navy)] text-white"
                  : "bg-white border-[var(--border-warm)] text-[var(--brand-navy)] hover:border-[var(--brand-navy)]"
              }`}
            >
              {TYPE_LABEL[item]?.[locale] ?? item}
            </Link>
          );
        })}
      </nav>

      {/* Results Header + Instant Price Filter & Sort */}
      <section aria-labelledby="anei-library-results" className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-warm)]">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="anei-library-results" role="status" className="text-base sm:text-lg font-bold text-[var(--brand-navy)] m-0">
              {resultLabel}
            </h2>
            {filters.q ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white border border-[var(--border-warm)] px-3 py-1 text-xs font-semibold text-[var(--brand-navy)]">
                <bdi>« {filters.q} »</bdi>
              </span>
            ) : null}
            {hasFilters ? (
              <Link
                href={basePath}
                className="anei-text-link text-sm font-semibold text-[var(--brand-navy)] underline underline-offset-4 min-h-[44px] inline-flex items-center"
              >
                {ar ? "إعادة الضبط" : en ? "Reset" : "Réinitialiser"}
              </Link>
            ) : null}
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="hidden md:flex items-center gap-2.5">
              {priceField("resource-desktop")}
            </div>

            <div className="md:hidden">
              <FilterBottomSheet
                locale={locale}
                activeCount={activeExtraCount}
                resetHref={basePath}
                title={ar ? "تصفية الموارد" : en ? "Filter resources" : "Filtrer les ressources"}
              >
                {priceField("resource-mobile")}
              </FilterBottomSheet>
            </div>

            <label className="sr-only" htmlFor="resource-filter-sort">
              {ar ? "الترتيب" : en ? "Sort by" : "Trier par"}
            </label>
            <select
              id="resource-filter-sort"
              value={filters.sort ?? "relevance"}
              onChange={(e) => applyFilter({ sort: e.target.value === "relevance" ? undefined : e.target.value })}
              aria-label={ar ? "الترتيب" : en ? "Sort by" : "Trier par"}
              className="min-h-[44px] px-3 rounded-[12px] border border-[var(--border-control)] bg-white text-sm font-semibold text-[var(--brand-navy)]"
            >
              <option value="relevance">{ar ? "الأكثر صلة" : en ? "Most relevant" : "Pertinence"}</option>
              <option value="newest">{ar ? "الأحدث" : en ? "Newest" : "Plus récents"}</option>
              <option value="price-asc">{ar ? "السعر تصاعديًا" : en ? "Price: low to high" : "Prix croissant"}</option>
              <option value="price-desc">{ar ? "السعر تنازليًا" : en ? "Price: high to low" : "Prix décroissant"}</option>
            </select>
          </div>
        </div>

        {resources.length ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {resources.map((resource) => {
              const typeLabel = TYPE_LABEL[resource.type]?.[locale] ?? resource.type;
              const levelLabel = LEVEL_LABEL[resource.level]?.[locale] ?? resource.level;
              const isFree = resource.priceMillimes === 0;
              return (
                <article
                  className="anei-library-item flex flex-col sm:flex-row gap-5 p-6 bg-white border border-[var(--border-warm)] rounded-[20px]"
                  key={resource.id}
                >
                  <ResourceCover
                    key={resource.coverImageUrl}
                    src={resource.coverImageUrl}
                    type={resource.type}
                    typeLabel={typeLabel}
                  />
                  <div className="anei-library-item-content flex-1 flex flex-col min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                      <span className="uppercase tracking-[0.08em] rtl:tracking-normal text-[var(--brand-gold-accent)]">
                        {typeLabel}
                      </span>
                      {levelLabel && (
                        <span className="px-2.5 py-0.5 rounded-full bg-[var(--surface-page-warm)] border border-[var(--border-warm)] text-[var(--text-secondary-warm)]">
                          {levelLabel}
                        </span>
                      )}
                      <span className="ms-auto text-sm font-bold text-[var(--brand-navy)]">
                        {formatMillimes(resource.priceMillimes, locale)}
                      </span>
                    </div>

                    <h3 className="text-xl font-bold text-[var(--brand-navy)] mt-2.5 mb-2 leading-snug">
                      {resource.title}
                    </h3>
                    <p className="text-sm text-[var(--text-secondary-warm)] m-0 leading-relaxed">
                      {resource.description}
                    </p>

                    {resource.audience && (
                      <dl className="flex flex-wrap gap-x-2 gap-y-0.5 mt-3 text-xs text-[var(--text-muted-warm)]">
                        <dt className="font-bold text-[var(--brand-navy)]">
                          {ar ? "موجّه إلى:" : en ? "Audience:" : "Public :"}
                        </dt>
                        <dd className="m-0">{resource.audience}</dd>
                      </dl>
                    )}

                    <div className="anei-library-actions mt-auto pt-4 flex flex-wrap items-center gap-2.5">
                      {isFree ? (
                        <>
                          {resource.downloadUrl ? (
                            <a
                              className="anei-library-primary btn btn-primary inline-flex items-center justify-center gap-2 min-h-[44px]"
                              href={resource.downloadUrl}
                              download
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <Icon name="download" size={17} aria-hidden="true" />
                              <span>
                                {resource.previewUrl
                                  ? ar
                                    ? "تحميل PDF"
                                    : en
                                      ? "Download PDF"
                                      : "Télécharger le PDF"
                                  : ar
                                    ? "تحميل المورد"
                                    : en
                                      ? "Download resource"
                                      : "Télécharger"}
                              </span>
                            </a>
                          ) : (
                            <p className="text-sm text-[var(--text-muted-warm)] m-0">
                              {ar ? "الملف غير متاح حاليًا." : en ? "File currently unavailable." : "Fichier actuellement indisponible."}
                            </p>
                          )}
                          {resource.previewUrl && (
                            <a
                              className="anei-library-secondary btn btn-secondary inline-flex items-center justify-center gap-2 min-h-[44px]"
                              href={resource.previewUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <Icon name="eye" size={17} aria-hidden="true" />
                              <span>{ar ? "اقرأ على الإنترنت" : en ? "Read online" : "Lire en ligne"}</span>
                            </a>
                          )}
                        </>
                      ) : (
                        <CheckoutButton
                          itemType="resource"
                          itemId={resource.id}
                          locale={locale}
                          capabilities={capabilities}
                          label={ar ? "شراء المورد" : en ? "Purchase resource" : "Acheter la ressource"}
                        />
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
            description={
              ar
                ? "جرّب كلمة أخرى أو أعد ضبط الفلاتر."
                : en
                  ? "Try a different search or clear the filters."
                  : "Essayez un autre filtre ou réinitialisez votre sélection."
            }
            action={
              hasFilters
                ? {
                    label: ar ? "عرض كل الموارد" : en ? "View all resources" : "Afficher toutes les ressources",
                    href: basePath,
                  }
                : undefined
            }
          />
        )}
      </section>

      <Pagination locale={locale} basePath={basePath} page={page} totalPages={totalPages} params={filters} />
    </div>
  );
}
