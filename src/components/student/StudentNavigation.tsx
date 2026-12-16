"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  GraduationCap,
  BookOpen,
  Award,
  IdCard,
  UserCheck,
  Video,
  FileCheck2,
  Menu,
  X,
  ChevronRight,
  Route,
  type LucideIcon,
} from "lucide-react";
import type { Locale } from "@/types";
import {
  hasPersonaFeature,
  type Persona,
  type PersonaFeature,
  type PersonaSpaceOption,
} from "@/modules/personas/domain/permissions";
import { PersonaSpaceSwitcher } from "@/modules/personas/components/PersonaSpaceSwitcher";
import { StudentSignOutButton } from "@/components/student/StudentSignOutButton";
import { DirectionalIcon } from "@/components/ui/Icon";

type StudentNavItem = {
  feature: PersonaFeature;
  href: string;
  icon: LucideIcon;
  en: string;
  fr: string;
  ar: string;
  shortEn: string;
  shortFr: string;
  shortAr: string;
};

function learnerItems(locale: Locale, activePersona: Persona): StudentNavItem[] {
  const base = `/${locale}/dashboard`;
  const allItems: StudentNavItem[] = [
    { feature: "student.dashboard", href: base, icon: LayoutDashboard, en: "Dashboard", fr: "Tableau de bord", ar: "لوحة التحكم", shortEn: "Dashboard", shortFr: "Accueil", shortAr: "الرئيسية" },
    { feature: "student.tracks", href: `${base}/parcours`, icon: Route, en: "My track", fr: "Mon parcours", ar: "مساري", shortEn: "Track", shortFr: "Parcours", shortAr: "مساري" },
    { feature: "student.courses", href: `${base}/formations`, icon: GraduationCap, en: "My courses", fr: "Mes formations", ar: "دوراتي", shortEn: "Courses", shortFr: "Formations", shortAr: "دوراتي" },
    { feature: "student.live", href: `/${locale}/learning/live`, icon: Video, en: "Live & Webinars", fr: "Directs & Webinaires", ar: "البث المباشر والندوات", shortEn: "Live", shortFr: "Directs", shortAr: "مباشر" },
    { feature: "student.resources", href: `${base}/ressources`, icon: BookOpen, en: "My resources", fr: "Mes ressources", ar: "مواردي", shortEn: "Resources", shortFr: "Ressources", shortAr: "مواردي" },
    { feature: "student.certificates", href: `${base}/certificats`, icon: Award, en: "My certificates", fr: "Mes certificats", ar: "شهاداتي", shortEn: "Certificates", shortFr: "Certificats", shortAr: "شهاداتي" },
    { feature: "student.application", href: `/${locale}/candidature`, icon: FileCheck2, en: "My application", fr: "Ma candidature", ar: "طلبي", shortEn: "Apply", shortFr: "Candidature", shortAr: "طلبي" },
    { feature: "student.public_cv", href: `${base}/cv-public`, icon: IdCard, en: "My public CV", fr: "Mon CV public", ar: "سيرتي العامة", shortEn: "Public CV", shortFr: "CV public", shortAr: "سيرتي" },
    { feature: "student.profile", href: `${base}/profil`, icon: UserCheck, en: "Profile", fr: "Profil", ar: "الملف الشخصي", shortEn: "Profile", shortFr: "Profil", shortAr: "الملف" },
  ];
  return allItems.filter((item) => hasPersonaFeature(activePersona, item.feature));
}

function isCurrent(pathname: string, href: string, base: string) {
  return href === base ? pathname === base : pathname === href || pathname.startsWith(`${href}/`);
}

export function StudentNavigation({
  locale,
  variant,
  activePersona = "STUDENT",
  availableSpaces = [],
}: {
  locale: Locale;
  variant: "desktop" | "mobile";
  activePersona?: Persona;
  availableSpaces?: PersonaSpaceOption[];
}) {
  const pathname = usePathname();
  const ar = locale === "ar";
  const en = locale === "en";
  const base = `/${locale}/dashboard`;
  const items = learnerItems(locale, activePersona);

  if (variant === "mobile") {
    if (pathname.includes("/apprendre/")) return null;
    return <StudentMobileNavigation locale={locale} items={items} pathname={pathname} availableSpaces={availableSpaces} />;
  }

  return <nav className="flex flex-col gap-1" aria-label={ar ? "التنقل في مساحة المتعلم" : en ? "Learning space navigation" : "Navigation de l’espace apprenant"}>
    {items.map((item) => {
      const active = isCurrent(pathname, item.href, base);
      const ItemIcon = item.icon;
      return <Link
        href={item.href}
        key={item.href}
        aria-current={active ? "page" : undefined}
        className={active
          ? "flex items-center gap-3 rounded-lg border-s-4 border-[#0056D2] bg-[#F0F6FF] py-2.5 ps-3 pe-3 text-sm font-semibold text-[#0056D2] transition-colors"
          : "flex items-center gap-3 rounded-lg border-s-4 border-transparent py-2.5 ps-3 pe-3 text-sm font-medium text-[#4A5568] transition-colors hover:bg-[#F8FAFC] hover:text-[#082D55]"}
      >
        <ItemIcon size={19} strokeWidth={active ? 2 : 1.75} className={active ? "text-[#0056D2]" : "text-[#718096]"} aria-hidden="true" />
        <span>{ar ? item.ar : en ? item.en : item.fr}</span>
      </Link>;
    })}
  </nav>;
}

function StudentMobileNavigation({
  locale,
  items,
  pathname,
  availableSpaces,
}: {
  locale: Locale;
  items: StudentNavItem[];
  pathname: string;
  availableSpaces: PersonaSpaceOption[];
}) {
  const [open, setOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const ar = locale === "ar";
  const en = locale === "en";
  const base = `/${locale}/dashboard`;
  const primary = items.slice(0, 3);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 768px)");
    function closeOnDesktop(event: MediaQueryListEvent) {
      if (event.matches) drawerRef.current?.close();
    }
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  return <>
    <nav className="student-mobile-nav" aria-label={ar ? "التنقل السريع" : en ? "Quick navigation" : "Navigation rapide"}>
      {primary.map((item) => {
        const active = isCurrent(pathname, item.href, base);
        const ItemIcon = item.icon;
        return <Link href={item.href} key={item.href} className={active ? "is-active" : undefined} aria-current={active ? "page" : undefined}><ItemIcon size={20} strokeWidth={1.75} aria-hidden="true" /><span>{ar ? item.shortAr : en ? item.shortEn : item.shortFr}</span></Link>;
      })}
      <button type="button" onClick={() => {
        drawerRef.current?.showModal();
        setOpen(true);
      }} aria-expanded={open} aria-controls="student-mobile-drawer" aria-haspopup="dialog"><Menu size={20} strokeWidth={1.75} aria-hidden="true" /><span>{ar ? "القائمة" : "Menu"}</span></button>
    </nav>
    <dialog
      id="student-mobile-drawer"
      ref={drawerRef}
      className="student-mobile-drawer"
      aria-labelledby="student-drawer-title"
      onClose={() => setOpen(false)}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
    >
        <header><div><strong id="student-drawer-title">{ar ? "مساحة المتعلم" : en ? "Learning space" : "Espace apprenant"}</strong><small>{ar ? "اختر وجهتك" : en ? "Choose a destination" : "Choisissez votre destination"}</small></div><button type="button" onClick={() => drawerRef.current?.close()} aria-label={ar ? "إغلاق القائمة" : en ? "Close menu" : "Fermer le menu"}><X size={22} strokeWidth={1.75} aria-hidden="true" /></button></header>
        <nav aria-label={ar ? "كل صفحات المتعلم" : en ? "All learner pages" : "Toutes les pages apprenant"}>{items.map((item) => {
          const active = isCurrent(pathname, item.href, base);
          const ItemIcon = item.icon;
          return <Link href={item.href} key={item.href} onClick={() => drawerRef.current?.close()} className={active ? "is-active" : undefined} aria-current={active ? "page" : undefined}><ItemIcon size={21} strokeWidth={1.75} aria-hidden="true" /><span>{ar ? item.ar : en ? item.en : item.fr}</span><DirectionalIcon icon={ChevronRight} size={17} strokeWidth={1.75} /></Link>;
        })}</nav>
        <PersonaSpaceSwitcher locale={locale} spaces={availableSpaces} variant="drawer" />
        <StudentSignOutButton locale={locale} />
    </dialog>
  </>;
}
