import type { Locale } from "@/types";
import type { Persona } from "@/modules/personas/domain/permissions";
import { SPACE_META, type SpaceNavItem } from "@/modules/personas/domain/navigation";

export type BreadcrumbSegment = {
  label: string;
  href?: string;
};

const EXTRA_SEGMENT_LABELS: Record<string, { fr: string; ar: string; en: string }> = {
  notifications: { fr: "Notifications", ar: "الإشعارات", en: "Notifications" },
  "mes-rendez-vous": { fr: "Mes rendez-vous", ar: "مواعيدي", en: "My appointments" },
  profil: { fr: "Profil et sécurité", ar: "الملف الشخصي والأمان", en: "Profile & security" },
  partenariat: { fr: "Partenariat", ar: "الشراكة", en: "Partnership" },
  cohortes: { fr: "Mes cohortes", ar: "المجموعات", en: "Cohorts" },
  "classe-inclusive": { fr: "Classe inclusive", ar: "القسم الدامج", en: "Inclusive class" },
  assistant: { fr: "Conseiller IA", ar: "المستشار البيداغوجي", en: "AI Assistant" },
  disponibilites: { fr: "Disponibilités", ar: "التوافر والمواعيد", en: "Availability" },
  "cv-public": { fr: "Mon CV public", ar: "سيرتي العامة", en: "Public CV" },
  enfants: { fr: "Mes enfants", ar: "أبنائي", en: "My children" },
  formations: { fr: "Formations", ar: "الدورات والورشات", en: "Courses" },
  bibliotheque: { fr: "Bibliothèque", ar: "المكتبة التربوية", en: "Library" },
  specialistes: { fr: "Spécialistes", ar: "المختصون", en: "Specialists" },
  messages: { fr: "Messagerie", ar: "الرسائل", en: "Messages" },
  patients: { fr: "Patients", ar: "المتعلّمون", en: "Patients" },
  demandes: { fr: "Demandes de suivi", ar: "طلبات المتابعة", en: "Follow-up requests" },
  consultations: { fr: "Consultations", ar: "الاستشارات", en: "Consultations" },
  interventions: { fr: "Interventions", ar: "التدخلات", en: "Interventions" },
  parcours: { fr: "Mon parcours", ar: "مساري", en: "My track" },
  ressources: { fr: "Mes ressources", ar: "مواردي", en: "My resources" },
  certificats: { fr: "Mes certificats", ar: "شهاداتي", en: "My certificates" },
  candidature: { fr: "Ma candidature", ar: "طلبي", en: "My application" },
  live: { fr: "Directs & Webinaires", ar: "البث المباشر والندوات", en: "Live & Webinars" },
  quiz: { fr: "Évaluation", ar: "التقييم", en: "Assessment" },
  examen: { fr: "Examen", ar: "الامتحان", en: "Exam" },
  "mon-parcours": { fr: "Mon parcours", ar: "مساري", en: "My track" },
};

function formatSlugFallback(slug: string): string {
  const cleaned = decodeURIComponent(slug).replace(/[-_]+/g, " ").trim();
  if (!cleaned) return slug;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function pickLabel(
  item: { fr: string; ar: string; en?: string },
  locale: Locale,
): string {
  if (locale === "ar") return item.ar;
  if (locale === "en" && item.en) return item.en;
  return item.fr;
}

export function buildRouteBreadcrumbs({
  pathname,
  locale,
  persona,
  roleLabel,
  base,
  items,
  tailTitle,
}: {
  pathname: string;
  locale: Locale;
  persona: Persona;
  roleLabel: string;
  base: string;
  items: SpaceNavItem[];
  tailTitle?: string | null;
}): BreadcrumbSegment[] {
  const ar = locale === "ar";
  const en = locale === "en";
  const cleanPath = (pathname || base).split("?")[0] || base;
  const parts = cleanPath.split("/").filter(Boolean);
  const routeParts = parts.slice(1);

  const coursesLabel = ar ? "دوراتي" : en ? "My courses" : "Mes formations";

  // Lesson room: /[locale]/apprendre/[slug] or /[locale]/apprendre/[slug]/quiz/[assessmentId]
  if (routeParts[0] === "apprendre" && routeParts[1]) {
    const courseLabel = tailTitle || formatSlugFallback(routeParts[1]);
    const crumbs: BreadcrumbSegment[] = [
      { label: coursesLabel, href: `/${locale}/dashboard/formations` },
    ];
    if (routeParts[2] === "quiz") {
      crumbs.push({
        label: courseLabel,
        href: `/${locale}/apprendre/${routeParts[1]}`,
      });
      crumbs.push({ label: pickLabel(EXTRA_SEGMENT_LABELS.quiz, locale) });
    } else {
      crumbs.push({ label: courseLabel });
    }
    return crumbs;
  }

  // Exact root of current space
  if (cleanPath === base) {
    const rootItem = items.find((item) => item.href === base);
    const rootPageLabel = rootItem
      ? pickLabel(rootItem, locale)
      : ar
        ? "نظرة عامة"
        : en
          ? "Overview"
          : "Vue d’ensemble";
    return [{ label: roleLabel, href: base }, { label: rootPageLabel }];
  }

  // Check if path matches a nav item cleanly
  const matchedNav = [...items]
    .filter((item) => !item.href.includes("#") && !item.href.includes("?"))
    .filter((item) => item.href !== base && (cleanPath === item.href || cleanPath.startsWith(`${item.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0];

  if (matchedNav) {
    const matchedLabel = pickLabel(matchedNav, locale);
    if (cleanPath === matchedNav.href) {
      return [{ label: roleLabel, href: base }, { label: matchedLabel }];
    }
    const subParts = cleanPath.slice(matchedNav.href.length).split("/").filter(Boolean);
    const lastSub = subParts[subParts.length - 1] ?? "";
    const knownSub = EXTRA_SEGMENT_LABELS[lastSub];
    const subLabel =
      tailTitle ||
      (knownSub
        ? pickLabel(knownSub, locale)
        : subParts.length === 1 && routeParts[1] === "messages"
          ? "Conversation"
          : formatSlugFallback(lastSub));
    if (subParts.length > 1 && EXTRA_SEGMENT_LABELS[lastSub]) {
      return [
        { label: roleLabel, href: base },
        { label: matchedLabel, href: matchedNav.href },
        { label: tailTitle || formatSlugFallback(subParts[0] ?? ""), href: `${matchedNav.href}/${subParts[0]}` },
        { label: subLabel },
      ];
    }
    return [
      { label: roleLabel, href: base },
      { label: matchedLabel, href: matchedNav.href },
      { label: subLabel },
    ];
  }

  // Shared or special routes (/mes-rendez-vous, /dashboard/notifications, /organization/[orgId], etc.)
  const lastSegment = routeParts[routeParts.length - 1] ?? "";
  if (routeParts[0] === "organization" && routeParts[1] && routeParts[1] !== "partenariat" && routeParts[1] !== "profil") {
    return [
      { label: roleLabel, href: base },
      { label: tailTitle || formatSlugFallback(routeParts[1]) },
    ];
  }

  const known = EXTRA_SEGMENT_LABELS[lastSegment];
  if (known) {
    return [{ label: roleLabel, href: base }, { label: pickLabel(known, locale) }];
  }

  const meta = SPACE_META[persona];
  const fallbackSpaceLabel = ar ? meta.roleAr : en ? meta.roleEn : meta.roleFr;
  return [
    { label: roleLabel || fallbackSpaceLabel, href: base },
    { label: tailTitle || formatSlugFallback(lastSegment) },
  ];
}
