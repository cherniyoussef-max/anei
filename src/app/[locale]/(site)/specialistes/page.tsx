import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { isLocale } from "@/lib/i18n";
import "../avs/avs.css";
import "./specialistes.css";
import { PageHero } from "@/components/ui/PageHero";
import { SpecialistFilter, type SpecialistProfileItem } from "@/components/interactive/SpecialistFilter";
import { searchVisibleSpecialists } from "@/server/queries/catalog";
import { publicDataOr } from "@/server/queries/public-fallback";

type SearchParams = Record<string, string | string[] | undefined>;
function one(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}
function pageNumber(value?: string) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1;
}

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const ar = locale === "ar";
  return {
    title: ar
      ? "دليل الأخصائيين في التربية الدامجة | ANEI"
      : "Annuaire des Spécialistes du Développement et du Soutien Scolaire | ANEI",
    description: ar
      ? "ابحث حسب الاختصاص أو الولاية، وتعرّف على مسار حجز الاستشارة."
      : "Consultez l'annuaire ANEI d’orthophonistes, psychologues, psychomotriciens et ergothérapeutes en Tunisie.",
  };
}

export default async function SpecialistesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";

  const raw = await searchParams;
  const rawMode = one(raw.mode);
  const mode: "IN_PERSON" | "ONLINE_VISIO" | undefined = rawMode === "IN_PERSON" || rawMode === "ONLINE_VISIO" ? rawMode : undefined;
  const filters = {
    q: one(raw.q)?.slice(0, 100),
    category: one(raw.category)?.slice(0, 100),
    governorate: one(raw.governorate)?.slice(0, 100),
    city: one(raw.city)?.slice(0, 100),
    certified: one(raw.certified) === "true" ? "true" : undefined,
    mode,
  };
  const page = pageNumber(one(raw.page));

  const data = await publicDataOr(
    "specialists",
    () =>
      searchVisibleSpecialists({
        q: filters.q,
        category: filters.category,
        governorate: filters.governorate,
        city: filters.city,
        certified: Boolean(filters.certified),
        mode: filters.mode,
        page,
        pageSize: 12,
      }),
    {
      items: [],
      total: 0,
      page,
      pageSize: 12,
      totalPages: 1,
      governorates: [],
    },
  );

  const profiles: SpecialistProfileItem[] = data.items.map((item) => ({
    id: item.id,
    displayName: item.displayName,
    slug: item.slug,
    category: item.category,
    cityFr: item.cityFr,
    cityAr: item.cityAr,
    specialtyFr: item.specialtyFr,
    specialtyAr: item.specialtyAr,
    certified: item.certified && item.verificationStatus === "CERTIFIED_ACTIVE",
    hasBookableSlots: item.hasBookableSlots,
  }));

  const breadcrumbs = [
    { label: ar ? "الرئيسية" : locale === "en" ? "Home" : "Accueil", href: `/${locale}` },
    { label: ar ? "الأخصائيون" : locale === "en" ? "Specialists" : "Spécialistes" },
  ];

  return (
    <div className="min-h-screen">
      <PageHero
        breadcrumbLabel={ar ? "مسار التنقل" : "Fil d’Ariane"}
        breadcrumbs={breadcrumbs}
        eyebrow={ar ? "الشبكة الوطنية للأخصائيين" : "Réseau National des Praticiens"}
        title={
          ar
            ? "دليل الأخصائيين في التربية الدامجة وتأهيل الطفل"
            : "Trouvez le bon spécialiste pour votre enfant"
        }
        description={
          ar
            ? "ابحث حسب الاختصاص أو الولاية، واحجز موعد استشارة في العيادة أو عن بعد."
            : "Filtrez par discipline, gouvernorat ou format de consultation pour trouver un praticien vérifié."
        }
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10">
        <SpecialistFilter
          locale={locale}
          profiles={profiles}
          filters={filters}
          page={data.page}
          total={data.total}
          totalPages={data.totalPages}
          governorates={data.governorates}
        />
      </div>
    </div>
  );
}
