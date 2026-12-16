import type { Persona } from "@/modules/personas/domain/permissions";
import type { Locale } from "@/types";

export interface ViewAsSpaceMeta {
  persona: Persona;
  icon: "GraduationCap" | "BookOpen" | "ShieldCheck" | "Users" | "Stethoscope" | "Building2";
  label: Record<Locale, string>;
  bannerName: Record<Locale, string>;
  description: Record<Locale, string>;
}

export const VIEW_AS_SPACES: readonly ViewAsSpaceMeta[] = [
  {
    persona: "STUDENT",
    icon: "GraduationCap",
    label: {
      fr: "Apprenant",
      ar: "متعلّم",
      en: "Learner",
    },
    bannerName: {
      fr: "Apprenant",
      ar: "المتعلّم",
      en: "Learner",
    },
    description: {
      fr: "Tableau de bord, cours inscrits et certificats",
      ar: "لوحة التعلّم، الدورات المسجّلة والشهادات",
      en: "Learning dashboard, enrolled courses and certificates",
    },
  },
  {
    persona: "TEACHER",
    icon: "BookOpen",
    label: {
      fr: "Formateur",
      ar: "مكوّن",
      en: "Trainer",
    },
    bannerName: {
      fr: "Formateur",
      ar: "المكوّن",
      en: "Trainer",
    },
    description: {
      fr: "Cohortes, classe inclusive et conseiller IA",
      ar: "المجموعات، القسم الدامج والمستشار البيداغوجي",
      en: "Cohorts, inclusive classroom and AI advisor",
    },
  },
  {
    persona: "AVS",
    icon: "ShieldCheck",
    label: {
      fr: "Accompagnant (AVS)",
      ar: "مرافق (AVS)",
      en: "Companion (AVS)",
    },
    bannerName: {
      fr: "AVS",
      ar: "المرافق",
      en: "Companion (AVS)",
    },
    description: {
      fr: "Demandes de RDV, élèves suivis et profil",
      ar: "طلبات المواعيد، التلاميذ والملف المهني",
      en: "Booking requests, assigned students and profile",
    },
  },
  {
    persona: "PARENT",
    icon: "Users",
    label: {
      fr: "Parent",
      ar: "وليّ أمر",
      en: "Parent",
    },
    bannerName: {
      fr: "Parent",
      ar: "الوليّ",
      en: "Parent",
    },
    description: {
      fr: "Enfants suivis, spécialistes et messagerie",
      ar: "متابعة الأبناء، المختصون والرسائل",
      en: "Linked children, specialists and messaging",
    },
  },
  {
    persona: "SPECIALIST",
    icon: "Stethoscope",
    label: {
      fr: "Spécialiste",
      ar: "أخصائي",
      en: "Specialist",
    },
    bannerName: {
      fr: "Spécialiste",
      ar: "الأخصائي",
      en: "Specialist",
    },
    description: {
      fr: "Patients, demandes de suivi et consultations",
      ar: "المتعلّمون، طلبات المتابعة والاستشارات",
      en: "Patients, care requests and consultations",
    },
  },
  {
    persona: "ORGANIZATION",
    icon: "Building2",
    label: {
      fr: "Institution",
      ar: "مؤسسة",
      en: "Institution",
    },
    bannerName: {
      fr: "Institution",
      ar: "المؤسسة",
      en: "Institution",
    },
    description: {
      fr: "Membres, cohortes et espace partenariat",
      ar: "الأعضاء، المجموعات وفضاء الشراكة",
      en: "Members, cohorts and partnership space",
    },
  },
] as const;

export function getViewAsSpaceMeta(persona: Persona): ViewAsSpaceMeta {
  return VIEW_AS_SPACES.find((item) => item.persona === persona) ?? VIEW_AS_SPACES[0];
}
