"use client";

import Image from "next/image";
import Link from "next/link";
import { type PointerEvent, useState, useSyncExternalStore } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Locale } from "@/types";

const emptySubscribe = () => () => {};

const educator = { src: "/media/prototype/educator.webp", width: 467, height: 751 };
const schoolSupport = { src: "/media/prototype/support.webp", width: 680, height: 804 };

function followHeroPointer({ currentTarget, pointerType, clientX, clientY }: PointerEvent<HTMLElement>) {
  if (pointerType !== "mouse") return;

  const { left, top, width, height } = currentTarget.getBoundingClientRect();
  const x = (clientX - left) / width * 2 - 1;
  const y = (clientY - top) / height * 2 - 1;

  currentTarget.style.setProperty("--hero-pointer-x", x.toFixed(3));
  currentTarget.style.setProperty("--hero-pointer-y", y.toFixed(3));
}

function resetHeroPointer({ currentTarget }: PointerEvent<HTMLElement>) {
  currentTarget.style.removeProperty("--hero-pointer-x");
  currentTarget.style.removeProperty("--hero-pointer-y");
}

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
    <section
      className="prototype-home-hero"
      aria-label={ar ? "اكتشف الأكاديمية" : en ? "Discover ANEI" : "Découvrir ANEI"}
      onPointerMove={followHeroPointer}
      onPointerLeave={resetHeroPointer}
      onPointerCancel={resetHeroPointer}
    >
      <div className="prototype-home-inner">
        <div className="prototype-home-copy" aria-live="polite">
          <h1><span>{title}</span><em>{emphasis}</em><span>{suffix}</span></h1>
          <p>{description}</p>
          <div className="prototype-home-actions">
            <Link href={`/${locale}/${slide.href}`} className="prototype-primary">{action}</Link>
            <Link href="#projet" className="prototype-secondary">{ar ? "اكتشف الأكاديمية" : en ? "Discover the Academy" : "Découvrir l’Académie"}</Link>
          </div>
          <div className="prototype-slide-dots" aria-hidden="true">{slides.map(({ href }, index) => <span key={href + index} className={index === active ? "is-current" : undefined} />)}</div>
        </div>
        <div className={`prototype-home-media prototype-slide-${active}`} aria-hidden="true">
          <Image
            className="prototype-home-emblem"
            src="/brand/anei-mark-trimmed.webp"
            alt=""
            width={2120}
            height={1117}
            sizes="(max-width: 719px) 85vw, 560px"
            loading="eager"
          />
          <Image
            className="prototype-home-person"
            {...(active === 1 ? schoolSupport : educator)}
            alt=""
            sizes="(max-width: 719px) 65vw, 460px"
            preload={active === 0}
          />
          {active === 0 && (
            <Image
              className="prototype-home-child"
              src="/media/prototype/learner.webp"
              alt=""
              width={322}
              height={733}
              sizes="(max-width: 719px) 28vw, 180px"
              loading="eager"
            />
          )}
          <div className="prototype-home-symbols" key={active}>
            <span className="prototype-home-symbol prototype-symbol-book" />
            <span className="prototype-home-symbol prototype-symbol-cap" />
            <span className="prototype-home-symbol prototype-symbol-care" />
          </div>
        </div>
      </div>
      <button type="button" className="prototype-slide-control prototype-slide-previous" disabled={!interactive} onClick={() => changeSlide(-1)} aria-label={ar ? "الشريحة السابقة" : en ? "Previous slide" : "Diapositive précédente"}><ChevronLeft className="rtl:rotate-180" size={20} aria-hidden="true" /></button>
      <button type="button" className="prototype-slide-control prototype-slide-next" disabled={!interactive} onClick={() => changeSlide(1)} aria-label={ar ? "الشريحة التالية" : en ? "Next slide" : "Diapositive suivante"}><ChevronRight className="rtl:rotate-180" size={20} aria-hidden="true" /></button>
    </section>
  );
}
