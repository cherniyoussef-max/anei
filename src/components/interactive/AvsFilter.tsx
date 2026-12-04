import Link from "next/link";
import { Award, ChevronDown, Clock3, MapPin, Search, SlidersHorizontal } from "lucide-react";
import type { Locale } from "@/types";
import { Icon } from "@/components/ui/Icon";
import { Pagination } from "@/components/ui/Pagination";
import { EmptyState } from "@/components/ui/EmptyState";

export type AvsDirectoryProfile = {
  id: string;
  name: string;
  slug?: string | null;
  city: string;
  specialty: string;
  availability: string;
  certified: boolean;
  initials: string;
  experienceYears?: number;
  interventionDomains?: string[];
  bio?: string;
};

export type AvsFilterProps = {
  locale: Locale;
  profiles: AvsDirectoryProfile[];
  governorates: Array<{ fr: string; ar: string }>;
  specialties: Array<{ fr: string; ar: string }>;
  filters: {
    q?: string;
    city?: string;
    governorate?: string;
    specialty?: string;
    availability?: string;
    certified?: string;
  };
  page: number;
  totalPages: number;
  total: number;
};

export function AvsFilter({
  locale, profiles, governorates, specialties, filters, page, totalPages, total,
}: AvsFilterProps) {
  const ar = locale === "ar";
  const en = locale === "en";
  const basePath = `/${locale}/avs`;
  const filterCount = Object.values(filters).filter(Boolean).length - Number(Boolean(filters.q));
  const popularSpecialties = [
    { key: "TSA", label: ar ? "طيف التوحد (TSA)" : en ? "Autism (TSA)" : "Autisme (TSA)" },
    { key: "DYS", label: ar ? "اضطرابات التعلم (DYS)" : en ? "Learning differences (DYS)" : "Troubles DYS" },
    { key: "TDAH", label: ar ? "تشتت الانتباه (TDAH)" : "TDAH" },
    { key: "Trisomie", label: ar ? "متلازمة داون" : en ? "Down syndrome" : "Trisomie 21" },
    { key: "Moteur", label: ar ? "إعاقة حركية" : en ? "Motor needs" : "Handicap moteur" },
    { key: "Sensoriel", label: ar ? "اضطرابات حسية" : en ? "Sensory needs" : "Besoins sensoriels" },
  ];

  function specialtyHref(key: string) {
    const query = new URLSearchParams();
    Object.entries(filters).forEach(([name, value]) => {
      if (name !== "specialty" && value) query.set(name, value);
    });
    if (filters.specialty !== key) query.set("specialty", key);
    return query.size ? `${basePath}?${query}` : basePath;
  }

  return (
    <div className="anei-avs-directory">
      <form method="get" role="search" className="anei-avs-search" aria-label={ar ? "البحث في دليل المرافقين" : en ? "Search the AVS directory" : "Rechercher dans l’annuaire AVS"}>
        {filters.city && <input type="hidden" name="city" value={filters.city} />}
        {filters.availability && <input type="hidden" name="availability" value={filters.availability} />}
        <div className="anei-avs-search-field">
          <label className="sr-only" htmlFor="avs-search-input">{ar ? "الاسم أو الاختصاص" : en ? "Name or specialty" : "Nom ou spécialité"}</label>
          <Search size={20} aria-hidden="true" />
          <input key={filters.q ?? ""} id="avs-search-input" name="q" type="search" maxLength={100} defaultValue={filters.q} placeholder={ar ? "الاسم أو الاختصاص…" : en ? "Name or specialty…" : "Nom ou spécialité…"} />
          <button className="anei-avs-primary" type="submit">{ar ? "بحث" : en ? "Search" : "Rechercher"}</button>
        </div>
        <details className="anei-avs-filters" key={JSON.stringify(filters)}>
          <summary>
            <SlidersHorizontal size={18} aria-hidden="true" />
            {ar ? "خيارات التصفية" : en ? "Filters" : "Filtres"}
            {filterCount > 0 && <span className="anei-avs-filter-count">{filterCount}</span>}
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="anei-avs-filter-panel">
            <div>
              <label htmlFor="avs-specialty-select">{ar ? "الاختصاص" : en ? "Specialty" : "Spécialité"}</label>
              <select id="avs-specialty-select" name="specialty" defaultValue={filters.specialty ?? ""}>
                <option value="">{ar ? "كل الاختصاصات" : en ? "All specialties" : "Toutes les spécialités"}</option>
                {popularSpecialties.map(({ key, label }) => <option value={key} key={key}>{label}</option>)}
                {specialties.map((item) => <option value={ar ? item.ar : item.fr} key={item.fr}>{ar ? item.ar : item.fr}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="avs-gov-select">{ar ? "الولاية" : en ? "Governorate" : "Gouvernorat"}</label>
              <select id="avs-gov-select" name="governorate" defaultValue={filters.governorate ?? ""}>
                <option value="">{ar ? "كامل الجمهورية" : en ? "All Tunisia" : "Toute la Tunisie"}</option>
                {governorates.map((item) => <option value={ar ? item.ar : item.fr} key={item.fr}>{ar ? item.ar : item.fr}</option>)}
              </select>
            </div>
            <label className="anei-avs-certified-filter">
              <input type="checkbox" name="certified" value="true" defaultChecked={filters.certified === "true"} />
              {ar ? "المعتمدون من ANEI فقط" : en ? "ANEI certified only" : "Certifiés ANEI uniquement"}
            </label>
            <button className="anei-avs-primary" type="submit">{ar ? "تطبيق الفلاتر" : en ? "Apply filters" : "Appliquer les filtres"}</button>
          </div>
        </details>
      </form>
      <nav className="anei-avs-topics" aria-label={ar ? "اختصاصات شائعة" : en ? "Popular specialties" : "Besoins fréquents"}>
        {popularSpecialties.slice(0, 5).map(({ key, label }) => (
          <Link key={key} href={specialtyHref(key)} aria-current={filters.specialty === key ? "true" : undefined}>{label}</Link>
        ))}
      </nav>

      <section aria-labelledby="anei-avs-results">
        <div className="anei-avs-results">
          <h2 id="anei-avs-results">{ar ? `ملفات المرافقين المدرسيين (${total})` : en ? `${total} AVS profile${total === 1 ? "" : "s"}` : `${total} profil${total === 1 ? "" : "s"} d’accompagnants (AVS)`}</h2>
          {(filters.q || filterCount > 0) && <Link href={basePath}>{ar ? "إعادة الضبط" : en ? "Clear search" : "Réinitialiser"}</Link>}
        </div>
        {profiles.length > 0 ? (
          <div className="anei-avs-cards">
            {profiles.map((profile) => {
              const href = `${basePath}/${profile.slug || profile.id}`;
              const domains = [...new Set(profile.interventionDomains ?? [])].slice(0, 3);
              return (
                <article className="avs-card anei-avs-card" key={profile.id}>
                  <div className="anei-avs-card-identity">
                    <span className="anei-avs-avatar" aria-hidden="true">{profile.initials}</span>
                    <div>
                      <h3><Link className="avs-card-name" href={href}><bdi>{profile.name}</bdi></Link></h3>
                      <p>{profile.specialty}</p>
                    </div>
                  </div>
                  <div className="anei-avs-card-meta">
                    {profile.city && <span><MapPin size={16} aria-hidden="true" />{profile.city}</span>}
                    {profile.availability && <span><Clock3 size={16} aria-hidden="true" />{profile.availability}</span>}
                    {(profile.experienceYears ?? 0) > 0 && <span>{profile.experienceYears} {ar ? "سنوات خبرة" : en ? "years of experience" : "ans d’expérience"}</span>}
                    {profile.certified && <span className="anei-avs-cert"><Award size={16} aria-hidden="true" />{ar ? "معتمد ANEI" : en ? "ANEI certified" : "Certifié ANEI"}</span>}
                  </div>
                  {domains.length > 0 && <ul className="anei-avs-domains">{domains.map((domain) => <li key={domain}>{domain}</li>)}</ul>}
                  {profile.bio && <p className="anei-avs-bio">{profile.bio}</p>}
                  <Link href={href} className="anei-avs-card-link">
                    {ar ? "عرض الملف وحجز موعد" : en ? "View profile and book" : "Consulter le profil & réserver"}
                    <Icon name="arrow" size={16} className="directional-icon" aria-hidden="true" />
                  </Link>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            locale={locale}
            icon="search"
            title={ar ? "لا توجد ملفات مطابقة" : en ? "No matching profiles" : "Aucun accompagnant ne correspond à ces critères"}
            description={ar ? "جرّب كلمة أخرى أو وسّع نطاق البحث." : en ? "Try another keyword or broaden your search." : "Essayez un autre mot-clé ou élargissez votre recherche."}
            action={filters.q || filterCount ? { href: basePath, label: ar ? "عرض كل المرافقين" : en ? "View all AVS profiles" : "Voir tous les accompagnants" } : undefined}
          />
        )}
      </section>
      <Pagination locale={locale} basePath={basePath} page={page} totalPages={totalPages} params={filters} />
    </div>
  );
}
