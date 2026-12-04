import Image from "next/image";
import Link from "next/link";
import { PrototypeHomeHero } from "@/components/sections/PrototypeHomeHero";
import type { Locale } from "@/types";
import type { listHomeNews } from "@/server/queries/news";

type NewsRow = Awaited<ReturnType<typeof listHomeNews>>[number];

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

      <section className="domains" id="domaines">
        <Image
          className="wm4"
          src="/media/home-v5/logo-watermark-domains.png"
          alt=""
          width={700}
          height={350}
          unoptimized
          aria-hidden="true"
        />

        <div className="wrap">
          <div className="head">
            <h2>{ar ? "من يستفيد من الأكاديمية؟" : "Qui peut bénéficier de l’Académie ?"}</h2>
          </div>

          <div className="row">
            {/* Card 1: Formations */}
            <Link href={`/${locale}/formations`} className="card">
              <div
                className="bg"
                style={{
                  backgroundImage: "url(/media/home-v5/domain-formations.jpg)",
                  backgroundPosition: "55% center",
                }}
              />
              <span className="pill">
                {ar ? "فضاء التكوين" : "Espace Formations"} <i className="rtl:rotate-180">→</i>
              </span>
              <h3>{ar ? "التكوين" : "Formations"}</h3>
              <p>
                {ar
                  ? "مسارات تدريبية مصادق عليها لكل الاختصاصات بالسرعة التي تناسبكم."
                  : "Des parcours certifiants adaptés à chaque profil, à suivre à votre rythme."}
              </p>
            </Link>

            {/* Card 2: Librairie */}
            <Link href={`/${locale}/bibliotheque`} className="card">
              <div
                className="bg"
                style={{
                  backgroundImage: "url(/media/home-v5/domain-bibliotheque.jpg)",
                  backgroundPosition: "35% center",
                }}
              />
              <span className="pill">
                {ar ? "المكتبة الرقمية" : "Espace Librairie"} <i className="rtl:rotate-180">→</i>
              </span>
              <h3>{ar ? "المكتبة" : "Librairie"}</h3>
              <p>
                {ar
                  ? "أدلة وبطاقات وأدوات عملية جاهزة للاستخدام الصفي المباشر."
                  : "Guides, fiches et outils concrets à utiliser dès demain en classe."}
              </p>
            </Link>

            {/* Card 3: Trouver un AVS */}
            <Link href={`/${locale}/avs`} className="card">
              <div
                className="bg"
                style={{
                  backgroundImage: "url(/media/home-v5/domain-avs.jpg)",
                  backgroundPosition: "60% center",
                }}
              />
              <span className="pill">
                {ar ? "دليل AVS" : "Espace AVS"} <i className="rtl:rotate-180">→</i>
              </span>
              <h3>{ar ? "دليل مرافقي AVS" : "Trouver un AVS"}</h3>
              <p>
                {ar
                  ? "العثور على المرافق المناسب والمؤهل لاحتياجات طفلكم المدرسية."
                  : "Trouvez l’accompagnant le mieux adapté au besoin de votre enfant."}
              </p>
            </Link>

            {/* Card 4: Spécialistes */}
            <Link href={`/${locale}/specialistes`} className="card">
              <div
                className="bg"
                style={{
                  backgroundImage: "url(/media/home-v5/domain-specialistes.jpg)",
                  backgroundPosition: "center",
                }}
              />
              <span className="pill">
                {ar ? "فضاء الخبراء" : "Espace Experts"} <i className="rtl:rotate-180">→</i>
              </span>
              <h3>{ar ? "الأخصائيون" : "Spécialistes"}</h3>
              <p>
                {ar
                  ? "أخصائيو نطق، نفسانيون، ومربون: نخبة معتمدة وموثوقة بالقرب منكم."
                  : "Orthophonistes, psychologues, éducateurs : des experts vérifiés près de vous."}
              </p>
            </Link>

            {/* Card 5: Établissements */}
            <Link href={`/${locale}/contact?type=school`} className="card">
              <div
                className="bg"
                style={{
                  backgroundImage: "url(/media/home-v5/domain-etablissements.jpg)",
                  backgroundPosition: "48% center",
                }}
              />
              <span className="pill">
                {ar ? "المؤسسات التعليمية" : "Espace Établissements"} <i className="rtl:rotate-180">→</i>
              </span>
              <h3>{ar ? "المؤسسات" : "Établissements"}</h3>
              <p>
                {ar
                  ? "شراكات ومرافقة المدارس في استراتيجية الإدماج الشامل والتدريب."
                  : "Partenariats et accompagnement des écoles dans leur démarche inclusive."}
              </p>
            </Link>

            {/* Card 6: Webinaires */}
            <Link href={`/${locale}/webinaires`} className="card">
              <div
                className="bg"
                style={{
                  backgroundImage: "url(/media/home-v5/domain-webinaires.jpg)",
                  backgroundPosition: "center",
                }}
              />
              <span className="pill">
                {ar ? "الندوات التفاعلية" : "Espace Webinaires"} <i className="rtl:rotate-180">→</i>
              </span>
              <h3>{ar ? "الندوات" : "Webinaires"}</h3>
              <p>
                {ar
                  ? "حوار مباشر مع نخبة الخبراء ومشاهدة الإعادات في أي وقت."
                  : "Échangez en direct avec nos experts, puis revoyez les replays."}
              </p>
            </Link>
          </div>
        </div>
      </section>

      {/* =====================================================================
          NEWS & PUBLICATIONS (.news)
          ===================================================================== */}
      <section className="news" id="actualites">
        <div className="wrap">
          <div className="nhead">
            <div>
              <small>{ar ? "الأخبار والمقالات" : "ACTUALITÉS"}</small>
              <h2>{ar ? "آخر المستجدات" : "Dernières publications"}</h2>
              <span className="ar">{ar ? "منشورات ومقالات ميدانية" : "Analyses, guides pratiques et retours de terrain"}</span>
            </div>
            <Link href={`/${locale}/actualites`} className="btn btn-out">
              <span>{ar ? "عرض الكل ←" : "Tout voir →"}</span>
            </Link>
          </div>

          {recentNews.length > 0 ? (
            <div className="ngrid">
              {recentNews.map((item, index) => {
                const cover = item.coverImageUrl || `/media/home-v5/news-${(index % 4) + 1}.jpg`;
                const tag = ar ? item.tagAr || "مقال" : item.tagFr || "Actualité";
                const title = ar ? item.titleAr : item.titleFr;
                const dateFormatted = item.publishedAt
                  ? new Date(item.publishedAt).toLocaleDateString(ar ? "ar-TN" : "fr-FR", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })
                  : "";
                return (
                  <Link key={item.id} href={`/${locale}/actualites/${item.slug}`} className="nc">
                    <div className="ni" style={{ backgroundImage: `url(${cover})` }}>
                      <span className="bd f">{tag}</span>
                    </div>
                    <div className="nt">
                      {dateFormatted ? <small>{dateFormatted}</small> : null}
                      <h3>{title}</h3>
                      <span className="more">{ar ? "المزيد ←" : "En savoir plus →"}</span>
                    </div>
                  </Link>
                );
              })}
            </div>
          ) : (
            <p className="news-empty">
              {ar ? "لا توجد أخبار منشورة حاليًا." : "Aucune publication pour le moment."}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
