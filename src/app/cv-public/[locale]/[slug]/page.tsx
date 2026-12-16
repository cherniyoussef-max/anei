import { cache } from "react";
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { env } from "@/server/env";
import { resolvePublicCvBySlug } from "@/server/public-cv/service";
import { PublicCvDocument } from "@/components/public-cv/PublicCvDocument";
import { PublicCvPrintButton } from "@/components/public-cv/PublicCvPrintButton";
import "@/components/public-cv/public-cv.css";

export const dynamic = "force-dynamic";

const getResolvedPublicCv = cache((slug: string) => resolvePublicCvBySlug(slug));

function truncateDescription(text: string, max = 155): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trim()}…`;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isLocale(locale)) {
    notFound();
  }

  const ar = locale === "ar";
  const resolved = await getResolvedPublicCv(slug);
  if (resolved.kind === "not_found") {
    notFound();
  }
  if (resolved.kind === "redirect") {
    permanentRedirect(`/${locale}/cv/${resolved.targetSlug}`);
  }

  const { cv } = resolved;
  const headline = ar ? cv.headlineAr || cv.headlineFr : cv.headlineFr || cv.headlineAr;
  const about = ar ? cv.aboutAr || cv.aboutFr : cv.aboutFr || cv.aboutAr;
  const title = headline ? `${cv.displayName} — ${headline} | ANEI` : `${cv.displayName} | ANEI`;
  const description = about
    ? truncateDescription(about)
    : ar
      ? `السيرة المهنية والشهادات المعتمدة لدى ANEI لـ ${cv.displayName}.`
      : `Profil professionnel et certificats vérifiés ANEI de ${cv.displayName}.`;
  const canonicalUrl = `${env.APP_URL.replace(/\/$/, "")}/${locale}/cv/${cv.slug}`;

  return {
    title,
    description,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title,
      description,
      type: "profile",
      url: canonicalUrl,
      locale: ar ? "ar_TN" : locale === "en" ? "en_US" : "fr_TN",
      ...(cv.photoUrl ? { images: [{ url: cv.photoUrl, alt: cv.displayName }] } : {}),
    },
    robots: cv.indexingEnabled
      ? { index: true, follow: true }
      : { index: false, follow: false },
  };
}

export default async function PublicCvPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();

  const resolved = await getResolvedPublicCv(slug);
  if (resolved.kind === "not_found") {
    notFound();
  }
  if (resolved.kind === "redirect") {
    permanentRedirect(`/${locale}/cv/${resolved.targetSlug}`);
  }

  const ar = locale === "ar";

  return (
    <div className="public-cv-shell py-8 px-4 sm:py-12 sm:px-6" dir={ar ? "rtl" : "ltr"}>
      <div className="public-cv-container mx-auto max-w-4xl">
        <PublicCvDocument
          locale={locale}
          cv={resolved.cv}
          actionSlot={
            <PublicCvPrintButton
              label={ar ? "طباعة / حفظ PDF" : "Imprimer / PDF"}
            />
          }
        />
      </div>
    </div>
  );
}
