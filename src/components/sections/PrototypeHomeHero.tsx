"use client";

import Image from "next/image";
import Link from "next/link";
import { type PointerEvent, type TouchEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";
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
  const [{ active, direction, animate }, setSlide] = useState({ active: 0, direction: 1, animate: false });
  const previous = useRef(active);
  const hero = useRef<HTMLElement>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const interactive = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const ar = locale === "ar";
  const en = locale === "en";

  function changeSlide(direction: number, animate: boolean) {
    setSlide(({ active }) => ({ active: (active + direction + slides.length) % slides.length, direction, animate }));
  }

  function onTouchStart(event: TouchEvent<HTMLElement>) {
    const touch = event.touches[0];
    if (!touch) return;
    touchStart.current = { x: touch.clientX, y: touch.clientY };
  }

  function onTouchEnd(event: TouchEvent<HTMLElement>) {
    const start = touchStart.current;
    touchStart.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy)) return;
    // In LTR, swiping left advances (+1); in RTL, swiping right advances (+1).
    const forward = ar ? dx > 0 : dx < 0;
    changeSlide(forward ? 1 : -1, true);
  }

  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = active;
    if (!hero.current || from === active) return;

    const motionAllowed = animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const travel = (ar ? -direction : direction) * (hero.current.clientWidth < 720 ? 16 : 28);
    const layers = Array.from(hero.current.querySelectorAll<HTMLElement>("[data-hero-slide]"), (layer) => {
      const index = Number(layer.dataset.heroSlide);
      const running = layer.getAnimations().find(animation => animation.id === "anei-hero-slide");
      const style = running && motionAllowed ? getComputedStyle(layer) : undefined;
      return {
        layer, running, current: index === active,
        opacity: style ? Number(style.opacity) : Number(index === from),
        transform: style?.transform ?? "none",
      };
    });

    for (const { layer, running, current, opacity, transform } of layers) {
      running?.cancel();
      if (!motionAllowed || (!current && opacity === 0)) continue;
      const animation = layer.animate([
        { opacity, transform: current && opacity === 0 ? `translateX(${travel}px)` : transform },
        { opacity: Number(current), transform: current ? "none" : `translateX(${-travel}px)` },
      ], { duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      animation.id = "anei-hero-slide";
    }
  }, [active, animate, ar, direction]);

  return (
    <section
      ref={hero}
      className="prototype-home-hero"
      aria-label={ar ? "اكتشف الأكاديمية" : en ? "Discover ANEI" : "Découvrir ANEI"}
      onPointerMove={followHeroPointer}
      onPointerLeave={resetHeroPointer}
      onPointerCancel={resetHeroPointer}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <div className="prototype-home-inner">
        <div className="prototype-home-copy-track">
          <div className="prototype-home-copy-stack" aria-live="polite" aria-atomic="true">
            {slides.map((slide, index) => {
              const [title, emphasis, suffix, description, action] = slide[locale];
              const current = index === active;
              const Heading = current ? "h1" : "div";
              return (
                <div className="prototype-home-copy" key={index} data-hero-slide={index}
                  data-current={current || undefined} aria-hidden={!current || undefined} inert={!current || undefined}>
                  <Heading className="prototype-home-title"><span>{title}</span><em>{emphasis}</em><span>{suffix}</span></Heading>
                  <p>{description}</p>
                  <div className="prototype-home-actions">
                    <Link href={`/${locale}/${slide.href}`} className="prototype-primary" prefetch={current ? null : false}>{action}</Link>
                    <Link href="#projet" className="prototype-secondary" prefetch={false}>{ar ? "اكتشف الأكاديمية" : en ? "Discover the Academy" : "Découvrir l’Académie"}</Link>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="prototype-slide-dots" aria-hidden="true">{slides.map((_, index) => <span key={index} className={index === active ? "is-current" : undefined} />)}</div>
        </div>
        <div className="prototype-home-media" aria-hidden="true">
          <Image
            className="prototype-home-emblem"
            src="/brand/anei-mark-trimmed.webp"
            alt=""
            width={2120}
            height={1117}
            sizes="(max-width: 719px) 85vw, 560px"
            loading="eager"
          />
          {slides.map((_, index) => (
            <div className={`prototype-home-photo prototype-slide-${index}`} key={index}
              data-hero-slide={index} data-current={index === active || undefined}>
              <Image
                className="prototype-home-person"
                {...(index === 1 ? schoolSupport : educator)}
                alt=""
                sizes="(max-width: 719px) 65vw, 460px"
                preload={index === 0}
                loading={index === 0 ? undefined : "eager"}
                fetchPriority={index === 0 ? undefined : "low"}
              />
              {index === 0 && (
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
            </div>
          ))}
          <div className="prototype-home-symbols">
            <span className="prototype-home-symbol prototype-symbol-book" />
            <span className="prototype-home-symbol prototype-symbol-cap" />
            <span className="prototype-home-symbol prototype-symbol-care" />
          </div>
        </div>
      </div>
      <button type="button" className="prototype-slide-control prototype-slide-previous" disabled={!interactive} onClick={(event) => changeSlide(-1, event.detail > 0)} aria-label={ar ? "الشريحة السابقة" : en ? "Previous slide" : "Diapositive précédente"}><DirectionalIcon icon={ChevronLeft} size={20} /></button>
      <button type="button" className="prototype-slide-control prototype-slide-next" disabled={!interactive} onClick={(event) => changeSlide(1, event.detail > 0)} aria-label={ar ? "الشريحة التالية" : en ? "Next slide" : "Diapositive suivante"}><DirectionalIcon icon={ChevronRight} size={20} /></button>
    </section>
  );
}
