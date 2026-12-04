import Image from "next/image";
import Link from "next/link";
import { ArrowRight, BookOpen, GraduationCap, HandHeart, Mic, School, UsersRound } from "lucide-react";
import { PrototypeHomeHero } from "@/components/sections/PrototypeHomeHero";
import type { Locale } from "@/types";
import type { listHomeNews } from "@/server/queries/news";

type NewsRow = Awaited<ReturnType<typeof listHomeNews>>[number];

const photoDirectory = "/media/home-photography";
const domainSizes = "(min-width: 1380px) 430px, (min-width: 1024px) 32vw, (min-width: 640px) 48vw, 30vw";
const newsSizes = "(min-width: 1024px) 300px, (min-width: 640px) 48vw, 95vw";

const domains = [
  {
    href: "formations", photo: "workshop", icon: GraduationCap,
    fr: ["Formations", "Des parcours certifiants à suivre à votre rythme."],
    ar: ["التكوين", "مسارات تكوين معتمدة يمكنك متابعتها حسب وقتك."],
    en: ["Courses", "Certificate courses you can follow at your own pace."],
  },
  {
    href: "bibliotheque", photo: "library", icon: BookOpen,
    fr: ["Librairie", "Guides, fiches et outils à utiliser en classe."],
    ar: ["المكتبة", "أدلة وبطاقات وأدوات عملية للاستخدام في القسم."],
    en: ["Library", "Practical guides and materials for the classroom."],
  },
  {
    href: "avs", photo: "support", icon: HandHeart,
    fr: ["Trouver un AVS", "Trouvez un accompagnant adapté aux besoins de votre enfant."],
    ar: ["المرافقون المدرسيون", "ابحث عن مرافق يناسب احتياجات طفلك في المدرسة."],
    en: ["Find a school aide", "Find a school aide who suits your child’s needs."],
  },
  {
    href: "specialistes", photo: "tutoring", icon: UsersRound,
    fr: ["Spécialistes", "Trouvez des professionnels vérifiés près de chez vous."],
    ar: ["الأخصائيون", "تعرّف على أخصائيين موثّقين بالقرب منك."],
    en: ["Specialists", "Find verified professionals near you."],
  },
  {
    href: "contact?type=school", photo: "school", icon: School,
    fr: ["Établissements", "Des partenariats pour accompagner les écoles vers l’inclusion."],
    ar: ["المؤسسات التعليمية", "شراكات لدعم المدارس في مسار التربية الدامجة."],
    en: ["Schools", "Partnerships to help schools make education more inclusive."],
  },
  {
    href: "webinaires", photo: "online-learning", icon: Mic,
    fr: ["Webinaires", "Échangez avec nos experts et revoyez les sessions."],
    ar: ["الندوات", "ناقش الخبراء مباشرة وشاهد تسجيلات الندوات."],
    en: ["Webinars", "Talk to experts live and watch session recordings."],
  },
];

const homepageNewsPhotos: Partial<Record<string, string>> = {
  "actualite-1": "schoolwork",
  "formation-aaa": "course-notes",
  "certification-nationale-avs-2026": "certification",
  "partenariat-reseau-ecoles-pilotes": "classroom-team",
};

const categoryNewsPhotos: Partial<Record<string, string>> = {
  FORMATION: "course-notes",
  CERTIFICATION: "certification",
  PARTENARIAT: "classroom-team",
  EVENEMENT: "workshop",
};

export function AcademyHome({ locale, recentNews }: {
  locale: Locale;
  recentNews: NewsRow[];
}) {
  const ar = locale === "ar";
  const en = locale === "en";

  return (
    <div className="academy-home">
      <PrototypeHomeHero locale={locale} />
      <section className="prototype-home-project" id="projet" aria-labelledby="prototype-project-title">
        <div>
          <span className="prototype-eyebrow">{ar ? "مشروعنا" : en ? "Our work" : "Notre projet"}</span>
          <h2 id="prototype-project-title">{ar ? "ما هي الأكاديمية؟" : en ? "What is ANEI?" : "Qu’est-ce que l’ANEI ?"}</h2>
          <p>{ar
            ? "تكوّن الأكاديمية المدرسين والمرافقين المدرسيين، وتوفر موارد للأسر، وتسهّل الوصول إلى المهنيين في التربية الدامجة."
            : en
            ? "ANEI trains teachers and school aides, provides practical resources for families, and helps people find inclusive education professionals."
            : "L’ANEI forme les enseignants et les AVS, outille les familles et facilite l’accès aux professionnels de l’éducation inclusive."}</p>
          <Link href={`/${locale}/about`} className="prototype-secondary">{ar ? "المزيد عن الأكاديمية" : en ? "About ANEI" : "À propos de l’ANEI"}</Link>
        </div>
        <Image src="/media/prototype/academy-project.webp" alt="" width={1000} height={670} sizes="(max-width: 760px) 90vw, 560px" />
      </section>

      <section className="domains" id="domaines" aria-labelledby="academy-domains-title">
        <Image className="academy-domains-mark" src="/brand/anei-mark-trimmed.webp" alt="" width={2120} height={1117} sizes="(max-width: 700px) 70vw, 520px" />

        <div className="wrap">
          <h2 id="academy-domains-title">
            {ar ? "استكشف فضاءات الأكاديمية" : en ? "Explore the Academy" : "Explorez les espaces de l’Académie"}
          </h2>
          <div className="academy-domain-grid">
            {domains.map((domain) => {
              const [title, description] = domain[locale];
              const CategoryIcon = domain.icon;
              return (
                <Link
                  key={domain.href}
                  href={`/${locale}/${domain.href}`}
                  className={`academy-domain-card academy-domain-${domain.photo}`}
                >
                  <div className="academy-domain-media">
                    <Image src={`${photoDirectory}/${domain.photo}.webp`} alt="" fill sizes={domainSizes} />
                    <span className="academy-domain-icon" aria-hidden="true"><CategoryIcon size={20} /></span>
                  </div>
                  <div className="academy-domain-copy">
                    <h3>{title}</h3>
                    <p>{description}</p>
                    <span className="academy-domain-action" aria-hidden="true">
                      <ArrowRight className="academy-card-arrow" size={18} />
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      <section className="news" id="actualites" aria-labelledby="academy-news-title">
        <div className="wrap">
          <div className="academy-news-heading">
            <div>
              <small>{ar ? "الأخبار والمقالات" : en ? "News" : "Actualités"}</small>
              <h2 id="academy-news-title">{ar ? "آخر المستجدات" : en ? "Latest publications" : "Dernières publications"}</h2>
              <p>{ar ? "مقالات وأدلة وتجارب من الميدان" : en ? "Analysis, practical guides and stories from the field" : "Analyses, guides pratiques et retours de terrain"}</p>
            </div>
            <Link href={`/${locale}/actualites`} className="prototype-secondary academy-news-action">
              {ar ? "عرض الكل" : en ? "View all" : "Tout voir"}
              <ArrowRight aria-hidden="true" className="academy-card-arrow" size={16} />
            </Link>
          </div>

          {recentNews.length > 0 ? (
            <div className="academy-news-grid">
              {recentNews.map((item) => {
                const curatedPhoto = homepageNewsPhotos[item.slug];
                const fallbackPhoto = categoryNewsPhotos[item.category] ?? "schoolwork";
                const customCover = curatedPhoto ? null : item.coverImageUrl;
                const tag = ar ? item.tagAr || "مقال" : item.tagFr || "Actualité";
                const title = ar ? item.titleAr : item.titleFr;
                const dateFormatted = item.publishedAt
                  ? new Date(item.publishedAt).toLocaleDateString(ar ? "ar-TN" : en ? "en-GB" : "fr-FR", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })
                  : "";
                return (
                  <Link key={item.id} href={`/${locale}/actualites/${item.slug}`} className="academy-news-card">
                    <div className="academy-news-photo" style={customCover ? { backgroundImage: `url(${customCover})` } : undefined}>
                      {!customCover && <Image src={`${photoDirectory}/${curatedPhoto ?? fallbackPhoto}.webp`} alt="" fill sizes={newsSizes} />}
                      <span className="academy-news-tag">{tag}</span>
                    </div>
                    <div className="academy-news-copy">
                      {dateFormatted ? <small>{dateFormatted}</small> : null}
                      <h3>{title}</h3>
                      <span className="academy-news-action">
                        {ar ? "المزيد" : en ? "Read more" : "En savoir plus"}
                        <ArrowRight aria-hidden="true" className="academy-card-arrow" size={16} />
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          ) : (
            <p className="news-empty">
              {ar ? "لا توجد أخبار منشورة حاليًا." : en ? "There are no publications yet." : "Aucune publication pour le moment."}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
