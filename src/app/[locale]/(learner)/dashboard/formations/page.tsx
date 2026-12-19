import Image from "next/image";
import { getCourseVisual } from "@/lib/visuals";
import { remainingMinutes } from "../../apprendre/[slug]/course-navigation";
import { getResumeLesson } from "./resume-lesson";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Search, X, BookOpen, ArrowRight, Clock } from "lucide-react";
import { isLocale } from "@/lib/i18n";
import { localizeCourseCategory } from "@/lib/arabic-locale";
import { requireLearnerSpaceAccess } from "@/server/auth/session";
import { getLearnerCoursesPage } from "@/server/queries/account";
import { LearnerCourseList, LearnerProgress } from "@/components/student/LearnerPages";
import { PageHeader } from "@/components/shell/PageHeader";
import { SegmentedFilter } from "@/components/spaces/SegmentedFilter";
import { EmptyState } from "@/components/ui/EmptyState";

export const dynamic = "force-dynamic";

type Filter = "toutes" | "encours" | "terminees";

export default async function LearnerCoursesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ etat?: string; q?: string; categorie?: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireLearnerSpaceAccess(locale, { targetPath: `/${locale}/dashboard/formations` });
  const ar = locale === "ar";
  const query = await searchParams;
  const filter: Filter = query.etat === "terminees" ? "terminees" : query.etat === "encours" ? "encours" : "toutes";
  const q = (query.q ?? "").trim().toLowerCase().slice(0, 80);
  const category = (query.categorie ?? "").trim().slice(0, 80);

  const filtered = Boolean(q || category || filter !== "toutes");
  const [rows, resume] = await Promise.all([
    getLearnerCoursesPage(session.user.id),
    filtered ? undefined : getResumeLesson(session.user.id),
  ]);
  const minutes = resume ? remainingMinutes(resume.duration, resume.resume ?? 0) : 0;
  const continuing = resume && (resume.started || resume.progress > 0);
  const allCourses = rows.map(({ enrollment, course }) => ({
    id: enrollment.id,
    slug: course.slug,
    title: ar ? course.titleAr : course.titleFr,
    category: course.category,
    progress: enrollment.progressPercent,
    status: enrollment.status,
  }));
  const categories = Array.from(new Set(allCourses.map((course) => course.category))).sort();

  const byState = allCourses.filter((course) =>
    filter === "terminees" ? course.progress >= 100 : filter === "encours" ? course.progress < 100 : true
  );
  const byCategory = category ? byState.filter((course) => course.category === category) : byState;
  const courses = q ? byCategory.filter((course) => course.title.toLowerCase().includes(q)) : byCategory;

  const rest = courses.filter(course => course.id !== resume?.enrollmentId);

  const countFor = (state: Filter) =>
    allCourses.filter((course) =>
      state === "terminees" ? course.progress >= 100 : state === "encours" ? course.progress < 100 : true
    ).length;

  function tabHref(state: Filter) {
    const params2 = new URLSearchParams();
    if (state !== "toutes") params2.set("etat", state);
    if (q) params2.set("q", query.q ?? "");
    if (category) params2.set("categorie", category);
    const search = params2.toString();
    return `/${locale}/dashboard/formations${search ? `?${search}` : ""}`;
  }

  function categoryHref(next: string | null, clearSearch = false) {
    const params2 = new URLSearchParams();
    if (filter !== "toutes") params2.set("etat", filter);
    if (q && !clearSearch) params2.set("q", query.q ?? "");
    if (next) params2.set("categorie", next);
    const search = params2.toString();
    return `/${locale}/dashboard/formations${search ? `?${search}` : ""}`;
  }

  const stateItems = [
    { key: "toutes", label: ar ? "الكل" : "Toutes", count: countFor("toutes"), href: tabHref("toutes") },
    { key: "encours", label: ar ? "قيد التقدم" : "En cours", count: countFor("encours"), href: tabHref("encours") },
    { key: "terminees", label: ar ? "مكتملة" : "Terminées", count: countFor("terminees"), href: tabHref("terminees") },
  ];

  const categoryItems = categories.length
    ? [
        { key: "__all__", label: ar ? "كل الفئات" : "Toutes catégories", href: categoryHref(null) },
        ...categories.map((cat) => ({
          key: cat,
          label: localizeCourseCategory(cat, locale),
          href: categoryHref(cat),
        })),
      ]
    : [];

  return (
    <div className="learner-page space-y-5">
      <PageHeader
        locale={locale}
        title={ar ? "دوراتي" : "Mes formations"}
        description={
          ar
            ? "تابع مساراتك النشطة وارجع إلى الدورات التي أكملتها."
            : "Continuez vos parcours actifs et retrouvez les formations terminées."
        }
        secondaryAction={{
          label: ar ? "استكشف الكتالوج" : "Explorer le catalogue",
          href: `/${locale}/formations`,
        }}
      />

      {resume && (
        <article className="grid min-w-0 overflow-hidden rounded-xl border border-[#DFE5EE] bg-white md:grid-cols-[minmax(180px,32%)_1fr]">
          <div className="relative min-h-32 md:min-h-60">
            <Image src={getCourseVisual(resume.slug)} alt="" fill sizes="(max-width: 767px) 100vw, 360px" className="object-cover" />
          </div>
          <div className="flex min-w-0 flex-col items-start gap-3 p-5 sm:p-6">
            <p className="text-sm font-semibold text-[var(--brand-primary)]">
              {continuing ? (ar ? "تابع من حيث توقّفت" : "Reprendre là où vous en étiez") : (ar ? "ابدأ دورتك" : "Commencer votre formation")}
            </p>
            <h2 className="text-xl font-semibold text-[#0B172A] [overflow-wrap:anywhere]">
              {ar ? resume.titleAr : resume.titleFr}
            </h2>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[#2D3A4F]">
              <span className="[overflow-wrap:anywhere]">{ar ? resume.lessonAr : resume.lessonFr}</span>
              {minutes > 0 && (
                <span className="inline-flex items-center gap-1 text-slate-600">
                  <Clock size={15} aria-hidden="true" />
                  {ar ? `متبقّي ${minutes} د في الدرس` : `${minutes} min restantes dans la leçon`}
                </span>
              )}
            </p>
            <div className="w-full">
              <LearnerProgress value={resume.progress} label={ar ? "تقدّم الدورة" : "Progression de la formation"} />
            </div>
            <Link
              href={`/${locale}/apprendre/${resume.slug}?lesson=${encodeURIComponent(resume.lessonId)}`}
              prefetch
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary)] max-sm:w-full"
            >
              {continuing ? (ar ? "متابعة الدرس" : "Reprendre la leçon") : (ar ? "بدء الدرس" : "Commencer la leçon")}
              <ArrowRight size={16} className="rtl:-scale-x-100" aria-hidden="true" />
            </Link>
          </div>
        </article>
      )}

      <form className="flex flex-col sm:flex-row sm:items-center gap-2.5" method="get">
        {filter !== "toutes" ? <input type="hidden" name="etat" value={filter} /> : null}
        {category ? <input type="hidden" name="categorie" value={category} /> : null}
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-[#68758A]" size={16} strokeWidth={1.75} />
          <input
            key={q}
            type="search"
            name="q"
            defaultValue={query.q ?? ""}
            aria-label={ar ? "ابحث عن دورة" : "Rechercher une formation"}
            placeholder={ar ? "ابحث عن دورة..." : "Rechercher une formation..."}
            className="w-full min-h-[44px] rounded-[8px] border border-[#DFE5EE] bg-white py-2.5 ps-10 pe-10 text-sm text-[#0B172A] transition-colors focus:border-[#2559D6] focus:outline-none focus:ring-2 focus:ring-[#2559D6]/15"
          />
          {q ? (
            <Link
              href={categoryHref(category || null, true)}
              aria-label={ar ? "مسح البحث" : "Effacer la recherche"}
              className="absolute end-1.5 top-1/2 -translate-y-1/2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-[#68758A] hover:text-[#0B172A]"
            >
              <X size={15} strokeWidth={1.75} />
            </Link>
          ) : null}
        </div>
        <button
          type="submit"
          className="inline-flex min-h-[44px] items-center justify-center rounded-[8px] border border-[#C9D2DF] bg-white px-4 py-2.5 text-sm font-semibold text-[#0B172A] transition-all duration-150 hover:bg-[#F6F8FB] active:scale-[0.97]"
        >
          {ar ? "بحث" : "Rechercher"}
        </button>
      </form>

      <div className="space-y-3">
        <SegmentedFilter
          items={stateItems}
          activeKey={filter}
          ariaLabel={ar ? "تصفية الدورات" : "Filtrer les formations"}
          mobileMode="scroll"
        />

        {categoryItems.length > 0 && (
          <SegmentedFilter
            items={categoryItems}
            activeKey={category || "__all__"}
            ariaLabel={ar ? "تصفية حسب الفئة" : "Filtrer par catégorie"}
            mobileMode="scroll"
          />
        )}
      </div>

      {rest.length ? (
        <LearnerCourseList locale={locale} courses={rest} />
      ) : resume ? null : (
        <EmptyState
          locale={locale}
          icon={BookOpen}
          title={
            q || category
              ? ar
                ? "لا توجد نتائج"
                : "Aucun résultat"
              : filter === "terminees"
                ? ar
                  ? "لم تكمل أي دورة بعد"
                  : "Vous n’avez pas encore terminé de formation"
                : filter === "encours"
                  ? ar
                    ? "لا توجد دورة نشطة"
                    : "Aucune formation en cours"
                  : ar
                    ? "لم تبدأ أي دورة بعد"
                    : "Vous n’avez pas encore commencé de formation"
          }
          description={
            filtered ? (ar ? "جرّب كلمة أخرى أو أزل عوامل التصفية." : "Essayez un autre mot ou retirez les filtres.") : ar
              ? "استكشف الكتالوج واختر المسار الذي يناسب أهدافك."
              : "Explorez notre catalogue pour développer de nouvelles compétences certifiantes."
          }
          action={filtered ? { href: `/${locale}/dashboard/formations`, label: ar ? "عرض كل الدورات" : "Voir toutes les formations" } : { href: `/${locale}/formations`, label: ar ? "استكشف الدورات" : "Découvrir les formations" }}
        />
      )}
    </div>
  );
}
