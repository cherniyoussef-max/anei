import { unstable_cache } from "next/cache";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { AcademyHome } from "@/components/sections/AcademyHome";
import { isLocale } from "@/lib/i18n";
import { listHomeNews as queryHomeNews } from "@/server/queries/news";
import { publicDataOr } from "@/server/queries/public-fallback";

export const dynamic = "force-dynamic";

// Only published summaries are shared. Keep degradation outside the cache.
const cachedHomeNews = unstable_cache(async () => await queryHomeNews(), ["published-home-news-v1"], {
  revalidate: 60,
});

// The data cache stores JSON, so dates come back as strings.
async function listHomeNews() {
  const rows = await cachedHomeNews();
  return rows.map((row) => ({
    ...row,
    publishedAt: row.publishedAt ? new Date(row.publishedAt) : null,
    createdAt: new Date(row.createdAt),
  }));
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const title = locale === "ar" ? "معًا، من أجل تربية دامجة أكثر قوة" : locale === "fr" ? "Ensemble, pour une éducation inclusive plus forte" : "Together, for stronger inclusive education";
  const description = locale === "ar" ? "ترافق ANEI المهنيين والأسر لتحويل المعارف إلى ممارسات دامجة دقيقة وإنسانية." : locale === "fr" ? "ANEI accompagne les professionnels et les familles pour transformer les connaissances en pratiques inclusives, précises et humaines." : "ANEI supports professionals and families in turning knowledge into precise, inclusive and humane practice.";
  return {
    title,
    description,
    alternates: {
      canonical: `/${locale}`,
      languages: { en: "/en", ar: "/ar", fr: "/fr", "x-default": "/en" },
    },
    openGraph: {
      title,
      description,
      type: "website",
      locale: locale === "ar" ? "ar_TN" : locale === "fr" ? "fr_FR" : "en_US",
      images: [{ url: "/media/anei-hero-learning.webp", width: 1200, height: 900, alt: "ANEI professional learning" }],
    },
    twitter: { card: "summary_large_image", title, description, images: ["/media/anei-hero-learning.webp"] },
  };
}

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const recentNews = await publicDataOr("home-news", listHomeNews, []);
  return <AcademyHome locale={locale} recentNews={recentNews} />;
}
