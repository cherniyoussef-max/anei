import Link from "next/link";
import { ArrowRight, BookOpen, MapPin, Search, SlidersHorizontal, Video } from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";
import type { Locale } from "@/types";
import { Pagination } from "@/components/ui/Pagination";
import { SPECIALIST_CATEGORY_LIST, getSpecialistCategoryMeta } from "@/lib/specialist-categories";
import { SPECIALIST_EXAMPLES } from "@/lib/specialist-examples";

export type SpecialistProfileItem = {
  id: string;
  displayName: string;
  slug: string | null;
  category: string | null;
  cityFr: string;
  cityAr: string;
  specialtyFr: string;
  specialtyAr: string;
  certified: boolean;
};

export function SpecialistFilter({
  locale, profiles, governorates, filters, page, total, totalPages,
}: {
  locale: Locale;
  profiles: SpecialistProfileItem[];
  governorates: Array<{ fr: string; ar: string }>;
  filters: Record<string, string | undefined>;
  page: number;
  total: number;
  totalPages: number;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const path = `/${locale}/specialistes`;
  const filterCount = Object.entries(filters).filter(([key, value]) => key !== "q" && value).length;
  const active = Boolean(filters.q || filterCount);
  const cityQuery = filters.city?.trim().toLocaleLowerCase();
  const examples = filters.certified || page !== 1 ? [] : SPECIALIST_EXAMPLES.filter((example) => {
    const category = getSpecialistCategoryMeta(example.category);
    const text = [...Object.values(example.title), ...Object.values(example.description),
      ...Object.values(example.governorate), category.labelFr, category.labelAr, category.badgeFr, category.badgeAr].join(" ").toLocaleLowerCase();
    return (!filters.category || filters.category === example.category)
      && (!filters.governorate || Object.values(example.governorate).includes(filters.governorate))
      && (!cityQuery || Object.values(example.governorate).some(city => city.toLocaleLowerCase().includes(cityQuery)))
      && (!filters.mode || example.modes.some(mode => mode === filters.mode))
      && (!filters.q || text.includes(filters.q.trim().toLocaleLowerCase()));
  });
  const regions = [...new Map([...governorates, ...SPECIALIST_EXAMPLES.map(example => example.governorate)]
    .map(region => [region.fr, region])).values()];

  function categoryHref(category?: string) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...filters, category })) if (value) query.set(key, value);
    return query.size ? `${path}?${query}` : path;
  }

  return (
    <>
      <form method="get" role="search" className="anei-avs-search" aria-label={ar ? "البحث عن أخصائي" : en ? "Search specialists" : "Rechercher un spécialiste"}>
        {filters.city && <input type="hidden" name="city" value={filters.city} />}
        <div className="anei-avs-search-field">
          <label className="sr-only" htmlFor="specialist-search">{ar ? "الاسم أو التخصص أو المدينة" : en ? "Name, specialty or city" : "Nom, discipline ou ville"}</label>
          <Search size={20} aria-hidden="true" />
          <input type="search" id="specialist-search" name="q" defaultValue={filters.q} maxLength={100} placeholder={ar ? "الاسم أو التخصص أو المدينة…" : en ? "Name, specialty or city…" : "Nom, discipline ou ville…"} />
          <button type="submit" className="anei-avs-primary">{ar ? "بحث" : en ? "Search" : "Rechercher"}</button>
        </div>
        <details className="anei-avs-filters">
          <summary><SlidersHorizontal size={18} aria-hidden="true" />{ar ? "خيارات التصفية" : en ? "Filters" : "Filtres"}{filterCount > 0 && <span className="anei-avs-filter-count">{filterCount}</span>}</summary>
          <div className="anei-avs-filter-panel">
            <div>
              <label htmlFor="specialist-category">{ar ? "التخصص" : en ? "Discipline" : "Discipline"}</label>
              <select id="specialist-category" name="category" defaultValue={filters.category ?? ""}>
                <option value="">{ar ? "جميع التخصصات" : en ? "All disciplines" : "Toutes les disciplines"}</option>
                {SPECIALIST_CATEGORY_LIST.map(category => <option key={category.key} value={category.key}>{ar ? category.badgeAr : category.badgeFr}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="specialist-region">{ar ? "الولاية" : en ? "Governorate" : "Gouvernorat"}</label>
              <select id="specialist-region" name="governorate" defaultValue={filters.governorate ?? ""}>
                <option value="">{ar ? "كل الولايات" : en ? "All governorates" : "Tous les gouvernorats"}</option>
                {regions.map(region => <option key={region.fr} value={region.fr}>{ar ? region.ar : region.fr}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="specialist-mode">{ar ? "صيغة اللقاء" : en ? "Appointment format" : "Format du rendez-vous"}</label>
              <select id="specialist-mode" name="mode" defaultValue={filters.mode ?? ""}>
                <option value="">{ar ? "كل الصيغ" : en ? "All formats" : "Tous les formats"}</option>
                <option value="IN_PERSON">{ar ? "في العيادة" : en ? "In person" : "En cabinet"}</option>
                <option value="ONLINE_VISIO">{ar ? "عن بعد" : en ? "Online" : "En ligne"}</option>
              </select>
            </div>
            <label className="anei-avs-certified-filter"><input type="checkbox" name="certified" value="true" defaultChecked={filters.certified === "true"} />{ar ? "المعتمدون فقط" : en ? "Certified only" : "Certifiés uniquement"}</label>
            <button type="submit" className="anei-avs-primary">{ar ? "تطبيق الفلاتر" : en ? "Apply filters" : "Appliquer les filtres"}</button>
          </div>
        </details>
      </form>

      <nav className="anei-avs-topics" aria-label={ar ? "التخصصات" : en ? "Disciplines" : "Disciplines"}>
        <Link href={categoryHref()} aria-current={!filters.category ? "true" : undefined}>{ar ? "الكل" : en ? "All" : "Toutes"}</Link>
        {SPECIALIST_CATEGORY_LIST.map(category => (
          <Link key={category.key} href={categoryHref(category.key)} aria-current={filters.category === category.key ? "true" : undefined}>{ar ? category.badgeAr : category.badgeFr}</Link>
        ))}
      </nav>

      <section aria-labelledby="specialist-results-title">
        <div className="anei-avs-results">
          <h2 id="specialist-results-title">{ar ? `الأخصائيون المنشورون (${total})` : en ? `Published specialists (${total})` : `Spécialistes publiés (${total})`}</h2>
          {active && <Link href={path}>{ar ? "إعادة الضبط" : en ? "Reset" : "Réinitialiser"}</Link>}
        </div>
        {profiles.length > 0 ? (
          <div className="anei-avs-cards">
            {profiles.map(profile => {
              const category = getSpecialistCategoryMeta(profile.category);
              return (
                <article className="avs-card anei-avs-card" key={profile.id}>
                  <span className="anei-specialist-type">{ar ? category.badgeAr : category.badgeFr}</span>
                  <h3><bdi>{profile.displayName}</bdi></h3>
                  <p>{ar ? profile.specialtyAr : profile.specialtyFr}</p>
                  <div className="anei-avs-card-meta">
                    <span><MapPin size={16} aria-hidden="true" />{ar ? profile.cityAr : profile.cityFr}</span>
                    {profile.certified && <span className="anei-avs-cert">{ar ? "معتمد ANEI" : "Certifié ANEI"}</span>}
                  </div>
                  <Link className="anei-avs-card-link" href={`${path}/${profile.slug || profile.id}`}>{ar ? "عرض الملف" : en ? "View profile" : "Consulter le profil"}<DirectionalIcon icon={ArrowRight} size={17} /></Link>
                </article>
              );
            })}
          </div>
        ) : (
          <p className="anei-specialist-note">{active ? ar ? "لا توجد ملفات منشورة تطابق البحث." : en ? "No published profiles match these filters." : "Aucun profil publié ne correspond à ces critères." : ar ? "لا توجد ملفات منشورة حاليًا." : en ? "There are no published profiles yet." : "Aucun profil n’est publié pour le moment."}</p>
        )}
        <Pagination locale={locale} basePath={path} page={page} totalPages={totalPages} params={filters} />
      </section>

      {examples.length > 0 && (
        <section className="anei-specialist-examples" aria-labelledby="specialist-examples-title">
          <h2 id="specialist-examples-title">{ar ? "أمثلة على الاستشارات" : en ? "Example consultations" : "Exemples de consultations"}</h2>
          <p>{ar ? "سيناريوهات خيالية للتعرّف على الاختصاصات وتجربة خطوات الموعد." : en ? "Fictional scenarios to explore the disciplines and try the appointment flow." : "Des scénarios fictifs pour découvrir les disciplines et essayer la prise de rendez-vous."}</p>
          <div className="anei-specialist-example-grid">
            {examples.map(example => {
              const category = getSpecialistCategoryMeta(example.category);
              return (
                <article className="avs-card anei-avs-card anei-specialist-example" key={example.slug}>
                  <div className="anei-avs-card-identity">
                    <span className="anei-avs-avatar"><BookOpen size={21} aria-hidden="true" /></span>
                    <div><span className="anei-specialist-type">{ar ? category.badgeAr : category.badgeFr}</span><h3>{example.title[locale]}</h3></div>
                  </div>
                  <p>{example.description[locale]}</p>
                  <div className="anei-avs-card-meta">
                    <span><MapPin size={16} aria-hidden="true" />{ar ? example.governorate.ar : example.governorate.fr}</span>
                    {example.modes.some(mode => mode === "ONLINE_VISIO") && <span><Video size={16} aria-hidden="true" />{ar ? "في العيادة أو عن بعد" : en ? "In person or online" : "En cabinet ou en ligne"}</span>}
                  </div>
                  <Link className="anei-avs-card-link" href={`${path}/${example.slug}`}>{ar ? "جرّب المثال" : en ? "Try this example" : "Essayer cet exemple"}<DirectionalIcon icon={ArrowRight} size={17} /></Link>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}
