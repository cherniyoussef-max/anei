import { notFound } from "next/navigation";
import { BookOpen, Download, Search } from "lucide-react";
import { formatDate, isLocale } from "@/lib/i18n";
import type { Locale } from "@/types";
import { requireLearnerSpaceAccess } from "@/server/auth/session";
import { getLearnerResourcesPage } from "@/server/queries/account";
import { PageHeader } from "@/components/shell/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { ResourceTypeCover } from "@/components/resources/ResourceTypeCover";

export const dynamic = "force-dynamic";

function localizeResourceType(raw: string, locale: Locale): string {
  const ar = locale === "ar";
  const key = raw.trim().toUpperCase();
  const map: Record<string, { fr: string; ar: string }> = {
    PDF: { fr: "Document PDF", ar: "ملف PDF" },
    GUIDE: { fr: "Guide pratique", ar: "دليل عملي" },
    CHECKLIST: { fr: "Grille d’observation", ar: "قائمة تحقق" },
    TOOLKIT: { fr: "Boîte à outils", ar: "مجموعة أدوات" },
    VIDEO: { fr: "Ressource vidéo", ar: "مورد فيديو" },
    AUDIO: { fr: "Ressource audio", ar: "مورد صوتي" },
    TEMPLATE: { fr: "Modèle", ar: "نموذج جاهز" },
  };
  return map[key] ? (ar ? map[key].ar : map[key].fr) : raw;
}

export default async function LearnerResourcesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string; type?: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireLearnerSpaceAccess(locale, { targetPath: `/${locale}/dashboard/ressources` });
  const ar = locale === "ar";
  const input = await searchParams;
  const q = input.q?.trim().slice(0, 80).toLocaleLowerCase(locale) ?? "";
  const type = input.type?.trim().slice(0, 40) ?? "";
  const rows = await getLearnerResourcesPage(session.user.id);
  const types = [...new Set(rows.map(({ resource }) => resource.type))];
  const visible = rows.filter(
    ({ resource }) =>
      (!q ||
        `${resource.titleFr} ${resource.titleAr} ${resource.descriptionFr} ${resource.descriptionAr}`
          .toLocaleLowerCase(locale)
          .includes(q)) &&
      (!type || resource.type === type)
  );

  return (
    <div className="learner-page space-y-5">
      <PageHeader
        locale={locale}
        title={ar ? "مواردي" : "Mes ressources"}
        description={
          ar
            ? "ابحث في الوثائق والأدوات التي يتيحها لك حسابك."
            : "Retrouvez les documents et outils auxquels votre compte donne accès."
        }
        secondaryAction={{
          label: ar ? "عرض المكتبة" : "Voir la bibliothèque",
          href: `/${locale}/bibliotheque`,
        }}
      />

      {rows.length ? (
        <>
          <form className="learner-filter-bar" method="get">
            <label>
              <span>{ar ? "البحث" : "Rechercher"}</span>
              <input
                name="q"
                defaultValue={input.q ?? ""}
                maxLength={80}
                placeholder={ar ? "عنوان المورد" : "Titre de la ressource"}
              />
            </label>
            <label>
              <span>{ar ? "النوع" : "Type"}</span>
              <select name="type" defaultValue={type}>
                <option value="">{ar ? "كل الأنواع" : "Tous les types"}</option>
                {types.map((value) => (
                  <option key={value} value={value}>
                    {localizeResourceType(value, locale)}
                  </option>
                ))}
              </select>
            </label>
            <button className="student-primary-action min-h-[44px]" type="submit">
              {ar ? "تصفية" : "Filtrer"}
            </button>
          </form>

          {visible.length ? (
            <div className="learner-resource-list">
              {visible.map(({ purchase, resource }) => (
                <article key={resource.id}>
                  <span className="h-14 w-14 shrink-0 overflow-hidden" aria-hidden="true">
                    <ResourceTypeCover
                      type={resource.type}
                      label={localizeResourceType(resource.type, locale)}
                      variant="inline"
                      className="h-full !px-2 !py-1.5"
                    />
                  </span>
                  <div>
                    <span className="learner-object-meta">{localizeResourceType(resource.type, locale)}</span>
                    <h2>{ar ? resource.titleAr : resource.titleFr}</h2>
                    <p>{ar ? resource.descriptionAr : resource.descriptionFr}</p>
                    <small>
                      {ar ? "متاح منذ" : "Disponible depuis le"} {formatDate(purchase.grantedAt, locale)}
                    </small>
                  </div>
                  <a
                    className="student-secondary-action min-h-[44px]"
                    href={`/api/resources/${resource.id}/download`}
                  >
                    <Download size={17} strokeWidth={1.75} />
                    {ar ? "تحميل" : "Télécharger"}
                  </a>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState
              locale={locale}
              icon={Search}
              title={ar ? "لا توجد نتيجة" : "Aucun résultat"}
              description={ar ? "غيّر كلمات البحث أو نوع المورد." : "Modifiez la recherche ou le type de ressource."}
              action={{ href: `/${locale}/dashboard/ressources`, label: ar ? "إعادة الضبط" : "Réinitialiser" }}
            />
          )}
        </>
      ) : (
        <EmptyState
          locale={locale}
          icon={BookOpen}
          title={ar ? "لا توجد موارد بعد" : "Aucune ressource pour le moment"}
          description={
            ar
              ? "ستظهر هنا الموارد التي تشتريها أو تحصل عليها ضمن دوراتك."
              : "Les ressources achetées ou obtenues avec vos formations apparaîtront ici."
          }
          action={{ href: `/${locale}/bibliotheque`, label: ar ? "استكشف المكتبة" : "Explorer la bibliothèque" }}
        />
      )}
    </div>
  );
}
