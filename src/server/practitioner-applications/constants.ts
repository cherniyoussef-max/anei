export const PRACTITIONER_TARGETS = ["AVS", "SPECIALIST"] as const;
export type PractitionerTarget = (typeof PRACTITIONER_TARGETS)[number];

export const APPLICATION_PATHS = ["TRACK", "EQUIVALENCE"] as const;
export type ApplicationPath = (typeof APPLICATION_PATHS)[number];

export const APPLICATION_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "DOCUMENTS_REVIEW",
  "EXAM",
  "INTERVIEW",
  "DECISION",
  "APPROVED",
  "REJECTED",
  "WITHDRAWN",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const OPEN_APPLICATION_STATUSES: readonly ApplicationStatus[] = [
  "DRAFT",
  "SUBMITTED",
  "DOCUMENTS_REVIEW",
  "EXAM",
  "INTERVIEW",
  "DECISION",
];

export const DOCUMENTS_STEP_STATUSES = ["PENDING", "IN_REVIEW", "ACCEPTED", "REJECTED"] as const;
export type DocumentsStepStatus = (typeof DOCUMENTS_STEP_STATUSES)[number];

export const EXAM_STEP_STATUSES = ["NOT_STARTED", "ASSIGNED", "PASSED", "FAILED"] as const;
export type ExamStepStatus = (typeof EXAM_STEP_STATUSES)[number];

export const INTERVIEW_STEP_STATUSES = ["NOT_SCHEDULED", "SCHEDULED", "PASSED", "FAILED"] as const;
export type InterviewStepStatus = (typeof INTERVIEW_STEP_STATUSES)[number];

export const DOCUMENT_TYPES = ["ID", "DIPLOMA", "LICENCE", "CRIMINAL_RECORD_B3", "OTHER"] as const;
export type ApplicationDocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_STATUSES = ["PENDING", "ACCEPTED", "REJECTED"] as const;
export type ApplicationDocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const ALLOWED_DOCUMENT_MIMES = ["application/pdf", "image/jpeg", "image/png"] as const;
export type AllowedDocumentMime = (typeof ALLOWED_DOCUMENT_MIMES)[number];

export const APPROVAL_STATUSES = ["ACTIVE", "RENEWAL_DUE", "SUSPENDED"] as const;
export type PractitionerApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const RENEWAL_REMINDER_STEPS = ["DAYS_30", "DAYS_7", "DAYS_0", "B3_EXPIRED"] as const;
export type RenewalReminderStep = (typeof RENEWAL_REMINDER_STEPS)[number];

export const PRACTITIONER_LEVELS = [1, 2, 3] as const;
export type PractitionerLevelNumber = (typeof PRACTITIONER_LEVELS)[number];

/** Canonical FR/AR/EN practitioner level labels in one place (easy to rename later). */
export const PRACTITIONER_LEVEL_LABELS: Record<
  PractitionerLevelNumber,
  { fr: string; ar: string; en: string }
> = {
  1: { fr: "Niveau 1 · Junior", ar: "المستوى 1 · مبتدئ", en: "Level 1 · Junior" },
  2: { fr: "Niveau 2 · Confirmé", ar: "المستوى 2 · مؤكد", en: "Level 2 · Confirmed" },
  3: { fr: "Niveau 3 · Expert", ar: "المستوى 3 · خبير", en: "Level 3 · Expert" },
};

export const DOCUMENT_TYPE_LABELS: Record<
  ApplicationDocumentType,
  { fr: string; ar: string; en: string }
> = {
  ID: { fr: "Pièce d'identité (CIN / Passeport)", ar: "بطاقة التعريف الوطنية أو جواز السفر", en: "National ID / Passport" },
  DIPLOMA: { fr: "Diplôme ou attestation de formation", ar: "الشهادة العلمية أو شهادة التكوين", en: "Diploma / Degree" },
  LICENCE: { fr: "Autorisation d'exercice / Ordre", ar: "رخصة الممارسة المهنية", en: "Practice Licence" },
  CRIMINAL_RECORD_B3: { fr: "Bulletin n°3 (Casier judiciaire)", ar: "بطاقة السوابق العدلية (عدد 3)", en: "Criminal Record (B3)" },
  OTHER: { fr: "Autre pièce justificative", ar: "وثيقة إثبات أخرى", en: "Other Supporting Document" },
};

export const SPECIALIST_CATEGORIES: ReadonlyArray<{
  value: string;
  fr: string;
  ar: string;
  en: string;
}> = [
  { value: "Orthophoniste", fr: "Orthophoniste", ar: "مختص في تقويم النطق", en: "Speech Therapist" },
  { value: "Psychologue", fr: "Psychologue", ar: "أخصائي نفساني", en: "Psychologist" },
  { value: "Ergothérapeute", fr: "Ergothérapeute", ar: "مختص في العلاج الوظيفي", en: "Occupational Therapist" },
  { value: "Psychomotricien", fr: "Psychomotricien", ar: "مختص في التأهيل الحركي النفسي", en: "Psychomotor Therapist" },
  { value: "Éducateur spécialisé", fr: "Éducateur spécialisé", ar: "مربي مختص", en: "Special Educator" },
  { value: "Neuropsychologue", fr: "Neuropsychologue", ar: "أخصائي علم النفس العصبي", en: "Neuropsychologist" },
];

export const APPLICATION_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const APPLICATION_REAPPLY_COOLDOWN_DAYS = 30;
export const DEFAULT_DOCUMENT_RETENTION_DAYS_AFTER_CLOSE = 90;
export const RENEWAL_WARNING_DAYS = 30;
export const RENEWAL_REMINDER_THRESHOLDS_DAYS = [30, 7, 0] as const;
export const DOCUMENT_SIGNED_URL_TTL_SECONDS = 120;

export function getDocumentRetentionDaysAfterClose(): number {
  const raw = process.env.APPLICATION_DOCUMENT_RETENTION_DAYS;
  if (!raw) return DEFAULT_DOCUMENT_RETENTION_DAYS_AFTER_CLOSE;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 3650
    ? parsed
    : DEFAULT_DOCUMENT_RETENTION_DAYS_AFTER_CLOSE;
}

export function getPractitionerLevelLabel(level: number | null | undefined, locale: "fr" | "ar" | "en" = "fr"): string | null {
  if (level !== 1 && level !== 2 && level !== 3) return null;
  return PRACTITIONER_LEVEL_LABELS[level][locale];
}
