import type { Locale } from "@/types";
import {
  hasPersonaFeature,
  type Persona,
  type PersonaFeature,
} from "./permissions";

export type SpaceIconName =
  | "LayoutDashboard"
  | "Users"
  | "Contact"
  | "UserCheck"
  | "Inbox"
  | "MessageSquare"
  | "GraduationCap"
  | "BookOpen"
  | "CalendarDays"
  | "FileCheck2"
  | "IdCard"
  | "Award"
  | "Video"
  | "Route"
  | "Stethoscope"
  | "Building2";

export type SpaceNavItemDescriptor = {
  feature: PersonaFeature;
  path: string;
  icon: SpaceIconName;
  fr: string;
  ar: string;
  en: string;
  shortFr: string;
  shortAr: string;
  shortEn: string;
  bottomTab?: boolean;
  isHashSection?: boolean;
  matchExact?: boolean;
};

export type SpaceNavItem = {
  href: string;
  icon: SpaceIconName;
  fr: string;
  ar: string;
  en: string;
  shortFr: string;
  shortAr: string;
  shortEn: string;
  bottomTab: boolean;
  isHashSection?: boolean;
  matchExact?: boolean;
};

export const SPACE_META: Record<
  Persona,
  {
    roleFr: string;
    roleAr: string;
    roleEn: string;
    navLabelFr: string;
    navLabelAr: string;
    navLabelEn: string;
    basePath: string;
  }
> = {
  STUDENT: {
    roleFr: "Espace Apprenant",
    roleAr: "مساحة المتعلّم",
    roleEn: "Learning Space",
    navLabelFr: "Navigation de l’espace apprenant",
    navLabelAr: "التنقل في مساحة المتعلم",
    navLabelEn: "Learning space navigation",
    basePath: "/dashboard",
  },
  TEACHER: {
    roleFr: "Espace formateur",
    roleAr: "مساحة المكوّن",
    roleEn: "Teacher Space",
    navLabelFr: "Navigation de l’espace formateur",
    navLabelAr: "التنقل في مساحة المكوّن",
    navLabelEn: "Teacher space navigation",
    basePath: "/teacher",
  },
  AVS: {
    roleFr: "Espace AVS",
    roleAr: "مساحة مرافق الحياة المدرسية",
    roleEn: "AVS Space",
    navLabelFr: "Navigation de l’espace AVS",
    navLabelAr: "التنقل في مساحة المرافق",
    navLabelEn: "AVS space navigation",
    basePath: "/avs/espace",
  },
  PARENT: {
    roleFr: "Espace parent",
    roleAr: "مساحة الوالدين",
    roleEn: "Parent Space",
    navLabelFr: "Navigation de l’espace parent",
    navLabelAr: "التنقل في مساحة الوالدين",
    navLabelEn: "Parent space navigation",
    basePath: "/parent",
  },
  SPECIALIST: {
    roleFr: "Espace spécialiste",
    roleAr: "مساحة الأخصائي",
    roleEn: "Specialist Space",
    navLabelFr: "Navigation de l’espace spécialiste",
    navLabelAr: "التنقل في مساحة الأخصائي",
    navLabelEn: "Specialist space navigation",
    basePath: "/specialist",
  },
  ORGANIZATION: {
    roleFr: "Espace organisation",
    roleAr: "مساحة المؤسسة",
    roleEn: "Organization Space",
    navLabelFr: "Navigation de l’espace organisation",
    navLabelAr: "التنقل في مساحة المؤسسة",
    navLabelEn: "Organization space navigation",
    basePath: "/organization",
  },
};

export const SPACE_NAV_DESCRIPTORS: Record<Persona, readonly SpaceNavItemDescriptor[]> = {
  STUDENT: [
    {
      feature: "student.dashboard",
      path: "/dashboard",
      icon: "LayoutDashboard",
      fr: "Tableau de bord",
      ar: "لوحة التحكم",
      en: "Dashboard",
      shortFr: "Accueil",
      shortAr: "الرئيسية",
      shortEn: "Home",
      bottomTab: true,
    },
    {
      feature: "student.tracks",
      path: "/dashboard/parcours",
      icon: "Route",
      fr: "Mon parcours",
      ar: "مساري",
      en: "My track",
      shortFr: "Parcours",
      shortAr: "مساري",
      shortEn: "Track",
    },
    {
      feature: "student.courses",
      path: "/dashboard/formations",
      icon: "GraduationCap",
      fr: "Mes formations",
      ar: "دوراتي",
      en: "My courses",
      shortFr: "Formations",
      shortAr: "دوراتي",
      shortEn: "Courses",
      bottomTab: true,
    },
    {
      feature: "student.live",
      path: "/learning/live",
      icon: "Video",
      fr: "Directs & Webinaires",
      ar: "البث المباشر والندوات",
      en: "Live & Webinars",
      shortFr: "Directs",
      shortAr: "مباشر",
      shortEn: "Live",
      bottomTab: true,
    },
    {
      feature: "student.resources",
      path: "/dashboard/ressources",
      icon: "BookOpen",
      fr: "Mes ressources",
      ar: "مواردي",
      en: "My resources",
      shortFr: "Ressources",
      shortAr: "مواردي",
      shortEn: "Resources",
    },
    {
      feature: "student.certificates",
      path: "/dashboard/certificats",
      icon: "Award",
      fr: "Mes certificats",
      ar: "شهاداتي",
      en: "My certificates",
      shortFr: "Certificats",
      shortAr: "شهاداتي",
      shortEn: "Certificates",
      bottomTab: true,
    },
    {
      feature: "student.application",
      path: "/candidature",
      icon: "FileCheck2",
      fr: "Ma candidature",
      ar: "طلبي",
      en: "My application",
      shortFr: "Candidature",
      shortAr: "طلبي",
      shortEn: "Apply",
    },
    {
      feature: "student.public_cv",
      path: "/dashboard/cv-public",
      icon: "IdCard",
      fr: "Mon CV public",
      ar: "سيرتي العامة",
      en: "My public CV",
      shortFr: "CV public",
      shortAr: "سيرتي",
      shortEn: "Public CV",
    },
    {
      feature: "student.profile",
      path: "/dashboard/profil",
      icon: "UserCheck",
      fr: "Profil",
      ar: "الملف الشخصي",
      en: "Profile",
      shortFr: "Profil",
      shortAr: "الملف",
      shortEn: "Profile",
    },
  ],
  TEACHER: [
    {
      feature: "teacher.overview",
      path: "/teacher",
      icon: "LayoutDashboard",
      fr: "Vue d’ensemble",
      ar: "نظرة عامة",
      en: "Overview",
      shortFr: "Accueil",
      shortAr: "الرئيسية",
      shortEn: "Home",
      bottomTab: true,
    },
    {
      feature: "teacher.cohorts",
      path: "/teacher/cohortes",
      icon: "BookOpen",
      fr: "Mes cohortes",
      ar: "المجموعات",
      en: "Cohorts",
      shortFr: "Cohortes",
      shortAr: "المجموعات",
      shortEn: "Cohorts",
      bottomTab: true,
    },
    {
      feature: "teacher.inclusive_class",
      path: "/teacher/classe-inclusive",
      icon: "Users",
      fr: "Classe inclusive",
      ar: "القسم الدامج",
      en: "Inclusive class",
      shortFr: "Classe",
      shortAr: "القسم",
      shortEn: "Class",
      bottomTab: true,
    },
    {
      feature: "teacher.assistant",
      path: "/teacher/assistant",
      icon: "MessageSquare",
      fr: "Conseiller IA",
      ar: "المستشار البيداغوجي",
      en: "Assistant",
      shortFr: "Assistant",
      shortAr: "المستشار",
      shortEn: "Assistant",
      bottomTab: true,
    },
    {
      feature: "teacher.profile",
      path: "/teacher/profil",
      icon: "UserCheck",
      fr: "Profil",
      ar: "الملف الشخصي",
      en: "Profile",
      shortFr: "Profil",
      shortAr: "الملف",
      shortEn: "Profile",
    },
  ],
  AVS: [
    {
      feature: "avs.overview",
      path: "/avs/espace",
      icon: "LayoutDashboard",
      fr: "Vue d’ensemble",
      ar: "نظرة عامة",
      en: "Overview",
      shortFr: "Accueil",
      shortAr: "الرئيسية",
      shortEn: "Home",
      bottomTab: true,
    },
    {
      feature: "avs.availability",
      path: "/avs/espace/disponibilites",
      icon: "CalendarDays",
      fr: "Disponibilités",
      ar: "التوافر والمواعيد",
      en: "Availability",
      shortFr: "Disponibilités",
      shortAr: "التوافر",
      shortEn: "Availability",
      bottomTab: true,
    },
    {
      feature: "avs.overview",
      path: "/avs/espace#avs-booking-manager",
      icon: "Inbox",
      fr: "Réservations",
      ar: "طلبات الحجز",
      en: "Bookings",
      shortFr: "Réservations",
      shortAr: "الحجوزات",
      shortEn: "Bookings",
      bottomTab: true,
      isHashSection: true,
    },
    {
      feature: "avs.public_cv",
      path: "/avs/espace/cv-public",
      icon: "IdCard",
      fr: "Mon CV public",
      ar: "سيرتي العامة",
      en: "My public CV",
      shortFr: "CV public",
      shortAr: "سيرتي",
      shortEn: "Public CV",
    },
    {
      feature: "avs.directory",
      path: "/avs",
      icon: "Contact",
      fr: "Annuaire public",
      ar: "الدليل العام",
      en: "Public directory",
      shortFr: "Annuaire",
      shortAr: "الدليل",
      shortEn: "Directory",
      matchExact: true,
    },
    {
      feature: "avs.profile",
      path: "/avs/espace/profil",
      icon: "UserCheck",
      fr: "Profil",
      ar: "الملف الشخصي",
      en: "Profile",
      shortFr: "Profil",
      shortAr: "الملف",
      shortEn: "Profile",
      bottomTab: true,
    },
  ],
  PARENT: [
    {
      feature: "parent.overview",
      path: "/parent",
      icon: "LayoutDashboard",
      fr: "Vue d’ensemble",
      ar: "نظرة عامة",
      en: "Overview",
      shortFr: "Accueil",
      shortAr: "الرئيسية",
      shortEn: "Home",
      bottomTab: true,
    },
    {
      feature: "parent.children",
      path: "/parent/enfants",
      icon: "Users",
      fr: "Mes enfants",
      ar: "أبنائي",
      en: "My children",
      shortFr: "Enfants",
      shortAr: "أبنائي",
      shortEn: "Children",
      bottomTab: true,
    },
    {
      feature: "parent.specialists",
      path: "/parent/specialistes",
      icon: "Stethoscope",
      fr: "Spécialistes",
      ar: "المختصون",
      en: "Specialists",
      shortFr: "Spécialistes",
      shortAr: "المختصون",
      shortEn: "Specialists",
      bottomTab: true,
    },
    {
      feature: "parent.appointments",
      path: "/mes-rendez-vous",
      icon: "CalendarDays",
      fr: "Mes rendez-vous",
      ar: "مواعيدي",
      en: "Appointments",
      shortFr: "Rendez-vous",
      shortAr: "مواعيدي",
      shortEn: "Visits",
      bottomTab: true,
    },
    {
      feature: "parent.courses",
      path: "/parent/formations",
      icon: "GraduationCap",
      fr: "Formations",
      ar: "الدورات والورشات",
      en: "Courses",
      shortFr: "Formations",
      shortAr: "الدورات",
      shortEn: "Courses",
    },
    {
      feature: "parent.library",
      path: "/parent/bibliotheque",
      icon: "BookOpen",
      fr: "Bibliothèque",
      ar: "المكتبة التربوية",
      en: "Library",
      shortFr: "Bibliothèque",
      shortAr: "المكتبة",
      shortEn: "Library",
    },
    {
      feature: "parent.messages",
      path: "/parent/messages",
      icon: "MessageSquare",
      fr: "Messagerie",
      ar: "الرسائل",
      en: "Messages",
      shortFr: "Messages",
      shortAr: "الرسائل",
      shortEn: "Messages",
    },
    {
      feature: "parent.profile",
      path: "/parent/profil",
      icon: "UserCheck",
      fr: "Profil",
      ar: "الملف الشخصي",
      en: "Profile",
      shortFr: "Profil",
      shortAr: "الملف",
      shortEn: "Profile",
    },
  ],
  SPECIALIST: [
    {
      feature: "specialist.overview",
      path: "/specialist",
      icon: "LayoutDashboard",
      fr: "Vue d’ensemble",
      ar: "نظرة عامة",
      en: "Overview",
      shortFr: "Accueil",
      shortAr: "الرئيسية",
      shortEn: "Home",
      bottomTab: true,
    },
    {
      feature: "specialist.patients",
      path: "/specialist/patients",
      icon: "Users",
      fr: "Patients",
      ar: "المتعلّمون",
      en: "Patients",
      shortFr: "Patients",
      shortAr: "المتعلّمون",
      shortEn: "Patients",
      bottomTab: true,
    },
    {
      feature: "specialist.requests",
      path: "/specialist/demandes",
      icon: "Inbox",
      fr: "Demandes de suivi",
      ar: "طلبات المتابعة",
      en: "Requests",
      shortFr: "Demandes",
      shortAr: "الطلبات",
      shortEn: "Requests",
      bottomTab: true,
    },
    {
      feature: "specialist.consultations",
      path: "/specialist/consultations",
      icon: "Stethoscope",
      fr: "Consultations",
      ar: "الاستشارات",
      en: "Consultations",
      shortFr: "Consultations",
      shortAr: "الاستشارات",
      shortEn: "Consultations",
      bottomTab: true,
    },
    {
      feature: "specialist.availability",
      path: "/specialist/disponibilites",
      icon: "CalendarDays",
      fr: "Disponibilités",
      ar: "التوافر والمواعيد",
      en: "Availability",
      shortFr: "Disponibilités",
      shortAr: "التوافر",
      shortEn: "Availability",
    },
    {
      feature: "specialist.interventions",
      path: "/specialist/interventions",
      icon: "Contact",
      fr: "Interventions",
      ar: "التدخلات",
      en: "Interventions",
      shortFr: "Interventions",
      shortAr: "التدخلات",
      shortEn: "Interventions",
    },
    {
      feature: "specialist.messages",
      path: "/specialist/messages",
      icon: "MessageSquare",
      fr: "Messagerie",
      ar: "الرسائل",
      en: "Messages",
      shortFr: "Messages",
      shortAr: "الرسائل",
      shortEn: "Messages",
    },
    {
      feature: "specialist.public_cv",
      path: "/specialist/cv-public",
      icon: "IdCard",
      fr: "Mon CV public",
      ar: "سيرتي العامة",
      en: "My public CV",
      shortFr: "CV public",
      shortAr: "سيرتي",
      shortEn: "Public CV",
    },
    {
      feature: "specialist.profile",
      path: "/specialist/profil",
      icon: "UserCheck",
      fr: "Profil",
      ar: "الملف الشخصي",
      en: "Profile",
      shortFr: "Profil",
      shortAr: "الملف",
      shortEn: "Profile",
    },
  ],
  ORGANIZATION: [
    {
      feature: "organization.overview",
      path: "/organization",
      icon: "LayoutDashboard",
      fr: "Vue d’ensemble",
      ar: "نظرة عامة",
      en: "Overview",
      shortFr: "Accueil",
      shortAr: "الرئيسية",
      shortEn: "Home",
      bottomTab: true,
    },
    {
      feature: "organization.partnership",
      path: "/organization/partenariat",
      icon: "Contact",
      fr: "Partenariat",
      ar: "الشراكة",
      en: "Partnership",
      shortFr: "Partenariat",
      shortAr: "الشراكة",
      shortEn: "Partnership",
      bottomTab: true,
    },
    {
      feature: "organization.partnership",
      path: "/organization/partenariat?tab=track",
      icon: "Inbox",
      fr: "Demandes",
      ar: "الطلبات",
      en: "Requests",
      shortFr: "Demandes",
      shortAr: "الطلبات",
      shortEn: "Requests",
      bottomTab: true,
    },
    {
      feature: "organization.profile",
      path: "/organization/profil",
      icon: "UserCheck",
      fr: "Profil",
      ar: "الملف الشخصي",
      en: "Profile",
      shortFr: "Profil",
      shortAr: "الملف",
      shortEn: "Profile",
      bottomTab: true,
    },
  ],
};

export function getSpaceNavigation(
  locale: Locale | string,
  persona: Persona,
  options?: { hasOrganizationPersona?: boolean; firstOrgId?: string },
): {
  items: SpaceNavItem[];
  bottomTabs: SpaceNavItem[];
  moreItems: SpaceNavItem[];
} {
  const filtered = SPACE_NAV_DESCRIPTORS[persona]
    .filter((item) => hasPersonaFeature(persona, item.feature, options))
    .map((item): SpaceNavItem => ({
      href: `/${locale}${item.path}`,
      icon: item.icon,
      fr: item.fr,
      ar: item.ar,
      en: item.en,
      shortFr: item.shortFr,
      shortAr: item.shortAr,
      shortEn: item.shortEn,
      bottomTab: Boolean(item.bottomTab),
      isHashSection: item.isHashSection,
      matchExact: item.matchExact,
    }));

  if (persona === "ORGANIZATION" && options?.firstOrgId) {
    const orgTeamHref = `/${locale}/organization/${encodeURIComponent(options.firstOrgId)}`;
    if (!filtered.some((i) => i.href === orgTeamHref)) {
      filtered.splice(1, 0, {
        href: orgTeamHref,
        icon: "Building2",
        fr: "Équipe & Cohortes",
        ar: "الفريق والمجموعات",
        en: "Team & Cohorts",
        shortFr: "Équipe",
        shortAr: "الفريق",
        shortEn: "Team",
        bottomTab: !options.hasOrganizationPersona,
      });
    }
  }

  const bottomTabs = filtered.filter((item) => item.bottomTab).slice(0, 4);
  const bottomSet = new Set(bottomTabs.map((item) => item.href));
  const moreItems = filtered.filter((item) => !bottomSet.has(item.href));

  return {
    items: filtered,
    bottomTabs,
    moreItems,
  };
}
