"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { formatLessonTranscript, type TranscriptCue } from "@/lib/lesson-transcript";
import type { LessonLearningData } from "@/server/queries/learning-experience";
import type { Locale } from "@/types";

type PracticeQuestion = {
  id: string; type: string; promptFr: string; promptAr: string; explanationFr: string; explanationAr: string;
  timestampSeconds: number | null;
  options: { id: string; textFr: string; textAr: string }[]; correctOptionIds: string[];
};

type Save = (payload: object) => Promise<void>;

function MaterialForm({ locale, lessonId, children, name }: {
  locale: Locale; lessonId: string; name: string;
  children: (save: Save, busy: boolean) => ReactNode;
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const [status, setStatus] = useState({ busy: false, message: "", error: false });

  async function save(payload: object) {
    setStatus({ busy: true, message: "", error: false });
    try {
      const response = await fetch(`/api/admin/lessons/${lessonId}/learning-material`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) {
        setStatus({ busy: false, error: true, message: result.error === "INVALID_TRANSCRIPT"
          ? (ar ? "تحقّق من التوقيت وتنسيق ملف الترجمة." : "Vérifiez le format et les horodatages de la transcription.")
          : (ar ? "تعذّر الحفظ. راجع الحقول وحاول مجددًا." : "Vérifiez les champs, puis réessayez.") });
        return;
      }
      router.refresh();
      setStatus({ busy: false, error: false, message: ar ? "تم الحفظ." : "Enregistré." });
    } catch {
      setStatus({ busy: false, error: true, message: ar ? "تعذّر الاتصال." : "Connexion interrompue." });
    }
  }

  return <div className="space-y-2" aria-label={name}>
    {children(save, status.busy)}
    <p role={status.error ? "alert" : "status"} className={status.error ? "form-error" : "success-inline"}>{status.message}</p>
  </div>;
}

function TranscriptEditor({ language, ar, initial, save, busy }: {
  language: "fr" | "ar"; ar: boolean; initial?: TranscriptCue[]; save: Save; busy: boolean;
}) {
  const id = useId();
  const [source, setSource] = useState(initial?.length ? formatLessonTranscript(initial) : "");
  const [fileError, setFileError] = useState(false);
  const languageLabel = language === "ar" ? "العربية" : "Français";

  return <form className="admin-course-form" onSubmit={(e) => { e.preventDefault(); void save({ kind: "transcript", language, source }); }}>
    <label><span>{ar ? "استيراد ملف" : "Importer un fichier"} · {languageLabel}</span>
      <input type="file" accept=".vtt,.srt,text/vtt" onChange={async (e) => {
        const file = e.currentTarget.files?.[0];
        if (!file) return;
        setFileError(false);
        try {
          if (file.size > 272000) throw new Error("TOO_LARGE");
          const content = await file.text();
          if (content.length > 72000) throw new Error("TOO_LARGE");
          setSource(content);
        } catch { setFileError(true); }
      }} />
    </label>
    {fileError && <p role="alert" className="form-error">{ar ? "الملف كبير جدًا أو غير قابل للقراءة." : "Le fichier est trop volumineux ou illisible."}</p>}
    <label htmlFor={id}><span>{ar ? "النص مع التوقيت" : "Texte horodaté"} · {languageLabel}</span></label>
    <textarea id={id} className="w-full rounded-lg border border-slate-300 p-3 text-sm" dir="ltr" lang={language} rows={5} value={source} onChange={e => setSource(e.target.value)} maxLength={72000} required />
    <div className="flex flex-wrap gap-2">
      <button className="btn btn-primary" disabled={busy || !source.trim()}>{ar ? "حفظ النص" : "Enregistrer la transcription"}</button>
      {initial?.length ? <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => {
        if (window.confirm(ar ? "هل تريد إزالة هذا النص؟" : "Retirer cette transcription ?")) {
          void save({ kind: "transcript", language, source: null });
        }
      }}>{ar ? "إزالة النص" : "Retirer la transcription"}</button> : null}
    </div>
  </form>;
}

function QuestionEditor({ question, ar, save, busy }: { question?: PracticeQuestion; ar: boolean; save: Save; busy: boolean }) {
  const [count, setCount] = useState(question?.options.length ?? 2);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value = (name: string) => String(f.get(name) ?? "");
    void save({
      kind: "question", questionId: question?.id,
      promptFr: value("promptFr"), promptAr: value("promptAr"),
      explanationFr: value("explanationFr"), explanationAr: value("explanationAr"),
      options: Array.from({ length: count }, (_, index) => ({ textFr: value(`fr-${index}`), textAr: value(`ar-${index}`) })),
      correctIndex: Number(value("correct")),
      timestampSeconds: value("timestamp") ? Number(value("timestamp")) : null,
    });
  }

  return <form className="admin-course-form" onSubmit={submit}>
    <div className="field-row">
      <label><span>{ar ? "السؤال بالفرنسية" : "Question (FR)"}</span><input name="promptFr" dir="ltr" maxLength={600} defaultValue={question?.promptFr} required /></label>
      <label><span>{ar ? "السؤال بالعربية" : "Question (AR)"}</span><input name="promptAr" dir="rtl" maxLength={600} defaultValue={question?.promptAr} required /></label>
    </div>
    {Array.from({ length: count }, (_, index) => <fieldset key={index} className="min-w-0">
      <legend className="text-sm font-semibold">{ar ? "الخيار" : "Option"} {index + 1}</legend>
      <div className="field-row">
        <label><span>FR</span><input name={`fr-${index}`} dir="ltr" defaultValue={question?.options[index]?.textFr} maxLength={300} required /></label>
        <label><span>AR</span><input name={`ar-${index}`} dir="rtl" defaultValue={question?.options[index]?.textAr} maxLength={300} required /></label>
      </div>
    </fieldset>)}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn btn-secondary" disabled={count >= 6} onClick={() => setCount(count + 1)}>{ar ? "إضافة خيار" : "Ajouter une option"}</button>
      {count > 2 && <button type="button" className="btn btn-ghost" onClick={() => setCount(count - 1)}>{ar ? "حذف الخيار الأخير" : "Retirer la dernière option"}</button>}
    </div>
    <label><span>{ar ? "الخيار الصحيح" : "Bonne réponse"}</span><select name="correct" required defaultValue={question ? question.options.findIndex(option => question.correctOptionIds.includes(option.id)) : ""}>
      <option value="" disabled>{ar ? "اختر الإجابة" : "Choisir une réponse"}</option>
      {Array.from({ length: count }, (_, index) => <option key={index} value={index}>{ar ? "الخيار" : "Option"} {index + 1}</option>)}
    </select></label>
    <div className="field-row">
      <label><span>{ar ? "تفسير الإجابة بالفرنسية" : "Explication (FR)"}</span><textarea name="explanationFr" dir="ltr" defaultValue={question?.explanationFr} rows={3} maxLength={1200} required /></label>
      <label><span>{ar ? "تفسير الإجابة بالعربية" : "Explication (AR)"}</span><textarea name="explanationAr" dir="rtl" defaultValue={question?.explanationAr} rows={3} maxLength={1200} required /></label>
    </div>
    <label><span>{ar ? "موضع المراجعة بالفيديو، بالثواني (اختياري)" : "Passage à revoir, en secondes (facultatif)"}</span><input name="timestamp" type="number" min="0" max="86400" defaultValue={question?.timestampSeconds ?? ""} /></label>
    <div className="flex flex-wrap gap-2">
      <button className="btn btn-primary" disabled={busy}>{question ? (ar ? "حفظ السؤال" : "Enregistrer la question") : (ar ? "إضافة السؤال" : "Ajouter la question")}</button>
      {question && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => {
        if (window.confirm(ar ? "هل تريد سحب هذا السؤال؟" : "Retirer cette question de l’exercice ?")) void save({ kind: "withdraw-question", questionId: question.id });
      }}>{ar ? "سحب السؤال" : "Retirer la question"}</button>}
    </div>
  </form>;
}

type Flashcard = LessonLearningData["flashcards"][number];

const flashcardFields = [
  { field: "concept", fr: "Notion", ar: "المفهوم", rows: 0, maxLength: 240 },
  { field: "definition", fr: "Réponse", ar: "الإجابة", rows: 3, maxLength: 1200 },
  { field: "contextScenario", fr: "Exemple facultatif", ar: "مثال اختياري", rows: 2, maxLength: 1200 },
] as const;

function FlashcardEditor({ card, ar, save, busy }: { card?: Flashcard; ar: boolean; save: Save; busy: boolean }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (name: string) => String(data.get(name) ?? "");
    void save({
      kind: "flashcard", cardId: card?.id,
      conceptFr: value("conceptFr"), conceptAr: value("conceptAr"),
      definitionFr: value("definitionFr"), definitionAr: value("definitionAr"),
      contextScenarioFr: value("contextScenarioFr").trim() || null,
      contextScenarioAr: value("contextScenarioAr").trim() || null,
    });
  }

  return <form className="admin-course-form" onSubmit={submit}>
    {flashcardFields.map(({ field, fr, ar: arabic, rows, maxLength }) => <div className="field-row" key={field}>
      {(["Fr", "Ar"] as const).map(suffix => {
        const name = `${field}${suffix}` as const;
        const attributes = { name, lang: suffix.toLowerCase(), dir: suffix === "Fr" ? "ltr" : "rtl", maxLength,
          defaultValue: card?.[name] ?? "", required: field !== "contextScenario" };
        return <label key={name}>
          <span>{ar ? arabic : fr} ({suffix.toUpperCase()})</span>
          {rows ? <textarea {...attributes} rows={rows} /> : <input {...attributes} />}
        </label>;
      })}
    </div>)}
    <div className="flex flex-wrap gap-2">
      <button className="btn btn-primary" disabled={busy}>{ar ? "حفظ البطاقة" : "Enregistrer la fiche"}</button>
      {card && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => {
        if (window.confirm(ar ? "هل تريد سحب بطاقة المراجعة؟" : "Retirer cette fiche de révision ?")) void save({ kind: "withdraw-flashcard", cardId: card.id });
      }}>{ar ? "سحب البطاقة" : "Retirer la fiche"}</button>}
    </div>
  </form>;
}

export function AdminLessonLearningMaterials({ locale, lessonId, transcripts, questions, flashcards }: {
  locale: Locale; lessonId: string; transcripts: { language: string; cues: TranscriptCue[] }[]; questions: PracticeQuestion[]; flashcards: Flashcard[];
}) {
  const ar = locale === "ar";
  return <div className="admin-editor-stack">
    <section className="admin-surface space-y-4">
      <h2>{ar ? "النص المزامن للفيديو" : "Transcription et sous-titres"}</h2>
      <p className="small-muted">{ar ? "استورد ملف VTT أو SRT أو الصق نصًا مع التوقيت. يمكن للمتعلمين البحث فيه والانتقال إلى المقطع." : "Importez un fichier VTT ou SRT, ou collez le texte horodaté. Les apprenants pourront y chercher un passage et s’y déplacer."}</p>
      {(["fr", "ar"] as const).map(language => {
        const initial = transcripts.find(entry => entry.language === language)?.cues;
        return <details key={language} className="admin-editor-create-panel">
          <summary>{language === "fr" ? "Français" : "العربية"}{initial?.length ? ` · ${initial.length} ${ar ? "مقطع" : "segments"}` : ""}</summary>
          <MaterialForm locale={locale} lessonId={lessonId} name={language}>{(save, busy) => <TranscriptEditor key={initial?.length ? formatLessonTranscript(initial) : "empty"} ar={ar} initial={initial} language={language} save={save} busy={busy} />}</MaterialForm>
        </details>;
      })}
    </section>
    <section className="admin-surface space-y-4">
      <h2>{ar ? "تدريب بعد الفيديو" : "Exercice après la vidéo"}</h2>
      <p className="small-muted">{ar ? "اطرح سؤالًا عن فكرة أساسية، ثم اشرح سبب الإجابة الصحيحة. التدريب قابل للإعادة." : "Posez une question sur une idée clé, puis expliquez la bonne réponse. L’exercice peut être recommencé."}</p>
      {questions.map(question => <details key={question.id} className="admin-editor-create-panel">
        <summary>{ar ? question.promptAr : question.promptFr}</summary>
        {question.type === "SINGLE_CHOICE" ? <MaterialForm locale={locale} lessonId={lessonId} name={ar ? "تعديل السؤال" : "Modifier la question"}>{(save, busy) => <QuestionEditor question={question} ar={ar} save={save} busy={busy} />}</MaterialForm> : <p className="small-muted">{ar ? "هذا السؤال يسمح باختيارات متعددة." : "Cette question accepte plusieurs réponses."}</p>}
      </details>)}
      <details className="admin-editor-create-panel" open={!questions.length}>
        <summary>{ar ? "إضافة سؤال" : "Ajouter un QCM"}</summary>
        <MaterialForm locale={locale} lessonId={lessonId} name={ar ? "سؤال جديد" : "Nouveau QCM"}>{(save, busy) => <QuestionEditor key={questions.length} ar={ar} save={save} busy={busy} />}</MaterialForm>
      </details>
    </section>
    <section className="admin-surface space-y-4">
      <h2>{ar ? "بطاقات تذكّر" : "Fiches de rappel"}</h2>
      <p className="small-muted">{ar ? "اطلب من المتعلّم شرح مفهوم بكلماته قبل إظهار الإجابة." : "Invitez l’apprenant à expliquer une notion avec ses mots avant de révéler la réponse."}</p>
      {flashcards.map(card => <details key={card.id} className="admin-editor-create-panel">
        <summary>{ar ? card.conceptAr : card.conceptFr}</summary>
        <MaterialForm locale={locale} lessonId={lessonId} name={ar ? "تعديل البطاقة" : "Modifier la fiche"}>{(save, busy) => <FlashcardEditor card={card} ar={ar} save={save} busy={busy} />}</MaterialForm>
      </details>)}
      <details className="admin-editor-create-panel">
        <summary>{ar ? "إضافة بطاقة" : "Ajouter une fiche"}</summary>
        <MaterialForm locale={locale} lessonId={lessonId} name={ar ? "بطاقة جديدة" : "Nouvelle fiche"}>{(save, busy) => <FlashcardEditor key={flashcards.length} ar={ar} save={save} busy={busy} />}</MaterialForm>
      </details>
    </section>
  </div>;
}
