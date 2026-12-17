"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Locale } from "@/types";
import { formatDate, formatMillimes } from "@/lib/i18n";
import { getCourseVisual } from "@/lib/visuals";
import { Icon } from "@/components/ui/Icon";
import { Pagination } from "@/components/ui/Pagination";
import { EmptyState } from "@/components/ui/EmptyState";
import { FilterBottomSheet } from "@/components/ui/FilterBottomSheet";
import {
  localizeCourseCategory,
  localizeCourseLevel,
  localizeCourseMode,
  localizeTrainerName,
  localizeTrainerInitials,
} from "@/lib/arabic-locale";

export type CatalogCourse = {
  id: string;
  slug: string;
  category: string;
  title: string;
  summary: string;
  trainerName: string;
  durationMinutes: number;
  priceMillimes: number;
  mode: string;
  level: string;
  startAt: string | null;
  featured: boolean;
  enrollment?: { progressPercent: number; completed: boolean } | null;
};

export function CourseFilter({
  locale,
  courses,
  categories,
  filters,
  page,
  totalPages,
  total,
}: {
  locale: Locale;
  courses: CatalogCourse[];
  categories: string[];
  filters: { q?: string; category?: string; level?: string; mode?: string; price?: string; sort?: string };
  page: number;
  totalPages: number;
  total: number;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";
  const basePath = `/${locale}/formations`;

  const activeExtraCount =
    Number(Boolean(filters.level)) + Number(Boolean(filters.mode)) + Number(Boolean(filters.price));
  const hasAnyFilter = Boolean(
    filters.q || filters.category || activeExtraCount || (filters.sort && filters.sort !== "relevance"),
  );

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

  const levelOptions = [
    { value: "beginner", label: localizeCourseLevel("beginner", locale) },
    { value: "intermediate", label: localizeCourseLevel("intermediate", locale) },
    { value: "advanced", label: localizeCourseLevel("advanced", locale) },
  ];

  const modeOptions = [
    { value: "online", label: localizeCourseMode("online", locale) },
    { value: "hybrid", label: localizeCourseMode("hybrid", locale) },
    { value: "onsite", label: localizeCourseMode("onsite", locale) },
  ];

  const priceOptions = [
    { value: "free", label: ar ? "مجاني" : en ? "Free" : "Gratuit" },
    { value: "paid", label: ar ? "مدفوع" : en ? "Paid" : "Payant" },
  ];

  const sortOptions = [
    ["relevance", ar ? "الأكثر صلة" : en ? "Most relevant" : "Les plus pertinentes"],
    ["featured", ar ? "موصى به" : en ? "Recommended" : "Recommandées"],
    ["newest", ar ? "الأحدث" : en ? "Newest" : "Les plus récentes"],
    ["price-asc", ar ? "السعر تصاعديًا" : en ? "Price: low to high" : "Prix croissant"],
    ["price-desc", ar ? "السعر تنازليًا" : en ? "Price: high to low" : "Prix décroissant"],
  ] as const;

  const extraFilterFields = (idPrefix: string) => (
    <>
      <div className="flex flex-col gap-1.5 min-w-0">
        <label htmlFor={`${idPrefix}-level`} className="text-xs font-bold text-[var(--brand-navy)] md:sr-only">
          {ar ? "المستوى" : en ? "Level" : "Niveau"}
        </label>
        <select
          id={`${idPrefix}-level`}
          value={filters.level ?? ""}
          onChange={(e) => applyFilter({ level: e.target.value || undefined })}
          aria-label={ar ? "المستوى" : en ? "Level" : "Niveau"}
          className="min-h-[44px] px-3 rounded-[12px] border border-[var(--border-control)] bg-white text-sm font-medium text-[var(--brand-navy)]"
        >
          <option value="">{ar ? "كل المستويات" : en ? "All levels" : "Tous les niveaux"}</option>
          {levelOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-1.5 min-w-0">
        <label htmlFor={`${idPrefix}-mode`} className="text-xs font-bold text-[var(--brand-navy)] md:sr-only">
          {ar ? "الصيغة" : en ? "Format" : "Format"}
        </label>
        <select
          id={`${idPrefix}-mode`}
          value={filters.mode ?? ""}
          onChange={(e) => applyFilter({ mode: e.target.value || undefined })}
          aria-label={ar ? "الصيغة" : en ? "Format" : "Format"}
          className="min-h-[44px] px-3 rounded-[12px] border border-[var(--border-control)] bg-white text-sm font-medium text-[var(--brand-navy)]"
        >
          <option value="">{ar ? "كل الصيغ" : en ? "All formats" : "Tous les formats"}</option>
          {modeOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-1.5 min-w-0">
        <label htmlFor={`${idPrefix}-price`} className="text-xs font-bold text-[var(--brand-navy)] md:sr-only">
          {ar ? "السعر" : en ? "Price" : "Prix"}
        </label>
        <select
          id={`${idPrefix}-price`}
          value={filters.price ?? ""}
          onChange={(e) => applyFilter({ price: e.target.value || undefined })}
          aria-label={ar ? "السعر" : en ? "Price" : "Prix"}
          className="min-h-[44px] px-3 rounded-[12px] border border-[var(--border-control)] bg-white text-sm font-medium text-[var(--brand-navy)]"
        >
          <option value="">{ar ? "كل الأسعار" : en ? "All prices" : "Tous les tarifs"}</option>
          {priceOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </div>
    </>
  );

  return (
    <div className="course-catalog-premium space-y-6">
      {/* Instant Category Filter Chips */}
      <nav
        className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none"
        aria-label={ar ? "مجالات التكوين" : en ? "Course topics" : "Thèmes de formation"}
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
        {categories.map((cat) => {
          const active = filters.category === cat;
          return (
            <Link
              key={cat}
              href={buildUrl({ category: active ? undefined : cat })}
              scroll={false}
              aria-current={active ? "true" : undefined}
              className={`anei-chip inline-flex items-center justify-center min-h-[44px] px-4 rounded-full text-sm font-semibold whitespace-nowrap border transition-colors ${
                active
                  ? "bg-[var(--brand-navy)] border-[var(--brand-navy)] text-white"
                  : "bg-white border-[var(--border-warm)] text-[var(--brand-navy)] hover:border-[var(--brand-navy)]"
              }`}
            >
              {localizeCourseCategory(cat, locale)}
            </Link>
          );
        })}
      </nav>

      {/* Results summary + Instant filters & Sort (desktop inline / mobile bottom sheet) */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-warm)]">
        <div className="flex flex-wrap items-center gap-3">
          <h2 role="status" className="text-base sm:text-lg font-bold text-[var(--brand-navy)] m-0">
            {ar
              ? `${total} دورة`
              : en
                ? `${total} course${total === 1 ? "" : "s"}`
                : `${total} formation${total === 1 ? "" : "s"}`}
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

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="hidden md:flex items-center gap-2.5">
            {extraFilterFields("desktop-course")}
          </div>

          <div className="md:hidden">
            <FilterBottomSheet
              locale={locale}
              activeCount={activeExtraCount}
              resetHref={basePath}
              title={ar ? "تصفية التكوينات" : en ? "Filter courses" : "Filtrer les formations"}
            >
              {extraFilterFields("mobile-course")}
            </FilterBottomSheet>
          </div>

          <label htmlFor="course-sort" className="sr-only">
            {ar ? "الترتيب" : en ? "Sort by" : "Trier par"}
          </label>
          <select
            id="course-sort"
            value={filters.sort ?? "relevance"}
            onChange={(e) => applyFilter({ sort: e.target.value === "relevance" ? undefined : e.target.value })}
            aria-label={ar ? "الترتيب" : en ? "Sort by" : "Trier par"}
            className="min-h-[44px] px-3 rounded-[12px] border border-[var(--border-control)] bg-white text-sm font-semibold text-[var(--brand-navy)]"
          >
            {sortOptions.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Equal-height cards grid (content at top, action at bottom) */}
      {courses.length > 0 ? (
        <div className="prototype-course-grid grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {courses.map((course, index) => (
            <article
              className={`group course-card premium-card course-card-human ${course.featured ? "featured-course" : ""}`}
              key={course.id}
            >
              <div className="prototype-course-photo">
                <Image
                  src={getCourseVisual(course.slug)}
                  alt=""
                  fill
                  loading={index < 3 ? "eager" : "lazy"}
                  sizes="(max-width: 767px) 100vw, (max-width: 1023px) 50vw, 33vw"
                  className="object-cover group-hover:scale-[1.02] transition-transform duration-300"
                />
              </div>
              <div className="course-card-body">
                <div className="course-card-topline">
                  <span className="course-category-label">{localizeCourseCategory(course.category, locale)}</span>
                  {course.priceMillimes === 0 && (
                    <span className="prototype-free-label">{ar ? "مجاني" : en ? "Free" : "Gratuit"}</span>
                  )}
                </div>
                <h3 className="font-sans font-bold text-lg text-[var(--brand-navy)] leading-snug">
                  <Link href={`/${locale}/formations/${course.slug}`} className="hover:underline underline-offset-4">
                    {course.title}
                  </Link>
                </h3>
                <p className="text-sm text-[var(--text-secondary-warm)] line-clamp-3 leading-relaxed">
                  {course.summary}
                </p>
                <div className="meta-row mt-2">
                  <span>{localizeCourseLevel(course.level, locale)}</span>
                  <span>{localizeCourseMode(course.mode, locale)}</span>
                  <span>
                    <Icon name="clock" size={15} />
                    {Math.max(1, Math.round(course.durationMinutes / 60))} {ar ? "ساعة" : "h"}
                  </span>
                  {course.startAt ? (
                    <span>
                      <Icon name="calendar" size={15} />
                      {formatDate(course.startAt, locale)}
                    </span>
                  ) : null}
                </div>
                <div className="trainer-row">
                  <span className="mini-avatar">{localizeTrainerInitials(course.trainerName, locale)}</span>
                  <span>{localizeTrainerName(course.trainerName, locale)}</span>
                </div>
                {course.enrollment ? (
                  <div
                    className="progress slim mb-3"
                    role="status"
                    aria-label={`${ar ? "التقدم" : en ? "Progress" : "Progression"} ${course.enrollment.progressPercent}%`}
                  >
                    <span style={{ width: `${Math.min(100, Math.max(0, course.enrollment.progressPercent))}%` }} />
                  </div>
                ) : null}
                <div className="card-footer flex items-center justify-between gap-3">
                  {course.enrollment ? (
                    <>
                      <span className="inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-800 border border-emerald-200/70 font-semibold text-xs px-2.5 py-1 rounded-full">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                        {course.enrollment.completed
                          ? (ar ? "مكتمل • 100%" : en ? "Completed • 100%" : "Terminé • 100%")
                          : (ar ? `مسجل • ${course.enrollment.progressPercent}%` : en ? `Enrolled • ${course.enrollment.progressPercent}%` : `Inscrit • ${course.enrollment.progressPercent}%`)}
                      </span>
                      <Link
                        className="btn btn-secondary inline-flex items-center gap-1.5 text-sm font-semibold min-h-[44px]"
                        href={`/${locale}/apprendre/${course.slug}`}
                      >
                        <span>
                          {course.enrollment.completed
                            ? (ar ? "مراجعة الدورة" : en ? "Review course" : "Revoir")
                            : (ar ? "متابعة التعلم" : en ? "Continue learning" : "Continuer")}
                        </span>
                        <Icon name="arrow" directional size={15} />
                      </Link>
                    </>
                  ) : (
                    <>
                      <strong className="font-bold text-lg text-[var(--brand-navy)]">
                        {formatMillimes(course.priceMillimes, locale)}
                      </strong>
                      <Link
                        className="btn btn-secondary inline-flex items-center gap-1.5 text-sm font-semibold min-h-[44px]"
                        href={`/${locale}/formations/${course.slug}`}
                      >
                        <span>{ar ? "اكتشف الدورة" : en ? "Explore course" : "Découvrir"}</span>
                        <Icon name="arrow" directional size={15} />
                      </Link>
                    </>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState
          locale={locale}
          icon="book"
          title={ar ? "لا توجد دورات مطابقة" : "Aucune formation trouvée"}
          description={
            ar
              ? "لم يتم العثور على برامج تكوينية تطابق خيارات التصفية الحالية. يمكنك إعادة ضبط الفلاتر لاستعراض كامل البرامج."
              : "Aucun programme de formation ne correspond à vos filtres actuels. Réinitialisez les filtres pour découvrir l’ensemble des parcours certifiants."
          }
          action={{
            label: ar ? "عرض جميع المسارات" : "Voir tous les parcours",
            href: basePath,
          }}
        />
      )}

      <Pagination locale={locale} basePath={basePath} page={page} totalPages={totalPages} params={filters} />
    </div>
  );
}
