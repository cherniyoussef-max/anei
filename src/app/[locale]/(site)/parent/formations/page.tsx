import { notFound } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import {
  GraduationCap,
  Clock,
  Search,
  CheckCircle2,
  ArrowRight,
  User,
  Video,
} from "lucide-react";
import { isLocale, formatMillimes } from "@/lib/i18n";
import { localizeCourseCategory, localizeCourseMode, localizeTrainerName } from "@/lib/arabic-locale";
import { getCourseVisual } from "@/lib/visuals";
import { requireActivePersona } from "@/server/auth/session";
import { searchPublishedCourses, type CourseSearchInput } from "@/server/queries/catalog";
import { getLearnerCoursesPage } from "@/server/queries/account";
import { getPaymentCapabilities } from "@/server/payments";
import { CheckoutButton } from "@/components/commerce/CheckoutButton";
import { DirectionalIcon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/shell/PageHeader";
import { SpaceStatRow } from "@/components/spaces/SpaceStatRow";
import { SegmentedFilter } from "@/components/spaces/SegmentedFilter";
import { EmptyState } from "@/components/ui/EmptyState";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
function one(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ParentFormationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await requireActivePersona(locale, "PARENT");

  const raw = await searchParams;
  const tab = one(raw.tab) === "mes-formations" ? "mes-formations" : "catalogue";
  const q = one(raw.q)?.trim().toLowerCase() || "";
  const selectedCategory = one(raw.category)?.trim() || "";

  const filters: Omit<CourseSearchInput, "page" | "pageSize"> = {
    q: q || undefined,
    category: selectedCategory || undefined,
    sort: "newest",
  };

  const catalogData = await searchPublishedCourses({ ...filters, page: 1, pageSize: 36 });
  const enrolledRows = await getLearnerCoursesPage(session.user.id);
  const enrolledCourseIds = new Set(enrolledRows.map((r) => r.course.id));
  const progressMap = new Map(
    enrolledRows.map((r) => [
      r.course.id,
      { progressPercent: r.enrollment.progressPercent, status: r.enrollment.status, slug: r.course.slug },
    ])
  );
  const capabilities = getPaymentCapabilities();

  const displayedCourses =
    tab === "mes-formations"
      ? catalogData.items.filter((c) => enrolledCourseIds.has(c.id))
      : catalogData.items;

  const tabItems = [
    {
      key: "catalogue",
      label: ar ? "جميع الدورات" : "Toutes les formations",
      count: catalogData.total,
      href: `/${locale}/parent/formations?tab=catalogue${q ? `&q=${encodeURIComponent(q)}` : ""}`,
    },
    {
      key: "mes-formations",
      label: ar ? "دوراتي المشتركة" : "Mes formations",
      count: enrolledRows.length,
      href: `/${locale}/parent/formations?tab=mes-formations`,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "مساحة الوالدين · التكوين والمرافقة" : "Espace Famille · Formations"}
        title={ar ? "الدورات والورشات التدريبية" : "Formations & Ateliers pour parents"}
        description={
          ar
            ? "مسارات تدريبية تطبيقية يؤطرها أخصائيون في التربية الدامجة لمرافقة طفلك ودعم احتياجاته اليومية والمدرسية."
            : "Des formations concrètes animées par des spécialistes pour mieux comprendre et accompagner les besoins éducatifs de votre enfant."
        }
        secondaryAction={{
          label: ar ? "الكتالوج العام للأكاديمية" : "Catalogue public ANEI",
          href: `/${locale}/formations`,
        }}
      />

      <SpaceStatRow
        stats={
          enrolledRows.length > 0
            ? [
                {
                  key: "enrolled",
                  icon: CheckCircle2,
                  label: ar ? "دوراتي المسجلة" : "Mes formations inscrites",
                  value: enrolledRows.length,
                },
                {
                  key: "available",
                  icon: GraduationCap,
                  label: ar ? "الدورات المتاحة" : "Formations disponibles",
                  value: catalogData.total,
                },
              ]
            : []
        }
        emptyHint={{
          text: ar
            ? "اختر دورة من الكتالوج أدناه لبدء مسارك ومرافقة طفلك."
            : "Choisissez une première formation ci-dessous pour accompagner votre enfant.",
        }}
      />

      {/* Search & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#DFE5EE] pb-4">
        <SegmentedFilter
          items={tabItems}
          activeKey={tab}
          ariaLabel={ar ? "تصفية الدورات" : "Filtrer les formations"}
          mobileMode="scroll"
        />

        <form method="get" className="relative w-full sm:max-w-xs">
          {tab !== "catalogue" && <input type="hidden" name="tab" value={tab} />}
          <Search
            size={15}
            className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-[#68758A]"
            aria-hidden="true"
          />
          <input
            type="search"
            name="q"
            defaultValue={q}
            aria-label={ar ? "بحث في الدورات" : "Rechercher une formation"}
            placeholder={ar ? "بحث في الدورات..." : "Rechercher une formation..."}
            className="w-full min-h-[44px] rounded-[8px] border border-[#DFE5EE] bg-white py-2 ps-10 pe-3 text-sm text-[#0B172A] placeholder:text-[#68758A] focus:border-[#2559D6] focus:outline-none focus:ring-2 focus:ring-[#2559D6]/15"
          />
        </form>
      </div>

      {/* Courses Catalog Grid */}
      {displayedCourses.length === 0 ? (
        <EmptyState
          locale={locale}
          icon={GraduationCap}
          title={
            tab === "mes-formations"
              ? ar
                ? "لم تسجل في أي دورة بعد"
                : "Vous n'êtes inscrit à aucune formation pour le moment"
              : ar
                ? "لا توجد نتائج مطابقة لبحثك"
                : "Aucune formation ne correspond à votre recherche"
          }
          description={
            tab === "mes-formations"
              ? ar
                ? "اختر من كتالوج الدورات أعلاه لبدء التعلم ومرافقة طفلك."
                : "Explorez le catalogue de formations pour vous inscrire et débuter votre apprentissage."
              : ar
                ? "جرب البحث بكلمات أخرى أو تصفح كل الكتالوج."
                : "Essayez avec d'autres termes de recherche."
          }
          action={
            tab === "mes-formations"
              ? {
                  label: ar ? "استكشاف كتالوج الدورات" : "Découvrir le catalogue",
                  href: `/${locale}/parent/formations?tab=catalogue`,
                }
              : {
                  label: ar ? "إعادة ضبط البحث" : "Réinitialiser",
                  href: `/${locale}/parent/formations`,
                }
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {displayedCourses.map((course) => {
            const isEnrolled = enrolledCourseIds.has(course.id);
            const enrollmentInfo = progressMap.get(course.id);
            const title = ar ? course.titleAr : course.titleFr;
            const summary = ar ? course.summaryAr : course.summaryFr;

            return (
              <div
                key={course.id}
                className="flex flex-col justify-between overflow-hidden rounded-[12px] border border-[#DFE5EE] bg-white hover:border-[#2559D6]/40 transition-colors"
              >
                <div>
                  <div className="relative h-40 w-full overflow-hidden bg-[#F6F8FB]">
                    <Image
                      src={getCourseVisual(course.slug)}
                      alt=""
                      fill
                      sizes="(max-width: 767px) 100vw, (max-width: 1023px) 50vw, 33vw"
                      className="object-cover"
                    />
                  </div>
                  <div className="p-5 pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <span className="rounded-md bg-[#EEF4FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#2559D6]">
                        {localizeCourseCategory(course.category, locale)}
                      </span>
                      {isEnrolled ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#14765A] border border-[#A7F3D0]">
                          <CheckCircle2 size={11} aria-hidden="true" />
                          {ar ? "مسجل" : "Inscrit"}
                        </span>
                      ) : (
                        <span className="rounded-full bg-[#F6F8FB] px-2.5 py-0.5 text-[11px] font-bold text-[#0B172A] tabular-nums" dir="ltr">
                          {formatMillimes(course.priceMillimes, locale)}
                        </span>
                      )}
                    </div>

                    <h3 className="text-sm font-semibold text-[#0B172A] line-clamp-2 leading-snug">
                      {title}
                    </h3>

                    <p className="mt-2 text-xs text-[#68758A] line-clamp-3 leading-relaxed">
                      {summary}
                    </p>

                    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[#DFE5EE] pt-3 text-xs text-[#68758A]">
                    {course.trainerName && (
                      <span className="inline-flex items-center gap-1">
                        <User size={12} className="text-[#2559D6]" aria-hidden="true" />
                        <span>{localizeTrainerName(course.trainerName, locale)}</span>
                      </span>
                    )}
                    {course.durationMinutes && (
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock size={12} className="text-[#2559D6]" aria-hidden="true" />
                        <span dir="ltr">{Math.round(course.durationMinutes / 60)}h</span>
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <Video size={12} className="text-[#2559D6]" aria-hidden="true" />
                      <span>{localizeCourseMode(course.mode, locale)}</span>
                    </span>
                    </div>
                  </div>
                </div>

                <div className="p-5 pt-0">
                  <div className="mt-5 border-t border-[#DFE5EE] pt-4">
                  {isEnrolled ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-semibold text-[#0B172A]">
                        <span>{ar ? "نسبة التقدم" : "Progression"}</span>
                        <span dir="ltr" className="text-[#2559D6] tabular-nums">
                          {enrollmentInfo?.progressPercent ?? 0}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#DFE5EE] overflow-hidden">
                        <div
                          className="h-full bg-[#2559D6] transition-all"
                          style={{ width: `${enrollmentInfo?.progressPercent ?? 0}%` }}
                        />
                      </div>
                      <Link
                        href={`/${locale}/apprendre/${course.slug}`}
                        className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] bg-[#2559D6] py-2.5 text-sm font-semibold text-white hover:bg-[#1745B8] active:scale-[0.97] transition-all duration-150"
                      >
                        <span>{ar ? "متابعة التكوين" : "Accéder à la formation"}</span>
                        <DirectionalIcon icon={ArrowRight} size={14} />
                      </Link>
                    </div>
                  ) : (
                    <CheckoutButton
                      itemType="course"
                      itemId={course.id}
                      locale={locale}
                      capabilities={capabilities}
                      label={
                        course.priceMillimes === 0
                          ? ar
                            ? "التسجيل المجاني الآن"
                            : "S'inscrire gratuitement"
                          : ar
                            ? `شراء الدورة (${formatMillimes(course.priceMillimes, locale)})`
                            : `Acheter la formation (${formatMillimes(course.priceMillimes, locale)})`
                      }
                    />
                  )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
