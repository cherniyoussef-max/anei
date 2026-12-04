"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Locale } from "@/types";

const emptySubscribe = () => () => {};

const slides = [
  {
    fr: ["L’Académie Nationale", "de l’Éducation Inclusive", "en Tunisie", "Formations certifiantes, ressources pratiques et professionnels vérifiés pour que chaque enfant trouve sa place à l’école.", "Commencer maintenant"],
    ar: ["الأكاديمية الوطنية", "للتربية الدامجة", "في تونس", "تكوينات معتمدة وموارد عملية ومهنيون معتمدون حتى يجد كل طفل مكانه في المدرسة.", "ابدأ الآن"],
    en: ["The National Academy", "of Inclusive Education", "in Tunisia", "Certificate courses, practical resources and verified professionals so that every child can find their place at school.", "Get started"],
    href: "formations",
  },
  {
    fr: ["Trouvez un AVS", "certifié ANEI", "près de chez vous", "Consultez les profils des accompagnants et trouvez un soutien adapté à vos besoins.", "Trouver un AVS"],
    ar: ["اعثر على مرافق مدرسي", "معتمد من الأكاديمية", "بالقرب منك", "تصفّح ملفات المرافقين واعثر على دعم يناسب احتياجاتك.", "ابحث عن مرافق"],
    en: ["Find a school aide", "certified by ANEI", "near you", "Browse verified profiles and find support suited to your needs.", "Find a school aide"],
    href: "avs",
  },
  {
    fr: ["Formez-vous", "à l’éducation inclusive", "à votre rythme", "Découvrez les vidéos, les fiches pratiques et les parcours de certification de l’ANEI.", "Voir les formations"],
    ar: ["تعلّم", "التربية الدامجة", "بالوتيرة التي تناسبك", "اكتشف الفيديوهات والموارد العملية ومسارات الاعتماد لدى الأكاديمية.", "عرض التكوينات"],
    en: ["Learn about", "inclusive education", "at your own pace", "Explore ANEI videos, practical guides and certificate courses.", "Browse courses"],
    href: "formations",
  },
];

export function PrototypeHomeHero({ locale }: { locale: Locale }) {
  const [active, setActive] = useState(0);
  const interactive = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const slide = slides[active];
  const [title, emphasis, suffix, description, action] = slide[locale];
  const ar = locale === "ar";
  const en = locale === "en";
  const changeSlide = (direction: number) => setActive((current) => (current + direction + slides.length) % slides.length);

  return (
    <section className="prototype-home-hero" aria-label={ar ? "اكتشف الأكاديمية" : en ? "Discover ANEI" : "Découvrir ANEI"}>
      <div className="prototype-home-inner">
        <div className="prototype-home-copy" aria-live="polite">
          <h1>{title}<br /><em>{emphasis}</em><br />{suffix}{active === 0 && <span className="prototype-tunisian-flag" aria-hidden="true">☪</span>}</h1>
          <p>{description}</p>
          <div className="prototype-home-actions">
            <Link href={`/${locale}/${slide.href}`} className="prototype-primary">{action}</Link>
            <Link href="#projet" className="prototype-secondary">{ar ? "اكتشف الأكاديمية" : en ? "Discover the Academy" : "Découvrir l’Académie"}</Link>
          </div>
          <div className="prototype-slide-dots" aria-hidden="true">{slides.map(({ href }, index) => <span key={href + index} className={index === active ? "is-current" : undefined} />)}</div>
        </div>
        <div className={`prototype-home-media prototype-slide-${active}`} aria-hidden="true">
          <Image className="prototype-home-emblem" src="/media/prototype/emblem.webp" alt="" fill sizes="(max-width: 760px) 85vw, 640px" loading="eager" />
          <Image className="prototype-home-person" src={active === 1 ? "/media/prototype/support.webp" : "/media/prototype/educator.webp"} alt="" fill sizes="(max-width: 760px) 70vw, 520px" preload={active === 0} />
          {active === 0 && <Image className="prototype-home-child" src="/media/prototype/learner.webp" alt="" fill sizes="(max-width: 760px) 42vw, 300px" loading="eager" />}
        </div>
      </div>
      <button type="button" className="prototype-slide-control prototype-slide-previous" disabled={!interactive} onClick={() => changeSlide(-1)} aria-label={ar ? "الشريحة السابقة" : en ? "Previous slide" : "Diapositive précédente"}><ChevronLeft className="rtl:rotate-180" size={20} aria-hidden="true" /></button>
      <button type="button" className="prototype-slide-control prototype-slide-next" disabled={!interactive} onClick={() => changeSlide(1)} aria-label={ar ? "الشريحة التالية" : en ? "Next slide" : "Diapositive suivante"}><ChevronRight className="rtl:rotate-180" size={20} aria-hidden="true" /></button>
    </section>
  );
}
