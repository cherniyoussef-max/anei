import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/ui/Icon";
import { ContactForm } from "@/components/interactive/ContactForm";
import { INSTITUTION } from "@/lib/config/institution";
import { isLocale } from "@/lib/i18n";
import "./contact.css";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const ar = locale === "ar";
  return {
    title: ar ? "اتصل بالأكاديمية | ANEI" : "Contacter l’Académie | ANEI",
    description: ar ? "تواصل مع فريق الأكاديمية بشأن التكوين أو المرافقة المدرسية أو الشراكات."
      : "Contactez l’Académie au sujet des formations, de l’accompagnement scolaire ou des partenariats.",
    alternates: { canonical: `/${locale}/contact`, languages: { fr: "/fr/contact", ar: "/ar/contact" } },
  };
}

export default async function ContactPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const en = locale === "en";
  const t = (fr: string, arabic: string, english: string) => ar ? arabic : en ? english : fr;
  const headquarters = INSTITUTION.locations.tunis;

  return (
    <div className="anei-contact">
      <header className="anei-contact-intro">
        <nav className="anei-contact-breadcrumb" aria-label={t("Fil d’Ariane", "مسار التنقل", "Breadcrumb")}>
          <Link href={`/${locale}`}>{t("Accueil", "الرئيسية", "Home")}</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{t("Contact", "اتصل بنا", "Contact")}</span>
        </nav>
        <h1>{t("Contacter l’Académie", "تواصل مع الأكاديمية", "Contact the Academy")}</h1>
        <p>{t(
          "Une question sur une formation, l’accompagnement scolaire ou un partenariat ? Écrivez à l’équipe ANEI.",
          "لديك سؤال عن التكوين أو المرافقة المدرسية أو الشراكات؟ راسل فريق الأكاديمية.",
          "Have a question about training, school support or partnerships? Write to the ANEI team.",
        )}</p>
      </header>

      <div className="anei-contact-layout">
        <section className="anei-contact-form-panel" aria-labelledby="contact-form-title">
          <header>
            <h2 id="contact-form-title">{t("Écrivez-nous", "راسلنا", "Write to us")}</h2>
            <p>{t("Nous utiliserons votre adresse e-mail pour vous répondre.", "سنستخدم بريدك الإلكتروني للردّ عليك.", "We’ll use your email address to reply.")}</p>
          </header>
          <ContactForm locale={locale} />
        </section>
        <aside className="anei-contact-aside" aria-labelledby="contact-help-title">
          <h2 id="contact-help-title">{t("Nous joindre autrement", "طرق أخرى للتواصل", "Other ways to reach us")}</h2>
          <ul className="anei-contact-details">
            <li>
              <Icon name="phone" aria-hidden="true" />
              <div>
                <strong>{t("Appeler l’accueil", "اتصل بمكتب الاستقبال", "Call reception")}</strong>
                <a href={`tel:${INSTITUTION.phones.national.replace(/\s/g, "")}`} dir="ltr">{INSTITUTION.phones.national}</a>
                <span>
                  {(() => {
                    const hoursText = ar ? headquarters.hoursAr : headquarters.hoursFr;
                    const [days, timeRange] = hoursText.split(" · ");
                    return timeRange ? (
                      <>
                        {days} · <bdi dir="ltr">{timeRange}</bdi>
                      </>
                    ) : (
                      hoursText
                    );
                  })()}
                </span>
              </div>
            </li>
            <li>
              <Icon name="map" aria-hidden="true" />
              <div>
                <strong>{t("Siège à Tunis", "المقرّ في تونس", "Tunis headquarters")}</strong>
                <span>{ar ? headquarters.addressAr : headquarters.addressFr}</span>
                <a href="https://www.google.com/maps/search/?api=1&query=Centre%20Urbain%20Nord%20Tunis">{t("Voir le quartier sur la carte", "عرض المنطقة على الخريطة", "View the area on the map")}</a>
              </div>
            </li>
          </ul>
          <div className="anei-contact-shortcuts">
            <h3>{t("Accès directs", "روابط مباشرة", "Quick links")}</h3>
            <Link href={`/${locale}/formations`}>{t("Consulter les formations", "تصفّح التكوينات", "Browse courses")}<Icon name="arrow" directional size={16} aria-hidden="true" /></Link>
            <Link href={`/${locale}/avs`}>{t("Trouver un accompagnant scolaire", "ابحث عن مرافق مدرسي", "Find a school aide")}<Icon name="arrow" directional size={16} aria-hidden="true" /></Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
