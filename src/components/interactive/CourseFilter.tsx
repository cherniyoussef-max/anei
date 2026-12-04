import Image from "next/image";
import Link from "next/link";
import type { Locale } from "@/types";
import { formatDate, formatMillimes } from "@/lib/i18n";
import { getCourseVisual } from "@/lib/visuals";
import { Icon } from "@/components/ui/Icon";
import { Pagination } from "@/components/ui/Pagination";
import { EmptyState } from "@/components/ui/EmptyState";
import { CatalogFilterDisclosure } from "@/components/interactive/CatalogFilterDisclosure";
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
  heading,
  description,
}: {
  locale: Locale;
  courses: CatalogCourse[];
  categories: string[];
  filters: { q?: string; category?: string; level?: string; mode?: string; price?: string; sort?: string };
  page: number;
  totalPages: number;
  total: number;
  heading: string;
  description: string;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const filtersLabel = ar ? "الفلاتر" : en ? "Filters" : "Filtres";
  const searchLabel = ar ? "ماذا تريد أن تتعلم؟" : en ? "What would you like to learn?" : "Que voulez-vous apprendre ?";
  const sections = [
    { name: "category", label: ar ? "الموضوع" : en ? "Topic" : "Thème", options: categories.map((value) => ({ value, label: localizeCourseCategory(value, locale) })) },
    { name: "level", label: ar ? "المستوى" : en ? "Level" : "Niveau", options: ["beginner", "intermediate", "advanced"].map((value) => ({ value, label: localizeCourseLevel(value, locale) })) },
    { name: "mode", label: ar ? "الصيغة" : en ? "Format" : "Format", options: ["online", "hybrid", "onsite"].map((value) => ({ value, label: localizeCourseMode(value, locale) })) },
    { name: "price", label: ar ? "السعر" : en ? "Price" : "Prix", options: [{ value: "free", label: ar ? "مجاني" : en ? "Free" : "Gratuit" }, { value: "paid", label: ar ? "مدفوع" : en ? "Paid" : "Payant" }] },
  ] as const;
  const sortOptions = [
    ["relevance", ar ? "الأكثر صلة" : en ? "Most relevant" : "Les plus pertinentes"],
    ["featured", ar ? "موصى به" : en ? "Recommended" : "Recommandées"],
    ["newest", ar ? "الأحدث" : en ? "Newest" : "Les plus récentes"],
    ["price-asc", ar ? "السعر تصاعديًا" : en ? "Price: low to high" : "Prix croissant"],
    ["price-desc", ar ? "السعر تنازليًا" : en ? "Price: high to low" : "Prix décroissant"],
  ] as const;

  return (
    <form method="get" className="course-catalog-premium prototype-course-catalog">
      <section className="prototype-catalog-hero">
        <div className="prototype-catalog-intro">
          <div>
            <nav className="prototype-breadcrumb" aria-label={ar ? "مسار التنقل" : "Fil d’Ariane"}>
              <Link href={`/${locale}`}>{ar ? "الرئيسية" : en ? "Home" : "Accueil"}</Link>
              <span aria-hidden="true"> / </span>
              <span aria-current="page">{ar ? "كتالوج التكوين" : en ? "Course catalog" : "Catalogue certifiant"}</span>
            </nav>
            <span className="prototype-eyebrow">{ar ? "مسارات تكوينية" : en ? "Certificate courses" : "Catalogue certifiant"}</span>
            <h1>{heading}</h1>
            <p>{description}</p>
          </div>
          <div className="prototype-catalog-search" role="search">
            <Icon name="search" size={19} />
            <label className="sr-only" htmlFor="course-search">{searchLabel}</label>
            <input id="course-search" type="search" name="q" defaultValue={filters.q} maxLength={100} placeholder={searchLabel} />
            <button className="prototype-primary" type="submit">{ar ? "بحث" : en ? "Search" : "Rechercher"}</button>
          </div>
        </div>
      </section>
      <div className="prototype-catalog-body">
        <aside className="prototype-catalog-filters" aria-label={filtersLabel}>
          <CatalogFilterDisclosure>
            <summary>{filtersLabel}</summary>
            <Link className="prototype-filter-reset" href={`/${locale}/formations`}>{ar ? "إعادة الضبط" : en ? "Reset" : "Réinitialiser"}</Link>
            {sections.filter(({ options }) => options.length > 0).map(({ name, label, options }) => (
              <fieldset key={name}>
                <legend>{label}</legend>
                <label><input type="radio" name={name} value="" defaultChecked={!filters[name]} />{ar ? "الكل" : en ? "All" : "Tous"}</label>
                {options.map(({ value, label: optionLabel }) => (
                  <label key={value}><input type="radio" name={name} value={value} defaultChecked={filters[name] === value} />{optionLabel}</label>
                ))}
              </fieldset>
            ))}
            <button type="submit" className="prototype-secondary">{ar ? "تطبيق الفلاتر" : en ? "Apply filters" : "Appliquer les filtres"}</button>
          </CatalogFilterDisclosure>
        </aside>
        <div className="prototype-catalog-results">
          <div className="prototype-results-bar">
            <h2 role="status">{ar ? `${total} دورة` : en ? `${total} course${total === 1 ? "" : "s"}` : `${total} formation${total === 1 ? "" : "s"}`}</h2>
            <label><span>{ar ? "الترتيب" : en ? "Sort by" : "Trier par"}</span>
              <select name="sort" defaultValue={filters.sort ?? "relevance"}>
                {sortOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <button type="submit" className="prototype-secondary">{ar ? "ترتيب" : en ? "Sort" : "Trier"}</button>
          </div>

          {courses.length > 0 ? (
            <div className="prototype-course-grid">
              {courses.map((course, index) => (
                <article className={`group course-card premium-card course-card-human ${course.featured ? "featured-course" : ""}`} key={course.id}>
                  <div className="prototype-course-photo">
                    <Image
                      src={getCourseVisual(course.slug)}
                      alt=""
                      fill
                      loading={index < 3 ? "eager" : "lazy"}
                      sizes="(max-width: 520px) 100vw, (max-width: 1000px) 50vw, 28vw"
                      className="object-cover group-hover:scale-[1.02] transition-transform duration-300"
                    />
                  </div>
                  <div className="course-card-body">
                    <div className="course-card-topline">
                      <span className="course-category-label">{localizeCourseCategory(course.category, locale)}</span>
                      {course.priceMillimes === 0 && <span className="prototype-free-label">{ar ? "مجاني" : en ? "Free" : "Gratuit"}</span>}
                    </div>
                    <h3 className="font-sans font-semibold text-lg md:text-xl tracking-[-0.015em] leading-snug text-slate-900 hover:text-slate-700 transition-colors">{course.title}</h3>
                    <p>{course.summary}</p>
                    <div className="meta-row">
                      <span>{localizeCourseLevel(course.level, locale)}</span>
                      <span>{localizeCourseMode(course.mode, locale)}</span>
                      <span>
                        <Icon name="clock" size={15} />
                        {Math.max(1, Math.round(course.durationMinutes / 60))} {ar ? "ساعة" : "h"}
                      </span>
                      {course.startAt ? <span><Icon name="calendar" size={15} />{formatDate(course.startAt, locale)}</span> : null}
                    </div>
                    <div className="trainer-row">
                      <span className="mini-avatar">{localizeTrainerInitials(course.trainerName, locale)}</span>
                      <span>{localizeTrainerName(course.trainerName, locale)}</span>
                    </div>
                    {course.enrollment ? (
                      <div className="progress slim" role="status" aria-label={`${ar ? "التقدم" : en ? "Progress" : "Progression"} ${course.enrollment.progressPercent}%`}>
                        <span style={{ width: `${Math.min(100, Math.max(0, course.enrollment.progressPercent))}%` }} />
                      </div>
                    ) : null}
                    <div className="card-footer flex items-center justify-between gap-3 mt-4 pt-4 border-t border-slate-100">
                      {course.enrollment ? (
                        <>
                          <span className="inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700 border border-emerald-200/60 font-semibold text-xs px-2.5 py-1 rounded-full">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
                            {course.enrollment.completed
                              ? (ar ? "مكتمل • 100%" : en ? "Completed • 100%" : "Terminé • 100%")
                              : (ar ? `مسجل • ${course.enrollment.progressPercent}%` : en ? `Enrolled • ${course.enrollment.progressPercent}%` : `Inscrit • ${course.enrollment.progressPercent}% complété`)}
                          </span>
                          <Link className="btn btn-secondary inline-flex items-center gap-1.5 text-xs font-semibold py-2 px-4 rounded-full" href={`/${locale}/apprendre/${course.slug}`}>
                            <span>{course.enrollment.completed ? (ar ? "مراجعة الدورة" : en ? "Review course" : "Revoir") : (ar ? "متابعة التعلم" : en ? "Continue learning" : "Continuer la formation")}</span>
                            <Icon className="directional-icon" name="arrow" size={14} />
                          </Link>
                        </>
                      ) : (
                        <>
                          <strong className="font-bold text-lg text-[#142B47]">{formatMillimes(course.priceMillimes, locale)}</strong>
                          <Link className="btn btn-secondary inline-flex items-center gap-1.5 text-xs font-semibold py-2 px-4 rounded-full" href={`/${locale}/formations/${course.slug}`}>
                            <span>{ar ? "اكتشف الدورة" : en ? "Explore course" : "Découvrir la formation"}</span>
                            <Icon className="directional-icon" name="arrow" size={14} />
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
                  : "Aucun programme de formation ne correspond à vos filtres actuels. Réinitialisez la recherche pour découvrir l'ensemble des parcours certifiants."
              }
              action={{
                label: ar ? "عرض جميع المسارات" : "Voir tous les parcours",
                href: `/${locale}/formations`,
              }}
            />
          )}
          <Pagination locale={locale} basePath={`/${locale}/formations`} page={page} totalPages={totalPages} params={filters} />
        </div>
      </div>
    </form>
  );
}
