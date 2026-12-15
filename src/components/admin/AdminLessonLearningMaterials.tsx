"use client";

import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronUp, GripVertical, Sparkles, Trash2 } from "lucide-react";
import { formatLessonTranscript, type TranscriptCue } from "@/lib/lesson-transcript";
import type { LessonLearningData } from "@/server/queries/learning-experience";
import type { Locale } from "@/types";
import { AdminCourseBilingualField } from "@/components/admin/AdminCourseBilingualField";
import {
  computeReorderPositions,
  extractApiErrors,
  formatTimestamp,
  type DraftFlashcardProposal,
  type DraftQuestionProposal,
} from "@/components/admin/AdminCourseStudioUtils";

export type PracticeQuestion = {
  id: string;
  type: string;
  promptFr: string;
  promptAr: string;
  explanationFr: string;
  explanationAr: string;
  timestampSeconds: number | null;
  options: { id: string; textFr: string; textAr: string }[];
  correctOptionIds: string[];
};

type Flashcard = LessonLearningData["flashcards"][number];

type SaveResult = { ok: boolean; fieldErrors?: Record<string, string>; formError?: string };
type SaveFn = (payload: object) => Promise<SaveResult>;

function MaterialForm({
  locale,
  lessonId,
  children,
  name,
  onSuccess,
}: {
  locale: Locale;
  lessonId: string;
  name: string;
  onSuccess?: () => void;
  children: (save: SaveFn, status: { busy: boolean; message: string; error: boolean; fieldErrors: Record<string, string> }) => ReactNode;
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const [status, setStatus] = useState<{
    busy: boolean;
    message: string;
    error: boolean;
    fieldErrors: Record<string, string>;
  }>({ busy: false, message: "", error: false, fieldErrors: {} });

  async function save(payload: object): Promise<SaveResult> {
    setStatus({ busy: true, message: "", error: false, fieldErrors: {} });
    try {
      const response = await fetch(`/api/admin/lessons/${lessonId}/learning-material`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const extracted = extractApiErrors(result, locale);
        setStatus({
          busy: false,
          error: true,
          message: extracted.formError,
          fieldErrors: extracted.fieldErrors,
        });
        return { ok: false, fieldErrors: extracted.fieldErrors, formError: extracted.formError };
      }
      router.refresh();
      setStatus({
        busy: false,
        error: false,
        message: ar ? "تم الحفظ." : "Enregistré.",
        fieldErrors: {},
      });
      onSuccess?.();
      return { ok: true };
    } catch {
      const msg = ar ? "تعذّر الاتصال. أعد المحاولة." : "Connexion interrompue. Réessayez.";
      setStatus({ busy: false, error: true, message: msg, fieldErrors: {} });
      return { ok: false, formError: msg };
    }
  }

  return (
    <div className="space-y-2" aria-label={name}>
      {children(save, status)}
      {status.message ? (
        <p role={status.error ? "alert" : "status"} className={status.error ? "studio-field-error" : "success-inline text-xs"}>
          {status.message}
        </p>
      ) : null}
    </div>
  );
}

function TranscriptEditor({
  language,
  ar,
  initial,
  save,
  busy,
  fieldErrors,
}: {
  language: "fr" | "ar";
  ar: boolean;
  initial?: TranscriptCue[];
  save: SaveFn;
  busy: boolean;
  fieldErrors: Record<string, string>;
}) {
  const id = useId();
  const [source, setSource] = useState(initial?.length ? formatLessonTranscript(initial) : "");
  const [fileError, setFileError] = useState(false);
  const languageLabel = language === "ar" ? "العربية" : "Français";

  return (
    <form
      className="admin-course-form space-y-3 min-w-0 max-w-full"
      onSubmit={(e) => {
        e.preventDefault();
        void save({ kind: "transcript", language, source });
      }}
      noValidate
    >
      <label className="grid gap-1 min-w-0 max-w-full">
        <span className="text-xs font-semibold text-slate-700">
          {ar ? "استيراد ملف VTT أو SRT" : "Importer un fichier VTT ou SRT"} · {languageLabel}
        </span>
        <input
          type="file"
          accept=".vtt,.srt,text/vtt"
          className="w-full max-w-full min-w-0 text-xs"
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0];
            if (!file) return;
            setFileError(false);
            try {
              if (file.size > 272000) throw new Error("TOO_LARGE");
              const content = await file.text();
              if (content.length > 72000) throw new Error("TOO_LARGE");
              setSource(content);
            } catch {
              setFileError(true);
            }
          }}
        />
      </label>
      {fileError && (
        <p role="alert" className="studio-field-error">
          {ar ? "الملف كبير جدًا أو غير قابل للقراءة." : "Le fichier est trop volumineux ou illisible."}
        </p>
      )}
      <div className="grid gap-1 min-w-0 max-w-full">
        <label htmlFor={id} className="text-xs font-semibold text-slate-700">
          <span>
            {ar ? "النص مع التوقيت" : "Texte horodaté"} · {languageLabel}
          </span>
        </label>
        <textarea
          id={id}
          name="source"
          className={fieldErrors.source ? "studio-input is-invalid" : "studio-input"}
          dir="ltr"
          lang={language}
          rows={5}
          value={source}
          onChange={(e) => setSource(e.target.value)}
          maxLength={72000}
          aria-invalid={Boolean(fieldErrors.source) || undefined}
          required
        />
        {fieldErrors.source ? (
          <p role="alert" className="studio-field-error">
            {fieldErrors.source}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary min-h-11" disabled={busy || !source.trim()}>
          {ar ? "حفظ النص" : "Enregistrer la transcription"}
        </button>
        {initial?.length ? (
          <button
            className="btn btn-ghost min-h-11"
            type="button"
            disabled={busy}
            onClick={() => {
              if (window.confirm(ar ? "هل تريد إزالة هذا النص؟" : "Retirer cette transcription ?")) {
                void save({ kind: "transcript", language, source: null });
              }
            }}
          >
            {ar ? "إزالة النص" : "Retirer la transcription"}
          </button>
        ) : null}
      </div>
    </form>
  );
}

function QuestionEditor({
  locale,
  question,
  draftProposal,
  save,
  busy,
  serverFieldErrors,
  onDiscardDraft,
  transcriptCues,
}: {
  locale: Locale;
  question?: PracticeQuestion;
  draftProposal?: DraftQuestionProposal;
  save: SaveFn;
  busy: boolean;
  serverFieldErrors: Record<string, string>;
  onDiscardDraft?: () => void;
  transcriptCues?: TranscriptCue[];
}) {
  const ar = locale === "ar";
  const formRef = useRef<HTMLFormElement>(null);

  const initialOptions = question
    ? question.options.map((o) => ({ textFr: o.textFr, textAr: o.textAr }))
    : draftProposal
    ? draftProposal.options
    : [
        { textFr: "", textAr: "" },
        { textFr: "", textAr: "" },
      ];

  const [promptFr, setPromptFr] = useState(question?.promptFr ?? draftProposal?.promptFr ?? "");
  const [promptAr, setPromptAr] = useState(question?.promptAr ?? draftProposal?.promptAr ?? "");
  const [explanationFr, setExplanationFr] = useState(
    question?.explanationFr ?? draftProposal?.explanationFr ?? "",
  );
  const [explanationAr, setExplanationAr] = useState(
    question?.explanationAr ?? draftProposal?.explanationAr ?? "",
  );
  const [options, setOptions] = useState(initialOptions);
  const [correctIndex, setCorrectIndex] = useState<string>(() => {
    if (question) {
      const idx = question.options.findIndex((o) => question.correctOptionIds.includes(o.id));
      return idx >= 0 ? String(idx) : "0";
    }
    if (draftProposal) return String(draftProposal.correctIndex);
    return "";
  });
  const [timestampSeconds, setTimestampSeconds] = useState<number | null>(
    question?.timestampSeconds ?? draftProposal?.timestampSeconds ?? null,
  );
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});

  const mergedErrors = { ...localErrors, ...serverFieldErrors };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!promptFr.trim()) errs.promptFr = ar ? "أدخل السؤال بالفرنسية." : "Saisissez la question en français.";
    if (!promptAr.trim()) errs.promptAr = ar ? "أدخل السؤال بالعربية." : "Saisissez la question en arabe.";
    options.forEach((opt, i) => {
      if (!opt.textFr.trim()) errs[`fr-${i}`] = ar ? "أكمل الخيار بالفرنسية." : "Complétez l’option en français.";
      if (!opt.textAr.trim()) errs[`ar-${i}`] = ar ? "أكمل الخيار بالعربية." : "Complétez l’option en arabe.";
    });
    if (correctIndex === "") {
      errs.correct = ar ? "اختر الإجابة الصحيحة." : "Sélectionnez la bonne réponse.";
    }
    if (!explanationFr.trim()) {
      errs.explanationFr = ar ? "أدخل التفسير بالفرنسية." : "Expliquez la réponse en français.";
    }
    if (!explanationAr.trim()) {
      errs.explanationAr = ar ? "أدخل التفسير بالعربية." : "Expliquez la réponse en arabe.";
    }

    if (Object.keys(errs).length) {
      setLocalErrors(errs);
      const firstKey = Object.keys(errs)[0];
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>(`[name="${firstKey}"]`)?.focus());
      return;
    }

    setLocalErrors({});
    const result = await save({
      kind: "question",
      questionId: question?.id,
      promptFr: promptFr.trim(),
      promptAr: promptAr.trim(),
      explanationFr: explanationFr.trim(),
      explanationAr: explanationAr.trim(),
      options: options.map((o) => ({ textFr: o.textFr.trim(), textAr: o.textAr.trim() })),
      correctIndex: Number(correctIndex),
      timestampSeconds,
    });

    if (result.ok && !question) {
      if (draftProposal && onDiscardDraft) {
        onDiscardDraft();
      } else {
        setPromptFr("");
        setPromptAr("");
        setExplanationFr("");
        setExplanationAr("");
        setOptions([
          { textFr: "", textAr: "" },
          { textFr: "", textAr: "" },
        ]);
        setCorrectIndex("");
        setTimestampSeconds(null);
      }
    }
  }

  return (
    <form ref={formRef} className="admin-course-form space-y-4" onSubmit={submit} noValidate>
      <AdminCourseBilingualField
        locale={locale}
        nameFr="promptFr"
        nameAr="promptAr"
        labelFr={ar ? "السؤال (بالفرنسية)" : "Question (FR)"}
        labelAr={ar ? "السؤال (بالعربية)" : "Question (AR)"}
        valueFr={promptFr}
        valueAr={promptAr}
        onChangeFr={setPromptFr}
        onChangeAr={setPromptAr}
        errorFr={mergedErrors.promptFr}
        errorAr={mergedErrors.promptAr}
        maxLength={600}
        required
      />

      {options.map((opt, index) => (
        <fieldset key={index} className="min-w-0 rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
          <legend className="text-xs font-semibold text-slate-800 px-1">
            {ar ? "الخيار" : "Option"} {index + 1}
          </legend>
          <AdminCourseBilingualField
            locale={locale}
            nameFr={`fr-${index}`}
            nameAr={`ar-${index}`}
            labelFr={ar ? `النص (بالفرنسية)` : `Texte (FR)`}
            labelAr={ar ? `النص (بالعربية)` : `Texte (AR)`}
            valueFr={opt.textFr}
            valueAr={opt.textAr}
            onChangeFr={(val) =>
              setOptions((prev) => prev.map((item, i) => (i === index ? { ...item, textFr: val } : item)))
            }
            onChangeAr={(val) =>
              setOptions((prev) => prev.map((item, i) => (i === index ? { ...item, textAr: val } : item)))
            }
            errorFr={mergedErrors[`fr-${index}`]}
            errorAr={mergedErrors[`ar-${index}`]}
            maxLength={300}
            required
          />
        </fieldset>
      ))}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-secondary btn-sm min-h-10"
          disabled={options.length >= 6}
          onClick={() => setOptions((prev) => [...prev, { textFr: "", textAr: "" }])}
        >
          {ar ? "إضافة خيار" : "Ajouter une option"}
        </button>
        {options.length > 2 && (
          <button
            type="button"
            className="btn btn-ghost btn-sm min-h-10"
            onClick={() => {
              setOptions((prev) => prev.slice(0, -1));
              if (Number(correctIndex) >= options.length - 1) setCorrectIndex("0");
            }}
          >
            {ar ? "حذف الخيار الأخير" : "Retirer la dernière option"}
          </button>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "الخيار الصحيح" : "Bonne réponse"}</span>
          <select
            name="correct"
            className={mergedErrors.correct ? "studio-input is-invalid" : "studio-input"}
            value={correctIndex}
            onChange={(e) => setCorrectIndex(e.target.value)}
            required
          >
            <option value="" disabled>
              {ar ? "اختر الإجابة" : "Choisir une réponse"}
            </option>
            {options.map((_, index) => (
              <option key={index} value={String(index)}>
                {ar ? "الخيار" : "Option"} {index + 1}
              </option>
            ))}
          </select>
          {mergedErrors.correct ? <p role="alert" className="studio-field-error">{mergedErrors.correct}</p> : null}
        </label>

        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">
            {ar ? "مقطع المراجعة في الفيديو (اختياري)" : "Passage vidéo à revoir (facultatif)"}
          </span>
          <select
            className="studio-input"
            value={timestampSeconds === null ? "" : String(timestampSeconds)}
            onChange={(e) => setTimestampSeconds(e.target.value === "" ? null : Number(e.target.value))}
          >
            <option value="">{ar ? "بدون ربط بمقطع محدد" : "Aucun passage précis"}</option>
            {transcriptCues?.map((cue, idx) => (
              <option key={`${cue.start}-${idx}`} value={String(Math.floor(cue.start))}>
                {formatTimestamp(cue.start)} — {cue.text.slice(0, 60)}
              </option>
            ))}
            {timestampSeconds !== null &&
            !(transcriptCues ?? []).some((c) => Math.floor(c.start) === timestampSeconds) ? (
              <option value={String(timestampSeconds)}>{formatTimestamp(timestampSeconds)}</option>
            ) : null}
          </select>
        </label>
      </div>

      <AdminCourseBilingualField
        locale={locale}
        nameFr="explanationFr"
        nameAr="explanationAr"
        type="textarea"
        rows={3}
        labelFr={ar ? "تفسير الإجابة (بالفرنسية)" : "Explication (FR)"}
        labelAr={ar ? "تفسير الإجابة (بالعربية)" : "Explication (AR)"}
        valueFr={explanationFr}
        valueAr={explanationAr}
        onChangeFr={setExplanationFr}
        onChangeAr={setExplanationAr}
        errorFr={mergedErrors.explanationFr}
        errorAr={mergedErrors.explanationAr}
        maxLength={1200}
        required
      />

      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary min-h-11" disabled={busy}>
          {question
            ? ar
              ? "حفظ السؤال"
              : "Enregistrer la question"
            : ar
            ? "إضافة السؤال"
            : "Ajouter la question"}
        </button>
        {draftProposal && onDiscardDraft ? (
          <button type="button" className="btn btn-ghost min-h-11" onClick={onDiscardDraft}>
            {ar ? "تجاهل المسودة" : "Ignorer ce brouillon"}
          </button>
        ) : null}
        {question && (
          <button
            type="button"
            className="btn btn-ghost min-h-11 text-red-700"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  ar ? "هل تريد سحب هذا السؤال؟" : "Retirer cette question de l’exercice ?",
                )
              ) {
                void save({ kind: "withdraw-question", questionId: question.id });
              }
            }}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span>{ar ? "حذف السؤال" : "Retirer la question"}</span>
          </button>
        )}
      </div>
    </form>
  );
}

function FlashcardEditor({
  locale,
  card,
  draftProposal,
  save,
  busy,
  serverFieldErrors,
  onDiscardDraft,
}: {
  locale: Locale;
  card?: Flashcard;
  draftProposal?: DraftFlashcardProposal;
  save: SaveFn;
  busy: boolean;
  serverFieldErrors: Record<string, string>;
  onDiscardDraft?: () => void;
}) {
  const ar = locale === "ar";
  const formRef = useRef<HTMLFormElement>(null);

  const [conceptFr, setConceptFr] = useState(card?.conceptFr ?? draftProposal?.conceptFr ?? "");
  const [conceptAr, setConceptAr] = useState(card?.conceptAr ?? draftProposal?.conceptAr ?? "");
  const [definitionFr, setDefinitionFr] = useState(
    card?.definitionFr ?? draftProposal?.definitionFr ?? "",
  );
  const [definitionAr, setDefinitionAr] = useState(
    card?.definitionAr ?? draftProposal?.definitionAr ?? "",
  );
  const [contextScenarioFr, setContextScenarioFr] = useState(
    card?.contextScenarioFr ?? draftProposal?.contextScenarioFr ?? "",
  );
  const [contextScenarioAr, setContextScenarioAr] = useState(
    card?.contextScenarioAr ?? draftProposal?.contextScenarioAr ?? "",
  );
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});

  const mergedErrors = { ...localErrors, ...serverFieldErrors };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const errs: Record<string, string> = {};
    if (!conceptFr.trim()) errs.conceptFr = ar ? "أدخل المفهوم بالفرنسية." : "Saisissez la notion en français.";
    if (!conceptAr.trim()) errs.conceptAr = ar ? "أدخل المفهوم بالعربية." : "Saisissez la notion en arabe.";
    if (!definitionFr.trim()) errs.definitionFr = ar ? "أدخل الإجابة بالفرنسية." : "Saisissez la réponse en français.";
    if (!definitionAr.trim()) errs.definitionAr = ar ? "أدخل الإجابة بالعربية." : "Saisissez la réponse en arabe.";

    if (Object.keys(errs).length) {
      setLocalErrors(errs);
      const firstKey = Object.keys(errs)[0];
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>(`[name="${firstKey}"]`)?.focus());
      return;
    }

    setLocalErrors({});
    const result = await save({
      kind: "flashcard",
      cardId: card?.id,
      conceptFr: conceptFr.trim(),
      conceptAr: conceptAr.trim(),
      definitionFr: definitionFr.trim(),
      definitionAr: definitionAr.trim(),
      contextScenarioFr: contextScenarioFr.trim() || null,
      contextScenarioAr: contextScenarioAr.trim() || null,
    });

    if (result.ok && !card) {
      if (draftProposal && onDiscardDraft) {
        onDiscardDraft();
      } else {
        setConceptFr("");
        setConceptAr("");
        setDefinitionFr("");
        setDefinitionAr("");
        setContextScenarioFr("");
        setContextScenarioAr("");
      }
    }
  }

  return (
    <form ref={formRef} className="admin-course-form space-y-4" onSubmit={submit} noValidate>
      <AdminCourseBilingualField
        locale={locale}
        nameFr="conceptFr"
        nameAr="conceptAr"
        labelFr={ar ? "المفهوم (بالفرنسية)" : "Notion (FR)"}
        labelAr={ar ? "المفهوم (بالعربية)" : "Notion (AR)"}
        valueFr={conceptFr}
        valueAr={conceptAr}
        onChangeFr={setConceptFr}
        onChangeAr={setConceptAr}
        errorFr={mergedErrors.conceptFr}
        errorAr={mergedErrors.conceptAr}
        maxLength={240}
        required
      />

      <AdminCourseBilingualField
        locale={locale}
        nameFr="definitionFr"
        nameAr="definitionAr"
        type="textarea"
        rows={3}
        labelFr={ar ? "الإجابة (بالفرنسية)" : "Réponse (FR)"}
        labelAr={ar ? "الإجابة (بالعربية)" : "Réponse (AR)"}
        valueFr={definitionFr}
        valueAr={definitionAr}
        onChangeFr={setDefinitionFr}
        onChangeAr={setDefinitionAr}
        errorFr={mergedErrors.definitionFr}
        errorAr={mergedErrors.definitionAr}
        maxLength={1200}
        required
      />

      <AdminCourseBilingualField
        locale={locale}
        nameFr="contextScenarioFr"
        nameAr="contextScenarioAr"
        type="textarea"
        rows={2}
        labelFr={ar ? "مثال تطبيقي (بالفرنسية، اختياري)" : "Exemple (FR, facultatif)"}
        labelAr={ar ? "مثال تطبيقي (بالعربية، اختياري)" : "Exemple (AR, facultatif)"}
        valueFr={contextScenarioFr}
        valueAr={contextScenarioAr}
        onChangeFr={setContextScenarioFr}
        onChangeAr={setContextScenarioAr}
        errorFr={mergedErrors.contextScenarioFr}
        errorAr={mergedErrors.contextScenarioAr}
        maxLength={1200}
      />

      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary min-h-11" disabled={busy}>
          {ar ? "حفظ البطاقة" : "Enregistrer la fiche"}
        </button>
        {draftProposal && onDiscardDraft ? (
          <button type="button" className="btn btn-ghost min-h-11" onClick={onDiscardDraft}>
            {ar ? "تجاهل المسودة" : "Ignorer ce brouillon"}
          </button>
        ) : null}
        {card && (
          <button
            type="button"
            className="btn btn-ghost min-h-11 text-red-700"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  ar ? "هل تريد سحب بطاقة المراجعة؟" : "Retirer cette fiche de révision ?",
                )
              ) {
                void save({ kind: "withdraw-flashcard", cardId: card.id });
              }
            }}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span>{ar ? "حذف البطاقة" : "Retirer la fiche"}</span>
          </button>
        )}
      </div>
    </form>
  );
}

export function AdminLessonLearningMaterials({
  locale,
  lessonId,
  transcripts,
  questions: initialQuestions,
  flashcards: initialFlashcards,
  aiEnabled = false,
  onSectionFocus,
}: {
  locale: Locale;
  lessonId: string;
  transcripts: { language: string; cues: TranscriptCue[] }[];
  questions: PracticeQuestion[];
  flashcards: Flashcard[];
  aiEnabled?: boolean;
  onSectionFocus?: (stage: "transcript" | "recall" | "quiz") => void;
}) {
  const ar = locale === "ar";
  const router = useRouter();

  const [optimisticQuestions, setOptimisticQuestions] = useState<{
    base: PracticeQuestion[];
    list: PracticeQuestion[];
  } | null>(null);
  const questions =
    optimisticQuestions?.base === initialQuestions ? optimisticQuestions.list : initialQuestions;
  function setQuestions(next: PracticeQuestion[]) {
    setOptimisticQuestions({ base: initialQuestions, list: next });
  }

  const [optimisticFlashcards, setOptimisticFlashcards] = useState<{
    base: Flashcard[];
    list: Flashcard[];
  } | null>(null);
  const flashcards =
    optimisticFlashcards?.base === initialFlashcards ? optimisticFlashcards.list : initialFlashcards;
  function setFlashcards(next: Flashcard[]) {
    setOptimisticFlashcards({ base: initialFlashcards, list: next });
  }

  const [draftCards, setDraftCards] = useState<DraftFlashcardProposal[]>([]);
  const [draftQuestions, setDraftQuestions] = useState<DraftQuestionProposal[]>([]);
  const [aiBusy, setAiBusy] = useState<"flashcards" | "quiz" | null>(null);
  const [aiError, setAiError] = useState("");
  const [reorderBusy, setReorderBusy] = useState(false);

  const hasTranscript = transcripts.some((t) => t.cues.length > 0);
  const preferredCues =
    transcripts.find((t) => t.language === locale)?.cues ?? transcripts[0]?.cues ?? [];

  async function moveFlashcard(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= flashcards.length) return;
    const reordered = computeReorderPositions(flashcards, index, target);
    const map = new Map(flashcards.map((c) => [c.id, c]));
    const nextCards = reordered.map((r) => map.get(r.id)!);
    const snapshot = flashcards;
    setFlashcards(nextCards);
    setReorderBusy(true);
    try {
      const res = await fetch(`/api/admin/lessons/${lessonId}/learning-material`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "reorder-flashcards", cardIds: nextCards.map((c) => c.id) }),
      });
      if (!res.ok) setFlashcards(snapshot);
      else router.refresh();
    } catch {
      setFlashcards(snapshot);
    } finally {
      setReorderBusy(false);
    }
  }

  async function moveQuestion(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= questions.length) return;
    const reordered = computeReorderPositions(questions, index, target);
    const map = new Map(questions.map((q) => [q.id, q]));
    const nextQuestions = reordered.map((r) => map.get(r.id)!);
    const snapshot = questions;
    setQuestions(nextQuestions);
    setReorderBusy(true);
    try {
      const res = await fetch(`/api/admin/lessons/${lessonId}/learning-material`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "reorder-questions",
          questionIds: nextQuestions.map((q) => q.id),
        }),
      });
      if (!res.ok) setQuestions(snapshot);
      else router.refresh();
    } catch {
      setQuestions(snapshot);
    } finally {
      setReorderBusy(false);
    }
  }

  async function generateDrafts(target: "flashcards" | "quiz") {
    setAiBusy(target);
    setAiError("");
    try {
      const res = await fetch(
        `/api/admin/lessons/${lessonId}/learning-material/draft-from-transcript`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ target }),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAiError(
          body.error === "TRANSCRIPT_REQUIRED"
            ? ar
              ? "أضف نص الفيديو المزامن أولاً."
              : "Ajoutez d’abord une transcription pour générer des brouillons."
            : ar
            ? "تعذر إنشاء المسودات."
            : "Impossible de générer des brouillons pour le moment.",
        );
        return;
      }
      if (target === "flashcards" && Array.isArray(body.flashcards)) {
        setDraftCards(body.flashcards);
      }
      if (target === "quiz" && Array.isArray(body.questions)) {
        setDraftQuestions(body.questions);
      }
    } catch {
      setAiError(ar ? "تعذّر الاتصال." : "Connexion interrompue.");
    } finally {
      setAiBusy(null);
    }
  }

  return (
    <div className="admin-editor-stack space-y-6">
      {/* TRANSCRIPT SECTION */}
      <section
        id="transcript"
        className="admin-surface space-y-4"
        onFocusCapture={() => onSectionFocus?.("transcript")}
      >
        <div>
          <h2>{ar ? "النص المزامن للفيديو" : "Transcription et sous-titres"}</h2>
          <p className="small-muted">
            {ar
              ? "استورد ملف VTT أو SRT أو الصق نصًا مع التوقيت. يمكن للمتعلمين البحث فيه والانتقال إلى المقطع."
              : "Importez un fichier VTT ou SRT, ou collez le texte horodaté. Les apprenants pourront y chercher un passage."}
          </p>
        </div>

        {(["fr", "ar"] as const).map((language) => {
          const initial = transcripts.find((entry) => entry.language === language)?.cues;
          return (
            <details key={language} className="admin-editor-create-panel" open={Boolean(initial?.length)}>
              <summary>
                {language === "fr" ? "Français" : "العربية"}
                {initial?.length ? ` · ${initial.length} ${ar ? "مقطع" : "segments"}` : ""}
              </summary>
              <MaterialForm locale={locale} lessonId={lessonId} name={language}>
                {(save, status) => (
                  <TranscriptEditor
                    key={initial?.length ? formatLessonTranscript(initial) : "empty"}
                    ar={ar}
                    initial={initial}
                    language={language}
                    save={save}
                    busy={status.busy}
                    fieldErrors={status.fieldErrors}
                  />
                )}
              </MaterialForm>
            </details>
          );
        })}
      </section>

      {/* FLASHCARDS SECTION */}
      <section
        id="flashcards"
        className="admin-surface space-y-4"
        onFocusCapture={() => onSectionFocus?.("recall")}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2>{ar ? "بطاقات التذكّر" : "Fiches de rappel"}</h2>
            <p className="small-muted">
              {ar
                ? "مفهوم على الوجه الأمامي وإجابة واضحة على الوجه الخلفي."
                : "Une notion au recto, une réponse claire au verso pour ancrer la mémorisation."}
            </p>
          </div>
          {aiEnabled && hasTranscript ? (
            <button
              type="button"
              onClick={() => void generateDrafts("flashcards")}
              disabled={aiBusy !== null}
              className="btn btn-secondary btn-sm min-h-11 inline-flex items-center gap-1.5"
            >
              <Sparkles className="h-4 w-4 text-blue-700" aria-hidden="true" />
              <span>
                {aiBusy === "flashcards"
                  ? ar
                    ? "جارٍ إعداد المسودات…"
                    : "Génération…"
                  : ar
                  ? "مسودة من النص المزامن"
                  : "Brouillon depuis la transcription"}
              </span>
            </button>
          ) : null}
        </div>

        {aiError ? <p role="alert" className="studio-field-error">{aiError}</p> : null}

        {draftCards.length > 0 ? (
          <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-xs font-bold text-blue-950">
                {ar
                  ? "مسودات مقترحة للمراجعة قبل الحفظ"
                  : "Brouillons à relire avant d’enregistrer"}
              </strong>
              <button
                type="button"
                className="text-xs font-semibold text-slate-600 hover:underline cursor-pointer"
                onClick={() => setDraftCards([])}
              >
                {ar ? "إغلاق الكل" : "Tout ignorer"}
              </button>
            </div>
            {draftCards.map((proposal, idx) => (
              <div key={idx} className="rounded-lg border border-blue-200 bg-white p-3">
                <MaterialForm
                  locale={locale}
                  lessonId={lessonId}
                  name={`draft-card-${idx}`}
                >
                  {(save, status) => (
                    <FlashcardEditor
                      locale={locale}
                      draftProposal={proposal}
                      save={save}
                      busy={status.busy}
                      serverFieldErrors={status.fieldErrors}
                      onDiscardDraft={() =>
                        setDraftCards((prev) => prev.filter((_, i) => i !== idx))
                      }
                    />
                  )}
                </MaterialForm>
              </div>
            ))}
          </div>
        ) : null}

        {flashcards.map((card, index) => (
          <details key={card.id} className="admin-editor-create-panel">
            <summary className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 min-w-0">
                <GripVertical className="h-4 w-4 text-slate-400 flex-none" aria-hidden="true" />
                <span className="truncate">{ar ? card.conceptAr : card.conceptFr}</span>
              </span>
              <span className="inline-flex items-center gap-1" onClick={(e) => e.preventDefault()}>
                <button
                  type="button"
                  disabled={reorderBusy || index === 0}
                  onClick={() => void moveFlashcard(index, -1)}
                  className="btn btn-ghost btn-sm !min-h-9 !min-w-9 !px-2"
                  aria-label={ar ? "نقل البطاقة لأعلى" : "Monter la fiche"}
                >
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={reorderBusy || index === flashcards.length - 1}
                  onClick={() => void moveFlashcard(index, 1)}
                  className="btn btn-ghost btn-sm !min-h-9 !min-w-9 !px-2"
                  aria-label={ar ? "نقل البطاقة لأسفل" : "Descendre la fiche"}
                >
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                </button>
              </span>
            </summary>
            <MaterialForm locale={locale} lessonId={lessonId} name={ar ? "تعديل البطاقة" : "Modifier la fiche"}>
              {(save, status) => (
                <FlashcardEditor
                  locale={locale}
                  card={card}
                  save={save}
                  busy={status.busy}
                  serverFieldErrors={status.fieldErrors}
                />
              )}
            </MaterialForm>
          </details>
        ))}

        <details className="admin-editor-create-panel" open={!flashcards.length}>
          <summary>{ar ? "إضافة بطاقة" : "Ajouter une fiche"}</summary>
          <MaterialForm locale={locale} lessonId={lessonId} name={ar ? "بطاقة جديدة" : "Nouvelle fiche"}>
            {(save, status) => (
              <FlashcardEditor
                key={flashcards.length}
                locale={locale}
                save={save}
                busy={status.busy}
                serverFieldErrors={status.fieldErrors}
              />
            )}
          </MaterialForm>
        </details>
      </section>

      {/* PRACTICE QUIZ SECTION */}
      <section
        id="quiz"
        className="admin-surface space-y-4"
        onFocusCapture={() => onSectionFocus?.("quiz")}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2>{ar ? "تدريب بعد الفيديو" : "Exercice après la vidéo"}</h2>
            <p className="small-muted">
              {ar
                ? "اطرح سؤالاً عن فكرة أساسية، ثم اشرح سبب الإجابة الصحيحة."
                : "Posez une question sur une idée clé, puis expliquez la bonne réponse."}
            </p>
          </div>
          {aiEnabled && hasTranscript ? (
            <button
              type="button"
              onClick={() => void generateDrafts("quiz")}
              disabled={aiBusy !== null}
              className="btn btn-secondary btn-sm min-h-11 inline-flex items-center gap-1.5"
            >
              <Sparkles className="h-4 w-4 text-blue-700" aria-hidden="true" />
              <span>
                {aiBusy === "quiz"
                  ? ar
                    ? "جارٍ إعداد المسودات…"
                    : "Génération…"
                  : ar
                  ? "مسودة من النص المزامن"
                  : "Brouillon depuis la transcription"}
              </span>
            </button>
          ) : null}
        </div>

        {draftQuestions.length > 0 ? (
          <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-xs font-bold text-blue-950">
                {ar
                  ? "أسئلة مقترحة للمراجعة قبل الحفظ"
                  : "Questions suggérées à relire avant d’enregistrer"}
              </strong>
              <button
                type="button"
                className="text-xs font-semibold text-slate-600 hover:underline cursor-pointer"
                onClick={() => setDraftQuestions([])}
              >
                {ar ? "إغلاق الكل" : "Tout ignorer"}
              </button>
            </div>
            {draftQuestions.map((proposal, idx) => (
              <div key={idx} className="rounded-lg border border-blue-200 bg-white p-3">
                <MaterialForm locale={locale} lessonId={lessonId} name={`draft-q-${idx}`}>
                  {(save, status) => (
                    <QuestionEditor
                      locale={locale}
                      draftProposal={proposal}
                      save={save}
                      busy={status.busy}
                      serverFieldErrors={status.fieldErrors}
                      transcriptCues={preferredCues}
                      onDiscardDraft={() =>
                        setDraftQuestions((prev) => prev.filter((_, i) => i !== idx))
                      }
                    />
                  )}
                </MaterialForm>
              </div>
            ))}
          </div>
        ) : null}

        {questions.map((question, index) => (
          <details key={question.id} className="admin-editor-create-panel">
            <summary className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 min-w-0">
                <GripVertical className="h-4 w-4 text-slate-400 flex-none" aria-hidden="true" />
                <span className="truncate">{ar ? question.promptAr : question.promptFr}</span>
              </span>
              <span className="inline-flex items-center gap-1" onClick={(e) => e.preventDefault()}>
                <button
                  type="button"
                  disabled={reorderBusy || index === 0}
                  onClick={() => void moveQuestion(index, -1)}
                  className="btn btn-ghost btn-sm !min-h-9 !min-w-9 !px-2"
                  aria-label={ar ? "نقل السؤال لأعلى" : "Monter la question"}
                >
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={reorderBusy || index === questions.length - 1}
                  onClick={() => void moveQuestion(index, 1)}
                  className="btn btn-ghost btn-sm !min-h-9 !min-w-9 !px-2"
                  aria-label={ar ? "نقل السؤال لأسفل" : "Descendre la question"}
                >
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                </button>
              </span>
            </summary>
            {question.type === "SINGLE_CHOICE" ? (
              <MaterialForm locale={locale} lessonId={lessonId} name={ar ? "تعديل السؤال" : "Modifier la question"}>
                {(save, status) => (
                  <QuestionEditor
                    locale={locale}
                    question={question}
                    save={save}
                    busy={status.busy}
                    serverFieldErrors={status.fieldErrors}
                    transcriptCues={preferredCues}
                  />
                )}
              </MaterialForm>
            ) : (
              <p className="small-muted">
                {ar ? "هذا السؤال يسمح باختيارات متعددة." : "Cette question accepte plusieurs réponses."}
              </p>
            )}
          </details>
        ))}

        <details className="admin-editor-create-panel" open={!questions.length}>
          <summary>{ar ? "إضافة سؤال" : "Ajouter un QCM"}</summary>
          <MaterialForm locale={locale} lessonId={lessonId} name={ar ? "سؤال جديد" : "Nouveau QCM"}>
            {(save, status) => (
              <QuestionEditor
                key={questions.length}
                locale={locale}
                save={save}
                busy={status.busy}
                serverFieldErrors={status.fieldErrors}
                transcriptCues={preferredCues}
              />
            )}
          </MaterialForm>
        </details>
      </section>
    </div>
  );
}
