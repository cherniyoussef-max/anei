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
  const article = (post: typeof posts[number], featured = false) => (
    <article key={post.id} className={featured ? "anei-news-lead" : "anei-news-card"}>
      <Link href={`${base}/${post.slug}`} className="anei-news-story">
        <div className="anei-news-image">
          <Image
            src={newsPhoto(post.coverImageUrl, post.category)}
            alt=""
            fill
            priority={featured}
            sizes={featured ? "(min-width: 850px) 56vw, 100vw" : "(min-width: 950px) 30vw, (min-width: 620px) 47vw, 100vw"}
          />
        </div>
        <div className="anei-news-copy">
          {featured && selected === "ALL" ? <span className="anei-news-kicker">{lead.isFeatured ? t("À la une", "في الصدارة", "Featured") : t("Dernière publication", "أحدث منشور", "Latest article")}</span> : null}
          <div className="anei-news-meta">
            <span>{ar ? post.tagAr : post.tagFr}</span>
            <time dateTime={(post.publishedAt ?? post.createdAt).toISOString()}>{formatDate(post.publishedAt ?? post.createdAt, locale)}</time>
          </div>
          {featured ? <h2>{ar ? post.titleAr : post.titleFr}</h2> : <h3>{ar ? post.titleAr : post.titleFr}</h3>}
          <p>{ar ? post.excerptAr : post.excerptFr}</p>
          <span className="anei-news-action">{t("Lire l’article", "قراءة المقال", "Read article")} <DirectionalIcon icon={ArrowRight} size={17} /></span>
        </div>
      </Link>
    </article>
  );

  return (
    <div className="anei-news">
      <div className="anei-news-wrap">
        <header className="anei-news-masthead">
          <nav aria-label={t("Fil d’Ariane", "مسار التنقل", "Breadcrumb")}><Link href={`/${locale}`}>{t("Accueil", "الرئيسية", "Home")}</Link><span aria-hidden="true"> / </span><span aria-current="page">{t("Actualités", "الأخبار", "News")}</span></nav>
          <h1>{t("Actualités de l’Académie", "أخبار الأكاديمية", "Academy news")}</h1>
          <p>{t("Formations, ressources pédagogiques et informations de l’Académie ANEI.", "الدورات والموارد التربوية والمستجدات من أكاديمية ANEI.", "Courses, teaching resources and updates from ANEI.")}</p>
        </header>
        <nav className="anei-news-filter" aria-label={t("Catégories d’actualités", "فئات الأخبار", "News categories")}>
          {categories.map(([id, fr, arabic, english]) => (
            <Link key={id} href={id === "ALL" ? base : `${base}?category=${id}`} aria-current={selected === id ? "page" : undefined}>{t(fr, arabic, english)}</Link>
          ))}
        </nav>
        {lead && selected === "ALL" ? article(lead, true) : null}
        {(selected === "ALL" ? remaining.length : posts.length) > 0 && (
          <section className="anei-news-archive" aria-labelledby="anei-news-archive-title">
            <h2 id="anei-news-archive-title">{selected === "ALL" ? t("Autres publications", "منشورات أخرى", "More articles") : t("Publications de cette catégorie", "منشورات هذه الفئة", "Articles in this category")}</h2>
            <div className="anei-news-grid">{(selected === "ALL" ? remaining : posts).map((post) => article(post))}</div>
          </section>
        )}
        {!lead && <div className="anei-news-empty"><Newspaper aria-hidden="true" /><h2>{t("Aucune publication pour le moment", "لا توجد منشورات حاليًا", "No articles yet")}</h2>{selected !== "ALL" && <Link href={base}>{t("Voir toutes les actualités", "عرض كل الأخبار", "See all news")}</Link>}</div>}

      </div>
    </div>
  );
}
