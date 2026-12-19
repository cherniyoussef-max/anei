import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Newspaper } from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";
import { formatDate, isLocale } from "@/lib/i18n";
import { newsPhoto } from "@/lib/news-editorial";
import { getPublishedNews } from "@/server/queries/news";
import { publicDataOr } from "@/server/queries/public-fallback";
import { PageHero } from "@/components/ui/PageHero";
import { EmptyState } from "@/components/ui/EmptyState";
import "./news-page.css";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return {
    title: locale === "ar" ? "أخبار الأكاديمية | ANEI" : locale === "en" ? "Academy news | ANEI" : "Actualités de l’Académie | ANEI",
    alternates: { canonical: `/${locale}/actualites`, languages: { fr: "/fr/actualites", ar: "/ar/actualites", en: "/en/actualites" } },
  };
}

const categories = [
  ["ALL", "Tout", "الكل", "All"],
  ["FORMATION", "Formations", "التكوين", "Courses"],
  ["COMMUNIQUE", "Communiqués", "البلاغات", "Announcements"],
  ["EVENEMENT", "Événements", "الفعاليات", "Events"],
  ["CERTIFICATION", "Certifications", "الشهادات", "Certification"],
  ["PARTENARIAT", "Partenariats", "الشراكات", "Partnerships"],
] as const;

export default async function NewsPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ category?: string | string[] }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { category } = await searchParams;
  const selected = categories.find(([id]) => id === category)?.[0] ?? "ALL";
  const ar = locale === "ar";
  const en = locale === "en";
  const t = (fr: string, arabic: string, english: string) => ar ? arabic : en ? english : fr;
  const base = `/${locale}/actualites`;
  const posts = await publicDataOr(`news-${selected}`, () => getPublishedNews(selected), []);
  const [lead, ...remaining] = posts;

  const breadcrumbs = [
    { label: t("Accueil", "الرئيسية", "Home"), href: `/${locale}` },
    { label: t("Actualités", "الأخبار", "News") },
  ];

  const article = (post: typeof posts[number], featured = false) => (
    <article key={post.id} className={featured ? "anei-news-lead" : "anei-news-card"}>
      <Link href={`${base}/${post.slug}`} className="anei-news-story">
        <div className="anei-news-image">
          <Image
            src={newsPhoto(post.coverImageUrl, post.category, post.tagFr || post.slug)}
            alt=""
            fill
            preload={featured}
            sizes={featured ? "(min-width: 1280px) 643px, (min-width: 850px) 53vw, calc(100vw - 32px)"
              : "(min-width: 1280px) 390px, (min-width: 1024px) 31vw, (min-width: 768px) 47vw, calc(100vw - 32px)"}
          />
        </div>
        <div className="anei-news-copy">
          {featured && selected === "ALL" ? (
            <span className="anei-news-kicker">
              {lead.isFeatured ? t("À la une", "في الصدارة", "Featured") : t("Dernière publication", "أحدث منشور", "Latest article")}
            </span>
          ) : null}
          <div className="anei-news-meta">
            <span>{ar ? post.tagAr : post.tagFr}</span>
            <time dateTime={(post.publishedAt ?? post.createdAt).toISOString()}>
              {formatDate(post.publishedAt ?? post.createdAt, locale)}
            </time>
          </div>
          {featured ? <h2>{ar ? post.titleAr : post.titleFr}</h2> : <h3>{ar ? post.titleAr : post.titleFr}</h3>}
          <p>{ar ? post.excerptAr : post.excerptFr}</p>
          <span className="anei-news-action">
            {t("Lire l’article", "قراءة المقال", "Read article")} <DirectionalIcon icon={ArrowRight} size={17} />
          </span>
        </div>
      </Link>
    </article>
  );

  return (
    <div className="anei-news min-h-screen">
      <PageHero
        breadcrumbLabel={t("Fil d’Ariane", "مسار التنقل", "Breadcrumb")}
        breadcrumbs={breadcrumbs}
        eyebrow={t("Publications & terrain", "منشورات ومستجدات", "Academy updates")}
        title={t("Actualités de l’Académie", "أخبار الأكاديمية", "Academy news")}
        description={t(
          "Formations, ressources pédagogiques et informations de l’Académie ANEI.",
          "الدورات والموارد التربوية والمستجدات من أكاديمية ANEI.",
          "Courses, teaching resources and updates from ANEI.",
        )}
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-8">
        <nav
          className="anei-news-filter flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none"
          aria-label={t("Catégories d’actualités", "فئات الأخبار", "News categories")}
        >
          {categories.map(([id, fr, arabic, english]) => {
            const active = selected === id;
            return (
              <Link
                key={id}
                href={id === "ALL" ? base : `${base}?category=${id}`}
                aria-current={active ? "page" : undefined}
                className={`anei-chip inline-flex items-center justify-center min-h-[44px] px-4 rounded-full text-sm font-semibold whitespace-nowrap border transition-colors ${
                  active
                    ? "bg-[var(--brand-navy)] border-[var(--brand-navy)] text-white"
                    : "bg-white border-[var(--border-warm)] text-[var(--brand-navy)] hover:border-[var(--brand-navy)]"
                }`}
              >
                {t(fr, arabic, english)}
              </Link>
            );
          })}
        </nav>

        {lead && selected === "ALL" ? article(lead, true) : null}

        {(selected === "ALL" ? remaining.length : posts.length) > 0 && (
          <section className="anei-news-archive space-y-5" aria-labelledby="anei-news-archive-title">
            <h2 id="anei-news-archive-title" className="text-xl sm:text-2xl font-bold text-[var(--brand-navy)] m-0">
              {selected === "ALL"
                ? t("Autres publications", "منشورات أخرى", "More articles")
                : t("Publications de cette catégorie", "منشورات هذه الفئة", "Articles in this category")}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {(selected === "ALL" ? remaining : posts).map((post) => article(post))}
            </div>
          </section>
        )}

        {!lead && (
          <EmptyState
            locale={locale}
            icon={Newspaper}
            title={t("Aucune publication pour le moment", "لا توجد منشورات حاليًا", "No articles yet")}
            description={t(
              "Les prochaines actualités de l’Académie apparaîtront ici dès leur publication.",
              "ستظهر الأخبار والمقالات الجديدة هنا فور نشرها.",
              "New Academy articles and updates will appear here soon.",
            )}
            action={selected !== "ALL" ? { label: t("Voir toutes les actualités", "عرض كل الأخبار", "See all news"), href: base } : undefined}
          />
        )}
      </div>
    </div>
  );
}
