"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Award, Clock3, MapPin } from "lucide-react";
import type { Locale } from "@/types";
import { Icon } from "@/components/ui/Icon";
import { Pagination } from "@/components/ui/Pagination";
import { EmptyState } from "@/components/ui/EmptyState";
import { FilterBottomSheet } from "@/components/ui/FilterBottomSheet";

export type AvsDirectoryProfile = {
  id: string;
  name: string;
  slug?: string | null;
  city: string;
  specialty: string;
  availability: string;
  certified: boolean;
  initials: string;
  experienceYears?: number;
  interventionDomains?: string[];
  bio?: string;
  hasBookableSlots?: boolean;
};

export type AvsFilterProps = {
  locale: Locale;
  profiles: AvsDirectoryProfile[];
  governorates: Array<{ fr: string; ar: string }>;
  specialties: Array<{ fr: string; ar: string }>;
  filters: {
    q?: string;
    city?: string;
    governorate?: string;
    specialty?: string;
    availability?: string;
    certified?: string;
  };
  page: number;
  totalPages: number;
  total: number;
};

export function AvsFilter({
  locale,
  profiles,
  governorates,
  filters,
  page,
  totalPages,
  total,
}: AvsFilterProps) {
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";
  const basePath = `/${locale}/avs`;

  const extraFilterCount =
    Number(Boolean(filters.governorate)) + Number(filters.certified === "true");
  const hasAnyFilter = Boolean(
    filters.q || filters.city || filters.specialty || filters.availability || extraFilterCount,
  );

  const popularSpecialties = [
    { key: "TSA", label: ar ? "طيف التوحد (TSA)" : en ? "Autism (TSA)" : "Autisme (TSA)" },
    { key: "DYS", label: ar ? "اضطرابات التعلم (DYS)" : en ? "Learning differences (DYS)" : "Troubles DYS" },
    { key: "TDAH", label: ar ? "تشتت الانتباه (TDAH)" : "TDAH" },
    { key: "Trisomie", label: ar ? "متلازمة داون" : en ? "Down syndrome" : "Trisomie 21" },
    { key: "Moteur", label: ar ? "إعاقة حركية" : en ? "Motor needs" : "Handicap moteur" },
    { key: "Sensoriel", label: ar ? "اضطرابات حسية" : en ? "Sensory needs" : "Besoins sensoriels" },
  ];

  function buildUrl(patch: Record<string, string | undefined>) {
    const merged: Record<string, string | undefined> = { ...filters, ...patch };
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(merged)) {
      if (value) query.set(key, value);
    }
    return query.size ? `${basePath}?${query}` : basePath;
  }

  function applyFilter(patch: Record<string, string | undefined>) {
    router.push(buildUrl(patch), { scroll: false });
  }

  const extraFilterFields = (idPrefix: string) => (
    <>
      <div className="flex flex-col gap-1.5 min-w-0">
        <label htmlFor={`${idPrefix}-gov`} className="text-xs font-bold text-[var(--brand-navy)] md:sr-only">
          {ar ? "الولاية" : en ? "Governorate" : "Gouvernorat"}
        </label>
        <select
          id={`${idPrefix}-gov`}
          value={filters.governorate ?? ""}
          onChange={(e) => applyFilter({ governorate: e.target.value || undefined })}
          aria-label={ar ? "الولاية" : en ? "Governorate" : "Gouvernorat"}
          className="min-h-[44px] px-3 rounded-[12px] border border-[var(--border-control)] bg-white text-sm font-medium text-[var(--brand-navy)]"
        >
          <option value="">{ar ? "كل الولايات" : en ? "All Tunisia" : "Tous les gouvernorats"}</option>
          {governorates.map((item) => {
            const val = ar ? item.ar : item.fr;
            return (
              <option value={val} key={item.fr}>
                {val}
              </option>
            );
          })}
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
        <span>{ar ? "المعتمدون من ANEI فقط" : en ? "ANEI certified only" : "Certifiés ANEI uniquement"}</span>
      </label>
    </>
  );

  return (
    <div className="anei-avs-directory space-y-6">
      {/* Instant Specialty Filter Chips */}
      <nav
        className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none"
        aria-label={ar ? "اختصاصات شائعة" : en ? "Popular specialties" : "Besoins fréquents"}
      >
        <Link
          href={buildUrl({ specialty: undefined })}
          scroll={false}
          aria-current={!filters.specialty ? "true" : undefined}
          className={`anei-chip inline-flex items-center justify-center min-h-[44px] px-4 rounded-full text-sm font-semibold whitespace-nowrap border transition-colors ${
            !filters.specialty
              ? "bg-[var(--brand-navy)] border-[var(--brand-navy)] text-white"
              : "bg-white border-[var(--border-warm)] text-[var(--brand-navy)] hover:border-[var(--brand-navy)]"
          }`}
        >
          {ar ? "الكل" : en ? "All" : "Tous"}
        </Link>
        {popularSpecialties.map(({ key, label }) => {
          const isCurrent = filters.specialty === key;
          return (
            <Link
              key={key}
              href={buildUrl({ specialty: isCurrent ? undefined : key })}
              scroll={false}
              aria-current={isCurrent ? "true" : undefined}
              className={`anei-chip inline-flex items-center justify-center min-h-[44px] px-4 rounded-full text-sm font-semibold whitespace-nowrap border transition-colors ${
                isCurrent
                  ? "bg-[var(--brand-navy)] border-[var(--brand-navy)] text-white"
                  : "bg-white border-[var(--border-warm)] text-[var(--brand-navy)] hover:border-[var(--brand-navy)]"
              }`}
            >
              {label}
            </Link>
          );
        })}
      </nav>

      {/* Results Header + Extra Filters (inline on laptop / bottom sheet on phone) */}
      <section aria-labelledby="anei-avs-results" className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-warm)]">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="anei-avs-results" role="status" className="text-base sm:text-lg font-bold text-[var(--brand-navy)] m-0">
              {ar
                ? `ملفات المرافقين المدرسيين (${total})`
                : en
                  ? `${total} AVS profile${total === 1 ? "" : "s"}`
                  : `${total} profil${total === 1 ? "" : "s"} d’accompagnants (AVS)`}
            </h2>
            {filters.q ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white border border-[var(--border-warm)] px-3 py-1 text-xs font-semibold text-[var(--brand-navy)]">
                <bdi>« {filters.q} »</bdi>
              </span>
            ) : null}
            {hasAnyFilter ? (
              <Link
                href={basePath}
                className="anei-text-link text-sm font-semibold text-[var(--brand-navy)] underline underline-offset-4 min-h-[44px] inline-flex items-center"
              >
                {ar ? "إعادة الضبط" : en ? "Reset" : "Réinitialiser"}
              </Link>
            ) : null}
          </div>

          <div className="hidden md:flex items-center gap-2.5 flex-wrap">
            {extraFilterFields("avs-desktop")}
          </div>

          <div className="md:hidden">
            <FilterBottomSheet
              locale={locale}
              activeCount={extraFilterCount}
              resetHref={basePath}
              title={ar ? "تصفية المرافقين" : en ? "Filter AVS profiles" : "Filtrer les accompagnants"}
            >
              {extraFilterFields("avs-mobile")}
            </FilterBottomSheet>
          </div>
        </div>

        {profiles.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {profiles.map((profile) => {
              const href = `${basePath}/${profile.slug || profile.id}`;
              const domains = [...new Set(profile.interventionDomains ?? [])].slice(0, 3);
              return (
                <article
                  className="avs-card anei-avs-card flex flex-col items-start gap-3.5 p-6 bg-white border border-[var(--border-warm)] rounded-[20px]"
                  key={profile.id}
                >
                  <div className="flex items-start gap-3.5 min-w-0 w-full">
                    <span
                      className="grid place-items-center w-12 h-12 rounded-[14px] bg-[var(--brand-navy)] text-white font-bold text-sm shrink-0"
                      aria-hidden="true"
                    >
                      {profile.initials}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-lg font-bold text-[var(--brand-navy)] m-0 leading-snug">
                        <Link className="avs-card-name inline-flex min-h-[44px] items-center hover:underline underline-offset-4" href={href}>
                          <bdi>{profile.name}</bdi>
                        </Link>
                      </h3>
                      <p className="text-sm text-[var(--text-secondary-warm)] m-0 mt-0.5 line-clamp-2">
                        {profile.specialty}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-[var(--text-muted-warm)]">
                    {profile.city && (
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin size={15} aria-hidden="true" />
                        {profile.city}
                      </span>
                    )}
                    {profile.availability && profile.hasBookableSlots !== false && (
                      <span className="inline-flex items-center gap-1.5">
                        <Clock3 size={15} aria-hidden="true" />
                        {profile.availability}
                      </span>
                    )}
                    {(profile.experienceYears ?? 0) > 0 && (
                      <span>
                        {profile.experienceYears}{" "}
                        {ar ? "سنوات خبرة" : en ? "years of experience" : "ans d’expérience"}
                      </span>
                    )}
                    {profile.certified && (
                      <span className="inline-flex items-center gap-1 text-[#14634a] font-semibold">
                        <Award size={15} aria-hidden="true" />
                        {ar ? "معتمد ANEI" : en ? "ANEI certified" : "Certifié ANEI"}
                      </span>
                    )}
                  </div>

                  {domains.length > 0 && (
                    <ul className="flex flex-wrap gap-1.5 p-0 m-0 list-none">
                      {domains.map((domain) => (
                        <li
                          key={domain}
                          className="px-2.5 py-1 rounded-full bg-[var(--surface-page-warm)] border border-[var(--border-warm)] text-xs font-medium text-[var(--text-secondary-warm)]"
                        >
                          {domain}
                        </li>
                      ))}
                    </ul>
                  )}

                  {profile.bio && (
                    <p className="text-sm text-[var(--text-secondary-warm)] m-0 line-clamp-3 leading-relaxed">
                      {profile.bio}
                    </p>
                  )}

                  {profile.hasBookableSlots === false && (
                    <p data-testid="card-no-slots" className="text-xs font-medium text-[var(--text-muted-warm)] m-0">
                      {ar ? "لا توجد مواعيد متاحة" : en ? "No slots available" : "Pas de créneau disponible"}
                    </p>
                  )}

                  <Link
                    href={href}
                    className="anei-avs-card-link btn btn-secondary mt-auto w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[44px]"
                  >
                    <span>
                      {profile.hasBookableSlots === false
                        ? ar
                          ? "عرض الملف"
                          : en
                            ? "View profile"
                            : "Consulter le profil"
                        : ar
                          ? "عرض الملف وحجز موعد"
                          : en
                            ? "View profile and book"
                            : "Consulter le profil & réserver"}
                    </span>
                    <Icon name="arrow" directional size={16} />
                  </Link>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            locale={locale}
            icon="search"
            title={ar ? "لا توجد ملفات مطابقة" : en ? "No matching profiles" : "Aucun accompagnant ne correspond à ces critères"}
            description={
              ar
                ? "جرّب كلمة أخرى أو وسّع نطاق البحث."
                : en
                  ? "Try another keyword or broaden your search."
                  : "Essayez un autre filtre ou réinitialisez votre sélection."
            }
            action={
              hasAnyFilter
                ? {
                    href: basePath,
                    label: ar ? "عرض كل المرافقين" : en ? "View all AVS profiles" : "Voir tous les accompagnants",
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
