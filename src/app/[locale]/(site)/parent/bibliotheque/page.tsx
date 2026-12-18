import { notFound } from "next/navigation";
import {
  BookOpen,
  Download,
  Search,
  CheckCircle2,
  FileText,
} from "lucide-react";
import { isLocale, formatMillimes } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { searchPublishedResources, type ResourceSearchInput } from "@/server/queries/catalog";
import { getLearnerResourcesPage } from "@/server/queries/account";
import { getPaymentCapabilities } from "@/server/payments";
import { CheckoutButton } from "@/components/commerce/CheckoutButton";
import { PageHeader } from "@/components/shell/PageHeader";
import { SpaceStatRow } from "@/components/spaces/SpaceStatRow";
import { SegmentedFilter } from "@/components/spaces/SegmentedFilter";
import { EmptyState } from "@/components/ui/EmptyState";
import { ResourceTypeCover } from "@/components/resources/ResourceTypeCover";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
function one(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

const TYPE_LABEL: Record<string, { fr: string; ar: string }> = {
  guide: { fr: "Guide pratique", ar: "دليل عملي" },
  sheet: { fr: "Fiche d'activité / Grille", ar: "بطاقة نشاط / شبكة" },
  tool: { fr: "Boîte à outils", ar: "حقيبة أدوات" },
  manual: { fr: "Manuel professionnel", ar: "دليل مهني" },
  PDF: { fr: "Document PDF", ar: "ملف PDF" },
};

export default async function ParentBibliothequePage({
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
  const tab = one(raw.tab) === "mes-achats" ? "mes-achats" : "catalogue";
  const q = one(raw.q)?.trim().toLowerCase() || "";
  const selectedType = one(raw.type)?.trim() || "";

  const filters: Omit<ResourceSearchInput, "page" | "pageSize"> = {
    q: q || undefined,
    type: selectedType || undefined,
    sort: "newest",
  };

  const catalogData = await searchPublishedResources({ ...filters, page: 1, pageSize: 36 });
  const purchasedRows = await getLearnerResourcesPage(session.user.id);
  const purchasedIds = new Set(purchasedRows.map((r) => r.resource.id));
  const capabilities = getPaymentCapabilities();

  const displayedResources =
    tab === "mes-achats"
      ? catalogData.items.filter((r) => purchasedIds.has(r.id))
      : catalogData.items;

  const tabItems = [
    {
      key: "catalogue",
      label: ar ? "جميع الموارد" : "Toutes les ressources",
      count: catalogData.total,
      href: `/${locale}/parent/bibliotheque?tab=catalogue${q ? `&q=${encodeURIComponent(q)}` : ""}`,
    },
    {
      key: "mes-achats",
      label: ar ? "مواردي" : "Mes ressources",
      count: purchasedRows.length,
      href: `/${locale}/parent/bibliotheque?tab=mes-achats`,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "مساحة الوالدين · المكتبة الرقمية" : "Espace Famille · Librairie"}
        title={ar ? "المكتبة التربوية والموارد التطبيقية" : "Bibliothèque & Ressources pour parents"}
        description={
          ar
            ? "حمّل أدلة عملية، بطاقات أنشطة ملائمة، وأدوات تواصل مصممة لدعم طفلك ومساعدته في تخطي الصعوبات المدرسية."
            : "Guides pratiques, fiches d'activités adaptées et supports de communication pour accompagner le quotidien scolaire et familial de votre enfant."
        }
        secondaryAction={{
          label: ar ? "المكتبة العامة للمنصة" : "Bibliothèque publique",
          href: `/${locale}/bibliotheque`,
        }}
      />

      <SpaceStatRow
        stats={
          purchasedRows.length > 0
            ? [
                {
                  key: "purchased",
                  icon: Download,
                  label: ar ? "مواردي المشتراة" : "Mes ressources achetées",
                  value: purchasedRows.length,
                },
                {
                  key: "resources",
                  icon: BookOpen,
                  label: ar ? "الموارد المتاحة" : "Ressources disponibles",
                  value: catalogData.total,
                },
              ]
            : []
        }
        emptyHint={{
          text: ar
            ? "اختر دليلاً أو بطاقة تطبيقية أدناه لإثراء مرافقة طفلك."
            : "Sélectionnez un guide ou une fiche ci-dessous pour accompagner le quotidien de votre enfant.",
        }}
      />

      {/* Search & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#DFE5EE] pb-4">
        <SegmentedFilter
          items={tabItems}
          activeKey={tab}
          ariaLabel={ar ? "تصفية الموارد" : "Filtrer les ressources"}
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
            aria-label={ar ? "بحث في الموارد والأدلة" : "Rechercher une ressource"}
            placeholder={ar ? "بحث في الموارد والأدلة..." : "Rechercher une ressource..."}
            className="w-full min-h-[44px] rounded-[8px] border border-[#DFE5EE] bg-white py-2 ps-10 pe-3 text-sm text-[#0B172A] placeholder:text-[#68758A] focus:border-[#2559D6] focus:outline-none focus:ring-2 focus:ring-[#2559D6]/15"
          />
        </form>
      </div>

      {/* Resources Catalog Grid */}
      {displayedResources.length === 0 ? (
        <EmptyState
          locale={locale}
          icon={BookOpen}
          title={
            tab === "mes-achats"
              ? ar
                ? "لم تقم بشراء أو تحميل موارد بعد"
                : "Vous n'avez acheté aucune ressource pour le moment"
              : ar
                ? "لا توجد موارد مطابقة لبحثك"
                : "Aucune ressource ne correspond à votre recherche"
          }
          description={
            tab === "mes-achats"
              ? ar
                ? "تصفح المكتبة لاقتناء أدلة ومطبوعات موجهة لمرافقة طفلك."
                : "Consultez le catalogue pour acquérir des outils d'accompagnement utiles."
              : ar
                ? "جرب البحث بكلمات أخرى أو تصفح كل الموارد."
                : "Essayez avec d'autres mots-clés."
          }
          action={
            tab === "mes-achats"
              ? {
                  label: ar ? "استكشاف المكتبة التربوية" : "Explorer la bibliothèque",
                  href: `/${locale}/parent/bibliotheque?tab=catalogue`,
                }
              : {
                  label: ar ? "إعادة ضبط البحث" : "Réinitialiser",
                  href: `/${locale}/parent/bibliotheque`,
                }
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {displayedResources.map((resource) => {
            const isPurchased = purchasedIds.has(resource.id);
            const title = ar ? resource.titleAr : resource.titleFr;
            const description = ar ? resource.descriptionAr : resource.descriptionFr;
            const typeInfo = TYPE_LABEL[resource.type] ?? {
              fr: resource.type,
              ar: resource.type,
            };

            return (
              <div
                key={resource.id}
                className="flex flex-col justify-between rounded-[12px] border border-[#DFE5EE] bg-white p-5 hover:border-[#2559D6]/40 transition-colors"
              >
                <div>
                  <div className="mb-3">
                    <ResourceTypeCover
                      type={resource.type}
                      label={ar ? typeInfo.ar : typeInfo.fr}
                      variant="inline"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <span className="rounded-md bg-[#EEF4FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#2559D6]">
                      {ar ? typeInfo.ar : typeInfo.fr}
                    </span>
                    {isPurchased ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#14765A] border border-[#A7F3D0]">
                        <CheckCircle2 size={11} aria-hidden="true" />
                        {ar ? "مقتنى" : "Débloqué"}
                      </span>
                    ) : (
                      <span className="rounded-full bg-[#F6F8FB] px-2.5 py-0.5 text-[11px] font-bold text-[#0B172A] tabular-nums" dir="ltr">
                        {formatMillimes(resource.priceMillimes, locale)}
                      </span>
                    )}
                  </div>

                  <h3 className="text-sm font-semibold text-[#0B172A] line-clamp-2 leading-snug">
                    {title}
                  </h3>

                  <p className="mt-2 text-xs text-[#68758A] line-clamp-3 leading-relaxed">
                    {description}
                  </p>

                  <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[#DFE5EE] pt-3 text-xs text-[#68758A]">
                    <span className="inline-flex items-center gap-1">
                      <FileText size={12} className="text-[#2559D6]" aria-hidden="true" />
                      <span>{resource.audienceAr && ar ? resource.audienceAr : resource.audienceFr}</span>
                    </span>
                  </div>
                </div>

                <div className="mt-5 border-t border-[#DFE5EE] pt-4">
                  {isPurchased ? (
                    <a
                      href={`/api/resources/${resource.id}/download`}
                      download
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] bg-[#2559D6] py-2.5 text-sm font-semibold text-white hover:bg-[#1745B8] active:scale-[0.97] transition-all duration-150"
                    >
                      <Download size={14} aria-hidden="true" />
                      <span>{ar ? "تحميل المورد (PDF)" : "Télécharger le document"}</span>
                    </a>
                  ) : (
                    <CheckoutButton
                      itemType="resource"
                      itemId={resource.id}
                      locale={locale}
                      capabilities={capabilities}
                      label={
                        resource.priceMillimes === 0
                          ? ar
                            ? "تحميل مجاني"
                            : "Télécharger gratuitement"
                          : ar
                            ? `شراء المورد (${formatMillimes(resource.priceMillimes, locale)})`
                            : `Acheter la ressource (${formatMillimes(resource.priceMillimes, locale)})`
                      }
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
