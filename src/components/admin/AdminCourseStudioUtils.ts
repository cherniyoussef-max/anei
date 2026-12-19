import type { Locale } from "@/types";
import type { TranscriptCue } from "@/lib/lesson-transcript";

/** Formats a video/lesson duration in seconds into a human-friendly FR/AR string like "4 min 10 s". */
export function formatLessonDuration(seconds: number, locale: Locale): string {
  const ar = locale === "ar";
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0;
  if (safe === 0) return ar ? "غير محددة" : "Non définie";
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    if (m === 0 && s === 0) return ar ? `${h} س` : `${h} h`;
    if (s === 0) return ar ? `${h} س ${m} د` : `${h} h ${m} min`;
    return ar ? `${h} س ${m} د ${s} ث` : `${h} h ${m} min ${s} s`;
  }
  if (m === 0) return ar ? `${s} ث` : `${s} s`;
  if (s === 0) return ar ? `${m} د` : `${m} min`;
  return ar ? `${m} د ${s} ث` : `${m} min ${s} s`;
}

/** Formats a timestamp in seconds as M:SS (e.g. 0:05, 4:10) always LTR. */
export function formatTimestamp(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds >= 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Formats estimated seconds remaining into plain-language text. */
export function formatEtaSeconds(seconds: number | null, locale: Locale): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return "";
  const ar = locale === "ar";
  const rounded = Math.max(1, Math.round(seconds));
  if (rounded < 60) {
    return ar ? `~${rounded} ث متبقية` : `~${rounded} s restantes`;
  }
  const mins = Math.ceil(rounded / 60);
  return ar ? `~${mins} د متبقية` : `~${mins} min restantes`;
}

/** Cleans an uploaded video filename into a readable draft lesson title. */
export function cleanFilenameToLessonTitle(filename: string): string {
  const withoutExt = filename.replace(/\.[^.]+$/, "");
  const cleaned = withoutExt
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned.length < 2) return "Nouvelle leçon";
  const titled = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  return titled.slice(0, 160);
}

/** Generates a URL-safe slug from a French course title. */
export function slugifyCourseTitle(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 120)
    .replace(/-$/, "");
}

/** Moves an item in an array and computes contiguous 1-based positions. */
export function computeReorderPositions<T extends { id: string }>(
  items: readonly T[],
  fromIndex: number,
  toIndex: number,
): Array<{ id: string; position: number }> {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return items.map((item, idx) => ({ id: item.id, position: idx + 1 }));
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next.map((item, idx) => ({ id: item.id, position: idx + 1 }));
}

/** Rebuilds contiguous global lesson positions across ordered module groups. */
export function computeGroupLessonOrder(
  groups: ReadonlyArray<{ moduleId: string | null; lessonIds: readonly string[] }>,
): Array<{ id: string; moduleId: string | null; position: number }> {
  const result: Array<{ id: string; moduleId: string | null; position: number }> = [];
  let pos = 1;
  for (const group of groups) {
    for (const lessonId of group.lessonIds) {
      result.push({ id: lessonId, moduleId: group.moduleId, position: pos++ });
    }
  }
  return result;
}

/** Checks whether a lesson is missing either French or Arabic title/translation. */
export function hasMissingLessonTranslation(lesson: {
  titleFr: string;
  titleAr: string;
  descriptionFr?: string | null;
  descriptionAr?: string | null;
}): { missingFr: boolean; missingAr: boolean; hasMissing: boolean } {
  const fr = lesson.titleFr.trim();
  const ar = lesson.titleAr.trim();
  const missingFr = fr.length < 2 || (/[\u0600-\u06FF]/.test(fr) && !/[a-zA-Z]/.test(fr));
  const missingAr = ar.length < 2 || (!/[\u0600-\u06FF]/.test(ar) && /[a-zA-Z]/.test(ar));
  return {
    missingFr,
    missingAr,
    hasMissing: missingFr || missingAr,
  };
}

/** Translates a single Zod issue string into plain, beginner-friendly French/Arabic. */
function humanizeZodMessage(raw: string, locale: Locale): string {
  const ar = locale === "ar";
  const lower = raw.toLowerCase();
  if (/at least|too[_\s]?small|>=\s*\d+|\bmin\b/.test(lower)) {
    const numMatch = raw.match(/(\d+)/);
    const min = numMatch ? numMatch[1] : "2";
    return ar
      ? `هذا الحقل قصير جدًا (الحد الأدنى ${min} أحرف).`
      : `Ce texte est trop court (minimum ${min} caractères).`;
  }
  if (/at most|too[_\s]?big|<=\s*\d+|\bmax\b/.test(lower)) {
    return ar ? "هذا النص طويل جدًا." : "Ce texte dépasse la longueur maximale autorisée.";
  }
  if (/expected number|invalid[_\s]?type|\bnan\b/.test(lower)) {
    return ar ? "يُرجى إدخال قيمة رقمية صالحة." : "Veuillez saisir une valeur numérique valide.";
  }
  if (/invalid string|regex|pattern/.test(lower)) {
    return ar ? "التنسيق غير صالح." : "Le format saisi n’est pas valide.";
  }
  if (lower.includes("required")) {
    return ar ? "هذا الحقل مطلوب." : "Ce champ est requis.";
  }
  return ar ? "تحقق من قيمة هذا الحقل." : "Vérifiez la saisie de ce champ.";
}

const KNOWN_ERROR_MESSAGES: Record<string, { fr: string; ar: string; field?: string }> = {
  SLUG_EXISTS: {
    fr: "Cette adresse web est déjà utilisée par une autre formation.",
    ar: "هذا الرابط مستخدم بالفعل في دورة أخرى.",
    field: "slug",
  },
  POSITION_ALREADY_USED: {
    fr: "Cette position est déjà occupée. Actualisez la page puis réessayez.",
    ar: "هذا الترتيب مستخدم بالفعل. حدّث الصفحة وأعد المحاولة.",
  },
  POSITION_LIMIT_REACHED: {
    fr: "La limite maximale de 1000 éléments pour cette formation est atteinte.",
    ar: "تم بلوغ الحد الأقصى البالغ 1000 عنصر لهذه الدورة.",
  },
  SET_MISMATCH: {
    fr: "La liste de réorganisation ne correspond pas aux éléments actuels. Actualisez la page.",
    ar: "قائمة إعادة الترتيب لا تطابق العناصر الحالية. حدّث الصفحة.",
  },
  TRIGGER_AFTER_END: {
    fr: "L’instant choisi dépasse la durée de la vidéo.",
    ar: "يتجاوز التوقيت المحدد مدة الفيديو.",
  },
  INVALID_TRANSCRIPT: {
    fr: "Vérifiez le format VTT/SRT et les horodatages de la transcription.",
    ar: "تحقق من تنسيق الملف (VTT/SRT) والتوقيتات الزمنية.",
    field: "source",
  },
  COURSE_OBJECTIVES_REQUIRED: {
    fr: "Ajoutez au moins un objectif d’apprentissage en français et en arabe.",
    ar: "أضف هدف تعلّم واحدًا على الأقل بالفرنسية والعربية.",
    field: "objectivesFr",
  },
  ASSESSMENT_QCM_REQUIRED: {
    fr: "Ajoutez au moins une question à l’évaluation finale et publiez-la.",
    ar: "أضف سؤالاً واحدًا على الأقل إلى التقييم النهائي ثم انشره.",
  },
  ATTEMPTS_EXIST: {
    fr: "Ce quiz ne peut plus être modifié car des apprenants l’ont déjà passé.",
    ar: "لا يمكن تعديل هذا الاختبار لأن متعلمين بدؤوا المحاولة فيه.",
  },
  RATE_LIMITED: {
    fr: "Trop de modifications rapides. Patientez quelques secondes.",
    ar: "طلبات كثيرة متتالية. انتظر بضع ثوانٍ ثم أعد المحاولة.",
  },
  UNTRUSTED_ORIGIN: {
    fr: "Session expirée ou origine non reconnue. Rechargez la page.",
    ar: "انتهت الجلسة أو المصدر غير موثوق. أعد تحميل الصفحة.",
  },
};

export interface ExtractedApiErrors {
  fieldErrors: Record<string, string>;
  formError: string;
}

/** Extracts per-field errors and a clear form-level error from API JSON responses. */
export function extractApiErrors(
  body: unknown,
  locale: Locale,
  fallback?: { fr: string; ar: string },
): ExtractedApiErrors {
  const ar = locale === "ar";
  const fieldErrors: Record<string, string> = {};
  const obj = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const errorCode = typeof obj.error === "string" ? obj.error : "";

  if (obj.fieldErrors && typeof obj.fieldErrors === "object" && !Array.isArray(obj.fieldErrors)) {
    for (const [key, val] of Object.entries(obj.fieldErrors as Record<string, unknown>)) {
      if (typeof val === "string" && val.trim()) {
        fieldErrors[key] = val;
      }
    }
  }

  const issues = obj.issues as { fieldErrors?: Record<string, string[]>; formErrors?: string[] } | undefined;
  if (issues?.fieldErrors && typeof issues.fieldErrors === "object") {
    for (const [key, msgs] of Object.entries(issues.fieldErrors)) {
      if (Array.isArray(msgs) && msgs.length > 0 && !fieldErrors[key]) {
        fieldErrors[key] = humanizeZodMessage(String(msgs[0]), locale);
      }
    }
  }

  const known = KNOWN_ERROR_MESSAGES[errorCode];
  if (known?.field && !fieldErrors[known.field]) {
    fieldErrors[known.field] = ar ? known.ar : known.fr;
  }

  let formError = "";
  if (known) {
    formError = ar ? known.ar : known.fr;
  } else if (typeof obj.message === "string" && obj.message.trim()) {
    formError = obj.message;
  } else if (Object.keys(fieldErrors).length > 0) {
    formError = ar
      ? "يرجى تصحيح الحقول المحددة أدناه."
      : "Veuillez corriger les champs signalés ci-dessous.";
  } else if (issues?.formErrors?.length) {
    formError = humanizeZodMessage(String(issues.formErrors[0]), locale);
  } else {
    formError = ar
      ? (fallback?.ar ?? "تعذر الحفظ. راجع المعلومات وحاول مجددًا.")
      : (fallback?.fr ?? "Impossible d’enregistrer. Vérifiez les informations puis réessayez.");
  }

  return { fieldErrors, formError };
}

export type DraftFlashcardProposal = {
  conceptFr: string;
  conceptAr: string;
  definitionFr: string;
  definitionAr: string;
  contextScenarioFr: string | null;
  contextScenarioAr: string | null;
};

export type DraftQuestionProposal = {
  promptFr: string;
  promptAr: string;
  explanationFr: string;
  explanationAr: string;
  options: Array<{ textFr: string; textAr: string }>;
  correctIndex: number;
  timestampSeconds: number | null;
};

/**
 * Deterministically builds editable bilingual flashcard and quiz drafts
 * from transcript cues when running with the local/test AI provider.
 */
export function draftMaterialsFromTranscriptCues(
  cuesFr: TranscriptCue[],
  cuesAr: TranscriptCue[],
): { flashcards: DraftFlashcardProposal[]; questions: DraftQuestionProposal[] } {
  const primary = cuesFr.length > 0 ? cuesFr : cuesAr;
  const secondary = cuesFr.length > 0 ? cuesAr : cuesFr;
  if (!primary.length) {
    return { flashcards: [], questions: [] };
  }

  const pickIndices = primary.length >= 3
    ? [0, Math.floor(primary.length / 2), primary.length - 1]
    : primary.map((_, i) => i);

  const flashcards: DraftFlashcardProposal[] = pickIndices.slice(0, 3).map((idx, n) => {
    const cueFr = cuesFr[idx] ?? cuesFr[0];
    const cueAr = cuesAr[idx] ?? cuesAr[0];
    const frText = cueFr?.text?.trim() || (cueAr?.text?.trim() ?? `Point clé ${n + 1}`);
    const arText = cueAr?.text?.trim() || (cueFr?.text?.trim() ?? `فكرة أساسية ${n + 1}`);
    return {
      conceptFr: `Notion clé ${n + 1} (${formatTimestamp((cueFr ?? cueAr).start)})`,
      conceptAr: `مفهوم أساسي ${n + 1} (${formatTimestamp((cueAr ?? cueFr).start)})`,
      definitionFr: frText.slice(0, 400),
      definitionAr: arText.slice(0, 400),
      contextScenarioFr: null,
      contextScenarioAr: null,
    };
  });

  const questions: DraftQuestionProposal[] = pickIndices.slice(0, 2).map((idx, n) => {
    const cueFr = cuesFr[idx] ?? cuesFr[0];
    const cueAr = cuesAr[idx] ?? cuesAr[0];
    const targetCue = primary[idx] ?? primary[0];
    const distractorCue = secondary.find((_, j) => j !== idx) ?? primary.find((_, j) => j !== idx);
    const correctFr = cueFr?.text?.trim() || "Observer les faits avant d’agir.";
    const correctAr = cueAr?.text?.trim() || "ملاحظة الوقائع قبل اتخاذ القرار.";
    const wrongFr = distractorCue && cuesFr.length
      ? `Confondre avec : ${(cuesFr.find((_, j) => j !== idx)?.text ?? "une interprétation hâtive").slice(0, 120)}`
      : "Ignorer les indices observés dans la situation.";
    const wrongAr = distractorCue && cuesAr.length
      ? `الخلط مع: ${(cuesAr.find((_, j) => j !== idx)?.text ?? "تفسير متسرع").slice(0, 120)}`
      : "تجاهل المؤشرات الملاحظة في الموقف.";

    return {
      promptFr: `Vérification ${n + 1} (${formatTimestamp(targetCue.start)}) : quel point correspond à la leçon ?`,
      promptAr: `تحقق ${n + 1} (${formatTimestamp(targetCue.start)}): ما الفكرة المطابقة للدرس؟`,
      explanationFr: `Repère issu de la transcription à ${formatTimestamp(targetCue.start)} : ${correctFr}`,
      explanationAr: `مرجع من النص المزامن عند ${formatTimestamp(targetCue.start)}: ${correctAr}`,
      options: [
        { textFr: correctFr.slice(0, 240), textAr: correctAr.slice(0, 240) },
        { textFr: wrongFr.slice(0, 240), textAr: wrongAr.slice(0, 240) },
      ],
      correctIndex: 0,
      timestampSeconds: Math.max(0, Math.floor(targetCue.start)),
    };
  });

  return { flashcards, questions };
}

/** Verifies two ID lists represent the exact same non-duplicated set of records. */
export function hasExactIdSet(
  existingIds: readonly string[],
  candidateIds: readonly string[],
): boolean {
  const existingSet = new Set(existingIds);
  const candidateSet = new Set(candidateIds);
  if (existingSet.size !== existingIds.length || candidateSet.size !== candidateIds.length) {
    return false;
  }
  if (existingSet.size !== candidateSet.size) {
    return false;
  }
  for (const candidate of candidateSet) {
    if (!existingSet.has(candidate)) return false;
  }
  return true;
}

/** Clamps checkpoint trigger seconds within [0, durationSeconds] when a positive video duration is known. */
export function clampTriggerSecondsToDuration(
  seconds: number,
  durationSeconds: number,
): number {
  const upperBound = durationSeconds > 0 ? Math.floor(durationSeconds) : 86400;
  return Math.max(0, Math.min(upperBound, Math.round(seconds)));
}

export const studioSections = ["information", "programme", "lessons", "evaluation", "pricing", "publication"] as const;
export type StudioSection = typeof studioSections[number];

export function studioLabels(locale: Locale): Record<StudioSection, string> {
  return locale === "ar"
    ? { information: "المعلومات", programme: "البرنامج", lessons: "الوسائط", evaluation: "التقييمات", pricing: "السعر والوصول", publication: "النشر" }
    : { information: "Informations", programme: "Programme", lessons: "Médias", evaluation: "Évaluations", pricing: "Tarif & accès", publication: "Publication" };
}

export function studioChecklist(input: {
  objectives?: { fr?: string[]; ar?: string[] } | null;
  lessonCount: number;
  missingMedia: number;
  finalQuizReady: boolean;
  priceMillimes: number;
  published: boolean;
}) {
  const done = {
    information: Boolean(input.objectives?.fr?.some(line => line.trim()) && input.objectives?.ar?.some(line => line.trim())),
    programme: input.lessonCount > 0,
    lessons: input.lessonCount > 0 && input.missingMedia === 0,
    evaluation: input.finalQuizReady,
    pricing: Number.isInteger(input.priceMillimes) && input.priceMillimes >= 0 && input.priceMillimes <= 100_000_000,
    publication: input.published,
  };
  // Media is recommended. Existing courses can also use text-only lessons.
  const required = (["information", "programme", "evaluation", "pricing"] as const).filter(key => !done[key]);
  return { done, required, ready: required.length === 0 };
}

export function lessonFormat(lesson: {
  videoUrl?: string | null; mediaProvider: string; mediaRef?: string | null; documentUrl?: string | null;
}, questions: number) {
  if (lesson.videoUrl || (lesson.mediaProvider !== "internal" && lesson.mediaRef)) return "video";
  if (lesson.documentUrl) return "document";
  if (questions > 0) return "quiz";
  return null;
}

export function moveOutlineLesson<T extends { id: string; moduleId: string | null }>(
  groups: { id: string; moduleId: string | null; lessons: T[] }[], sourceId: string, groupId: string, targetId: string,
) {
  const source = groups.flatMap(group => group.lessons).find(lesson => lesson.id === sourceId);
  const target = groups.find(group => group.id === groupId);
  const index = target?.lessons.findIndex(lesson => lesson.id === targetId) ?? -1;
  if (!source || !target || sourceId === targetId || index < 0) return groups;
  return groups.map(group => {
    const lessons = group.lessons.filter(lesson => lesson.id !== sourceId);
    if (group === target) lessons.splice(index, 0, { ...source, moduleId: group.moduleId });
    return { ...group, lessons };
  });
}

/** Keyboard reorder shortcut used on outline rows: Alt + ArrowUp / Alt + ArrowDown. */
export function reorderShortcut(event: { key: string; altKey: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }): -1 | 1 | null {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  if (event.key === "ArrowUp") return -1;
  if (event.key === "ArrowDown") return 1;
  return null;
}
