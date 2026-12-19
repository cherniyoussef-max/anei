import { NavLink as Link } from "@/components/shell/NavLink";
import Image from "next/image";
import {
  Linkedin,
  Facebook,
  Youtube,
  Mail,
  Clock,
  MapPin,
  Phone,
} from "lucide-react";
import type { Locale } from "@/types";
import { INSTITUTION } from "@/lib/config/institution";
import { FooterNavAccordion } from "@/components/layout/FooterNavAccordion";

export function SiteFooter({ locale }: { locale: Locale }) {
  const ar = locale === "ar";
  const en = locale === "en";
  const platformHeading = ar ? "المنصة" : en ? "Platform" : "Plateforme";
  const servicesHeading = ar ? "المرافقة" : en ? "Services" : "Accompagnement";
  const contactHeading = ar ? "اتصل بنا" : "Contact";
  const [officeDays, officeTimes] = (ar ? INSTITUTION.generalHours.ar : INSTITUTION.generalHours.fr).split(" · ");
  const socialLinks = [
    { label: "LinkedIn", href: INSTITUTION.social.linkedin, Icon: Linkedin },
    { label: "Facebook", href: INSTITUTION.social.facebook, Icon: Facebook },
    { label: "YouTube", href: INSTITUTION.social.youtube, Icon: Youtube },
  ].filter((link): link is typeof link & { href: string } => Boolean(link.href));

  const platformLinks = [
    { href: `/${locale}`, label: ar ? "الرئيسية" : en ? "Home" : "Accueil" },
    { href: `/${locale}/formations`, label: ar ? "التكوين والمصادقة" : en ? "Certifying Courses" : "Formations certifiantes" },
    { href: `/${locale}/bibliotheque`, label: ar ? "المكتبة الرقمية" : en ? "Resource Library" : "Bibliothèque de ressources" },
    { href: `/${locale}/avs`, label: ar ? "دليل مرافقي AVS" : en ? "AVS Directory" : "Annuaire des AVS" },
    { href: `/${locale}/specialistes`, label: ar ? "دليل الأخصائيين المعتمدين" : en ? "Specialists Directory" : "Annuaire des Spécialistes" },
  ];

  const accompanimentLinks = [
    { href: `/${locale}/webinaires`, label: ar ? "الندوات واللقاءات المباشرة" : en ? "Webinars & Live" : "Webinaires & Directs" },
    { href: `/${locale}/actualites`, label: ar ? "الأخبار والمقالات الميدانية" : en ? "News & Articles" : "Actualités & Dossiers" },
    { href: `/${locale}/contact`, label: ar ? "التواصل المؤسساتي" : en ? "Institutional Contact" : "Contact institutionnel" },
    { href: `/${locale}/connexion`, label: ar ? "فضاء المتعلم والمدرب" : en ? "Learner Portal" : "Espace d'apprentissage" },
  ];

  const legalLinks = [
    { href: `/${locale}/conditions`, label: ar ? "إشعار قانوني والشروط" : en ? "Legal Terms" : "Mentions légales" },
    { href: `/${locale}/confidentialite`, label: ar ? "سياسة الخصوصية" : en ? "Privacy Policy" : "Confidentialité" },
    { href: `/${locale}/accessibilite`, label: ar ? "سهولة الوصول WCAG" : en ? "Accessibility" : "Accessibilité" },
    { href: `/${locale}/plan-du-site`, label: ar ? "خريطة الموقع" : en ? "Site map" : "Plan du site" },
  ];

  return (
    <footer className="anei-public-footer v5-site-footer">
      <div className="anei-footer-shell">
        <div className="anei-footer-identity">
          <Link
            href={`/${locale}`}
            className="anei-footer-brand"
            aria-label={ar ? "الصفحة الرئيسية للأكاديمية" : en ? "ANEI homepage" : "Accueil de l’ANEI"}
          >
            <Image
              src="/brand/anei-mark-white-wing.webp"
              alt=""
              width={2120}
              height={1115}
              sizes="(min-width: 1100px) 88px, (min-width: 700px) 8vw, 56px"
            />
            <span className="anei-footer-brand-names">
              <bdi lang={ar ? "ar" : "fr"} className="anei-footer-brand-primary">
                {ar ? INSTITUTION.legalName.ar : INSTITUTION.legalName.fr}
              </bdi>
              <bdi lang={ar ? "fr" : "ar"} className="anei-footer-brand-secondary">
                {ar ? INSTITUTION.legalName.fr : INSTITUTION.legalName.ar}
              </bdi>
            </span>
          </Link>
          <p className="anei-footer-mission">
            {ar
              ? "تكوين وموارد ومرافقة للمهنيين والأسر من أجل تربية دامجة في تونس."
              : en
                ? "Training, resources and support for professionals and families advancing inclusive education in Tunisia."
                : "Formations, ressources et accompagnement des professionnels et des familles pour une éducation inclusive en Tunisie."}
          </p>
        </div>

        <div className="anei-footer-directory">
          <FooterNavAccordion
            id="anei-footer-platform"
            heading={platformHeading}
          >
            {platformLinks.map((item) => (
              <li key={item.href}><Link href={item.href} prefetch={false}>{item.label}</Link></li>
            ))}
          </FooterNavAccordion>
          <FooterNavAccordion
            id="anei-footer-services"
            heading={servicesHeading}
          >
            {accompanimentLinks.map((item) => (
              <li key={item.href}><Link href={item.href} prefetch={false}>{item.label}</Link></li>
            ))}
          </FooterNavAccordion>

          <div className="anei-footer-contact">
            <h2>{contactHeading}</h2>
            <address className="anei-footer-address">
              <div className="anei-footer-contact-row">
                <MapPin size={18} aria-hidden="true" />
                <span>{ar ? INSTITUTION.locations.tunis.addressAr : INSTITUTION.locations.tunis.addressFr}</span>
              </div>
              <a className="anei-footer-contact-row" href={`tel:${INSTITUTION.phones.national.replaceAll(" ", "")}`}>
                <Phone size={18} aria-hidden="true" />
                <bdi dir="ltr">{INSTITUTION.phones.national}</bdi>
              </a>
              <a className="anei-footer-contact-row" href={`mailto:${INSTITUTION.contactEmail}`}>
                <Mail size={18} aria-hidden="true" />
                <bdi dir="ltr">{INSTITUTION.contactEmail}</bdi>
              </a>
              <div className="anei-footer-contact-row">
                <Clock size={18} aria-hidden="true" />
                <span>{en ? "Mon–Fri" : officeDays} · <bdi dir="ltr">{officeTimes}</bdi></span>
              </div>
            </address>
            {socialLinks.length > 0 && (
              <ul className="anei-footer-social" aria-label={ar ? "شبكات التواصل الاجتماعي" : en ? "Social media" : "Réseaux sociaux"}>
                {socialLinks.map(({ label, href, Icon }) => (
                  <li key={label}>
                    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label}>
                      <Icon size={18} aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="anei-footer-legal">
        <div className="anei-footer-shell">
          <p>
            {ar
              ? `© ${new Date().getFullYear()} الأكاديمية الوطنية للتربية الدامجة. جميع الحقوق محفوظة.`
              : en
                ? `© ${new Date().getFullYear()} ANEI. All rights reserved.`
                : `© ${new Date().getFullYear()} ANEI. Tous droits réservés.`}
          </p>
          <nav aria-label={ar ? "روابط قانونية" : en ? "Legal links" : "Liens légaux"}>
            <ul className="anei-footer-links">
              {legalLinks.map((item) => (
                <li key={item.href}><Link href={item.href} prefetch={false}>{item.label}</Link></li>
              ))}
            </ul>
          </nav>
        </div>
      </div>
    </footer>
  );
}
