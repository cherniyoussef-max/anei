"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Award, MapPin } from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";
import type { Locale } from "@/types";
import { Pagination } from "@/components/ui/Pagination";
import { EmptyState } from "@/components/ui/EmptyState";
import { FilterBottomSheet } from "@/components/ui/FilterBottomSheet";
import { SPECIALIST_CATEGORY_LIST, getSpecialistCategoryMeta } from "@/lib/specialist-categories";

export type SpecialistProfileItem = {
  id: string;
  displayName: string;
  slug: string | null;
  category: string | null;
  cityFr: string;
  cityAr: string;
  specialtyFr: string;
  specialtyAr: string;
  certified: boolean;
  hasBookableSlots?: boolean;
};

export function SpecialistFilter({
  locale,
  profiles,
  governorates,
  filters,
  page,
  total,
  totalPages,
}: {
  locale: Locale;
  profiles: SpecialistProfileItem[];
  governorates: Array<{ fr: string; ar: string }>;
  filters: Record<string, string | undefined>;
  page: number;
  total: number;
  totalPages: number;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";
  const path = `/${locale}/specialistes`;

  const extraFilterCount =
    Number(Boolean(filters.governorate)) +
    Number(Boolean(filters.mode)) +
    Number(filters.certified === "true");
  const active = Boolean(filters.q || filters.category || filters.city || extraFilterCount);

  function buildUrl(patch: Record<string, string | undefined>) {
    const merged: Record<string, string | undefined> = { ...filters, ...patch };
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(merged)) {
      if (value) query.set(key, value);
    }
    return query.size ? `${path}?${query}` : path;
  }

  function applyFilter(patch: Record<string, string | undefined>) {
    router.push(buildUrl(patch), { scroll: false });
  }

  const extraFilterFields = (idPrefix: string) => (
    <>
      <div className="flex flex-col gap-1.5 min-w-0">
        <label htmlFor={`${idPrefix}-region`} className="text-xs font-bold text-[var(--brand-navy)] md:sr-only">
          {ar ? "الولاية" : en ? "Governorate" : "Gouvernorat"}
        </label>
        <select
          id={`${idPrefix}-region`}
          value={filters.governorate ?? ""}
          onChange={(e) => applyFilter({ governorate: e.target.value || undefined })}
          aria-label={ar ? "الولاية" : en ? "Governorate" : "Gouvernorat"}
          className="min-h-[44px] px-3 rounded-[12px] border border-[var(--border-control)] bg-white text-sm font-medium text-[var(--brand-navy)]"
        >
          <option value="">{ar ? "كل الولايات" : en ? "All governorates" : "Tous les gouvernorats"}</option>
          {governorates.map((region) => (
            <option key={region.fr} value={region.fr}>
              {ar ? region.ar : region.fr}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-1.5 min-w-0">
        <label htmlFor={`${idPrefix}-mode`} className="text-xs font-bold text-[var(--brand-navy)] md:sr-only">
          {ar ? "صيغة اللقاء" : en ? "Appointment format" : "Format du rendez-vous"}
        </label>
        <select
          id={`${idPrefix}-mode`}
          value={filters.mode ?? ""}
          onChange={(e) => applyFilter({ mode: e.target.value || undefined })}
          aria-label={ar ? "صيغة اللقاء" : en ? "Appointment format" : "Format du rendez-vous"}
          className="min-h-[44px] px-3 rounded-[12px] border border-[var(--border-control)] bg-white text-sm font-medium text-[var(--brand-navy)]"
        >
          <option value="">{ar ? "كل الصيغ" : en ? "All formats" : "Tous les formats"}</option>
          <option value="IN_PERSON">{ar ? "في العيادة" : en ? "In person" : "En cabinet"}</option>
          <option value="ONLINE_VISIO">{ar ? "عن بعد" : en ? "Online" : "En ligne"}</option>
        </select>
      </div>

      <label className="inline-flex items-center gap-2 min-h-[44px] px-3.5 rounded-[12px] border border-[var(--border-control)] bg-white text-sm font-medium text-[var(--brand-navy)] cursor-pointer select-none">
        <input
          key={`${idPrefix}-cert-${filters.certified ?? "all"}`}
          type="checkbox"
          defaultChecked={filters.certified === "true"}
          onChange={(e) => applyFilter({ certified: e.target.checked ? "true" : undefined })}
          className="h-4 w-4 accent-[var(--brand-navy)]"
        />
        <span>{ar ? "المعتمدون فقط" : en ? "Certified only" : "Certifiés uniquement"}</span>
      </label>
    </>
  );

  return (
    <div className="space-y-6">
      {/* Single Discipline Filter: Instant Chips */}
      <nav
        className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none"
        aria-label={ar ? "التخصصات" : en ? "Disciplines" : "Disciplines"}
      >
        <Link
          href={buildUrl({ category: undefined })}
          scroll={false}
          aria-current={!filters.category ? "true" : undefined}
          className={`anei-chip inline-flex items-center justify-center min-h-[44px] px-4 rounded-full text-sm font-semibold whitespace-nowrap border transition-colors ${
            !filters.category
              ? "bg-[var(--brand-navy)] border-[var(--brand-navy)] text-white"
              : "bg-white border-[var(--border-warm)] text-[var(--brand-navy)] hover:border-[var(--brand-navy)]"
          }`}
        >
          {ar ? "الكل" : en ? "All" : "Toutes"}
        </Link>
        {SPECIALIST_CATEGORY_LIST.map((category) => {
          const isCurrent = filters.category === category.key;
          return (
            <Link
              key={category.key}
              href={buildUrl({ category: isCurrent ? undefined : category.key })}
              scroll={false}
              aria-current={isCurrent ? "true" : undefined}
              className={`anei-chip inline-flex items-center justify-center min-h-[44px] px-4 rounded-full text-sm font-semibold whitespace-nowrap border transition-colors ${
                isCurrent
                  ? "bg-[var(--brand-navy)] border-[var(--brand-navy)] text-white"
                  : "bg-white border-[var(--border-warm)] text-[var(--brand-navy)] hover:border-[var(--brand-navy)]"
              }`}
            >
              {ar ? category.badgeAr : category.badgeFr}
            </Link>
          );
        })}
      </nav>

      {/* Results Header + Governorate & Format (inline on laptop / bottom sheet on phone) */}
      <section aria-labelledby="specialist-results-title" className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-warm)]">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="specialist-results-title" role="status" className="text-base sm:text-lg font-bold text-[var(--brand-navy)] m-0">
              {ar
                ? `الأخصائيون المنشورون (${total})`
                : en
                  ? `Published specialists (${total})`
                  : `Spécialistes publiés (${total})`}
            </h2>
            {filters.q ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white border border-[var(--border-warm)] px-3 py-1 text-xs font-semibold text-[var(--brand-navy)]">
                <bdi>« {filters.q} »</bdi>
              </span>
            ) : null}
            {active ? (
              <Link
                href={path}
                className="anei-text-link text-sm font-semibold text-[var(--brand-navy)] underline underline-offset-4 min-h-[44px] inline-flex items-center"
              >
                {ar ? "إعادة الضبط" : en ? "Reset" : "Réinitialiser"}
              </Link>
            ) : null}
          </div>

          <div className="hidden md:flex items-center gap-2.5 flex-wrap">
            {extraFilterFields("specialist-desktop")}
          </div>

          <div className="md:hidden">
            <FilterBottomSheet
              locale={locale}
              activeCount={extraFilterCount}
              resetHref={path}
              title={ar ? "تصفية الأخصائيين" : en ? "Filter specialists" : "Filtrer les spécialistes"}
            >
              {extraFilterFields("specialist-mobile")}
            </FilterBottomSheet>
          </div>
        </div>

        {profiles.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {profiles.map((profile) => {
              const category = getSpecialistCategoryMeta(profile.category);
              const href = `${path}/${profile.slug || profile.id}`;
              return (
                <article
                  className="avs-card anei-avs-card flex flex-col items-start gap-3 p-6 bg-white border border-[var(--border-warm)] rounded-[20px]"
                  key={profile.id}
                >
                  <span className="text-[11px] font-bold uppercase tracking-[0.1em] rtl:tracking-normal text-[var(--brand-gold-accent)]">
                    {ar ? category.badgeAr : category.badgeFr}
                  </span>
                  <h3 className="text-xl font-bold text-[var(--brand-navy)] m-0 leading-snug">
                    <Link href={href} className="inline-flex min-h-[44px] items-center hover:underline underline-offset-4">
                      <bdi>{profile.displayName}</bdi>
                    </Link>
                  </h3>
                  <p className="text-sm text-[var(--text-secondary-warm)] m-0 leading-relaxed">
                    {ar ? profile.specialtyAr : profile.specialtyFr}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 text-sm text-[var(--text-muted-warm)] pt-1">
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin size={15} aria-hidden="true" />
                      {ar ? profile.cityAr : profile.cityFr}
                    </span>
                    {profile.certified ? (
                      <span className="inline-flex items-center gap-1 text-[#14634a] font-semibold">
                        <Award size={15} aria-hidden="true" />
                        {ar ? "معتمد ANEI" : "Certifié ANEI"}
                      </span>
                    ) : null}
                  </div>
                  {profile.hasBookableSlots === false && (
                    <p data-testid="card-no-slots" className="text-xs font-medium text-[var(--text-muted-warm)] m-0">
                      {ar ? "لا توجد مواعيد متاحة" : en ? "No slots available" : "Pas de créneau disponible"}
                    </p>
                  )}
                  <Link
                    className="anei-avs-card-link btn btn-secondary mt-auto w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[44px]"
                    href={href}
                  >
                    <span>{ar ? "عرض الملف" : en ? "View profile" : "Consulter le profil"}</span>
                    <DirectionalIcon icon={ArrowRight} size={16} />
                  </Link>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            locale={locale}
            icon="search"
            title={ar ? "لا توجد ملفات مطابقة" : en ? "No matching profiles" : "Aucun profil publié"}
            description={
              active
                ? ar
                  ? "لا توجد ملفات منشورة تطابق معايير البحث الحالية."
                  : en
                    ? "No published profiles match these filters."
                    : "Aucun profil publié ne correspond à ces critères."
                : ar
                  ? "لا توجد ملفات منشورة حاليًا."
                  : en
                    ? "There are no published profiles yet."
                    : "Aucun profil n’est publié pour le moment."
            }
            action={
              active
                ? {
                    label: ar ? "عرض كل الأخصائيين" : en ? "View all specialists" : "Voir tous les spécialistes",
                    href: path,
                  }
                : undefined
            }
          />
        )}
        <Pagination locale={locale} basePath={path} page={page} totalPages={totalPages} params={filters} />
      </section>
    </div>
  );
}
