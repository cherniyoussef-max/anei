import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import Image from "next/image";
import Link from "next/link";
import "./library.css";
import { ResourceCatalog, type CatalogResource } from "@/components/commerce/ResourceCatalog";
import { searchPublishedResources, type ResourceSearchInput } from "@/server/queries/catalog";
import { getPaymentCapabilities } from "@/server/payments";
import { resources as resourceTranslations } from "@/lib/data";
import { publicDataOr } from "@/server/queries/public-fallback";

const AUTISM_GUIDE = "guide-complet-autisme-accompagnement-scolaire-anei";
const GUIDE_DOCUMENT = `/documents/${AUTISM_GUIDE}`;

type SearchParams = Record<string, string | string[] | undefined>;
function one(value: string | string[] | undefined) { return Array.isArray(value) ? value[0] : value; }
function pageNumber(value?: string) { const parsed = Number(value); return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1; }

import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const ar = locale === "ar";
  return {
    title: ar
      ? "المكتبة الرقمية والموارد البيداغوجية | ANEI"
      : "Bibliothèque de ressources & Guides pratiques | ANEI",
    description: ar
      ? "أدلة وشبكات تقييم وأدوات عمل ميدانية قابلة للتحميل مباشرة لدعم الممارسة الدامجة وتكييف الفصول المدرسية."
      : "Consultez et téléchargez gratuitement nos guides pratiques, grilles d'évaluation et fiches méthodologiques pour l'inclusion scolaire.",
    alternates: {
      canonical: `/${locale}/bibliotheque`,
      languages: { fr: "/fr/bibliotheque", ar: "/ar/bibliotheque" },
    },
  };
}

export default async function LibraryPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<SearchParams> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const en = locale === "en";
  const raw = await searchParams;
  const price = one(raw.price);
  const sort = one(raw.sort);
  const filters: Omit<ResourceSearchInput, "page" | "pageSize"> = {
    q: one(raw.q)?.slice(0, 100),
    type: one(raw.type)?.slice(0, 80),
    price: price === "free" || price === "paid" ? price : undefined,
    sort: sort === "relevance" || sort === "price-asc" || sort === "price-desc" || sort === "newest"
      ? sort
      : undefined,
  };
  const page = pageNumber(one(raw.page));
  const data = await publicDataOr("resources", () => searchPublishedResources({ ...filters, page }), {
    items: [], total: 0, page, pageSize: 12, totalPages: 1, types: [],
  });
  const items: CatalogResource[] = data.items.map((resource) => {
    const translated = resourceTranslations.find((item) => item.title.fr === resource.titleFr);
    const isPublicGuide = resource.priceMillimes === 0
      && (resource.slug === AUTISM_GUIDE || resource.downloadUrl === `${GUIDE_DOCUMENT}.pdf`);
    const publicDownload = resource.downloadUrl?.match(/^(?:https?:\/\/|\/(?!\/))/i) ? resource.downloadUrl : null;

    return {
      id: resource.id,
      title: ar ? resource.titleAr : en ? translated?.title.en ?? resource.titleFr : resource.titleFr,
      description: ar
        ? resource.descriptionAr
        : en
          ? translated?.description.en ?? resource.descriptionFr
          : resource.descriptionFr,
      audience: ar
        ? resource.audienceAr
        : en
          ? translated?.audience.en ?? resource.audienceFr
          : resource.audienceFr,
      type: resource.type,
      level: resource.level,
      priceMillimes: resource.priceMillimes,
      coverImageUrl: isPublicGuide ? "/images/resources/autisme-guide-cover.webp" : resource.coverImageUrl,
      downloadUrl: isPublicGuide ? `${GUIDE_DOCUMENT}.pdf` : publicDownload,
      previewUrl: isPublicGuide ? `${GUIDE_DOCUMENT}.html` : null,
    };
  });
  const library = ar ? "المكتبة البيداغوجية" : en ? "Resource library" : "Bibliothèque pédagogique";

  return (
    <div className="anei-library">
      <header className="anei-library-header">
        <div className="anei-library-shell anei-library-intro">
          <div>
            <nav className="anei-library-breadcrumb" aria-label={ar ? "مسار التنقل" : en ? "Breadcrumb" : "Fil d’Ariane"}>
              <Link href={`/${locale}`}>{ar ? "الرئيسية" : en ? "Home" : "Accueil"}</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">{library}</span>
            </nav>
            <h1>{library}</h1>
            <p>{ar
              ? "أدلة وشبكات تقييم وأدوات عمل لمرافقة التلاميذ وتكييف الممارسات داخل القسم."
              : en
                ? "Practical guides, assessment rubrics and tools for inclusive classrooms."
                : "Guides pratiques, grilles d’évaluation et outils pour accompagner les élèves et adapter les pratiques en classe."}</p>
          </div>
          <div className="anei-library-photo">
            <Image src="/media/home-photography/library.webp" alt="" fill sizes="(min-width: 75rem) 390px, (min-width: 48rem) 33vw, 100vw" />
          </div>
        </div>
      </header>
      <div className="anei-library-shell anei-library-body">
        <ResourceCatalog
          locale={locale}
          resources={items}
          capabilities={getPaymentCapabilities()}
          types={data.types}
          filters={filters}
          page={data.page}
          totalPages={data.totalPages}
          total={data.total}
        />
      </div>
    </div>
  );
}
