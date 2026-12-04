import Image from "next/image";
import Link from "next/link";
import { ArrowRight, GraduationCap, User } from "lucide-react";
import type { Locale } from "@/types";
import type { listHomeNews } from "@/server/queries/news";

type NewsRow = Awaited<ReturnType<typeof listHomeNews>>[number];

export function AcademyHome({ locale, accountRole, recentNews }: {
  locale: Locale;
  accountRole: string | null;
  recentNews: NewsRow[];
}) {
  const ar = locale === "ar";

  const portalHref = accountRole
    ? accountRole === "ADMIN" || accountRole === "SUPER_ADMIN"
      ? `/${locale}/admin`
      : `/${locale}/dashboard`
    : `/${locale}/connexion`;

  return (
    <div className="academy-home">
      {/* =====================================================================
          1. HERO SECTION (.top)
          ===================================================================== */}
      <header className="top">
        {/* Decorative gold lines */}
        <svg className="sw" viewBox="0 0 1440 700" preserveAspectRatio="none" aria-hidden="true">
          <path pathLength="1" d="M-20 600C300 520 620 700 960 600S1300 470 1470 540" />
          <path pathLength="1" className="s2" d="M-20 640C320 570 640 730 980 640S1320 520 1470 580" />
        </svg>

        {/* Watermark Emblems */}
        <Image
          className="wm wm1"
          src="/media/home-v5/logo-watermark.png"
          alt=""
          width={860}
          height={430}
          unoptimized
          aria-hidden="true"
        />
        <Image
          className="wm wm2"
          src="/media/home-v5/logo-watermark-2.png"
          alt=""
          width={420}
          height={210}
          unoptimized
          aria-hidden="true"
        />

        {/* Masked Hero Photograph */}
        <div className="top-photo" aria-hidden="true" />

        {/* Main Content */}
        <div className="wrap top-in">
          <div className="top-txt">
            <div className="tag">
              {ar ? "تعلم · تمكين · إدماج" : "APPRENDRE · OUTILLER · INCLURE"}
            </div>

            <h1>
              {ar ? (
                <>
                  الدمج المدرسي، <em>قوة تكتسب</em>.
                </>
              ) : (
                <>
                  L’inclusion, <em>une force</em> qui s’apprend.
                </>
              )}
            </h1>

            <p>
              {ar
                ? "تكوينات وموارد وخبراء من أجل مدرسة يجد فيها كل طفل مكانه ويحقق إمكاناته."
                : "Formations, ressources et experts pour une école où chaque enfant a sa place."}
            </p>

            {/* Dual Choices (.opts) */}
            <div className="opts">
              <Link href={`/${locale}/formations`} className="opt o1">
                <i>
                  <GraduationCap size={26} strokeWidth={1.8} />
                </i>
                <div>
                  <small>{ar ? "استكشاف" : "EXPLORER"}</small>
                  <b>{ar ? "التكوين المستمر والمسارات" : "Formation continue & Certifications"}</b>
                  <span>{ar ? "اكتشف البرامج المعتمدة" : "Découvrir les programmes certifiants"}</span>
                </div>
                <ArrowRight className="opt-arrow rtl:rotate-180" size={18} aria-hidden="true" />
              </Link>

              <Link href={portalHref} className="opt o2">
                <i>
                  <User size={26} strokeWidth={1.8} />
                </i>
                <div>
                  <small>{ar ? "فضاء المستخدم" : "CONNEXION"}</small>
                  <b>{ar ? "بوابتكم الخاصة" : "Votre espace"}</b>
                  <span>{ar ? "الولوج إلى دوراتك وشهاداتك" : "Accédez à vos formations"}</span>
                </div>
                <ArrowRight className="opt-arrow rtl:rotate-180" size={18} aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>

        {/* Bottom Curved Wave Separator */}
        <svg className="wave" viewBox="0 0 1440 80" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 40C360 100 1080-20 1440 50V80H0Z" fill="#f7faff" />
        </svg>
      </header>

      {/* =====================================================================
          2. DOMAINS SECTION (.domains) - 6 Vertical Cards
          ===================================================================== */}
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
