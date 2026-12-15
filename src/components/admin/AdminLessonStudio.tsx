"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, CloudOff, Loader2, Play, RefreshCw } from "lucide-react";
import type { TranscriptCue } from "@/lib/lesson-transcript";
import type { LessonLearningData } from "@/server/queries/learning-experience";
import type { Locale } from "@/types";
import { AdminCourseBilingualField } from "@/components/admin/AdminCourseBilingualField";
import {
  extractApiErrors,
  formatLessonDuration,
  hasMissingLessonTranslation,
} from "@/components/admin/AdminCourseStudioUtils";
import { AdminStreamVideoUploader } from "@/components/admin/AdminStreamVideoUploader";
import { AdminObjectUpload } from "@/components/admin/AdminObjectUpload";
import {
  AdminLessonLearningMaterials,
  type PracticeQuestion,
} from "@/components/admin/AdminLessonLearningMaterials";
import {
  AdminLessonCheckpointsEditor,
  type CheckpointItem,
} from "@/components/admin/AdminLessonCheckpointsEditor";
import "@/components/admin/AdminCourseStudio.css";

type StageKey = "video" | "transcript" | "recall" | "quiz" | "checkpoints";

export type LessonStudioData = {
  id: string;
  courseId: string;
  moduleId: string | null;
  position: number;
  titleFr: string;
  titleAr: string;
  descriptionFr: string;
  descriptionAr: string;
  durationSeconds: number;
  videoUrl: string | null;
  documentUrl: string | null;
  preview: boolean;
  mediaProvider: string;
  mediaRef: string | null;
};

export function AdminLessonStudio({
  locale,
  courseId,
  courseTitle,
  lesson,
  modules,
  playableVideoUrl,
  transcripts,
  questions,
  flashcards,
  checkpoints,
  aiEnabled,
}: {
  locale: Locale;
  courseId: string;
  courseTitle: string;
  lesson: LessonStudioData;
  modules: Array<{ id: string; title: string }>;
  playableVideoUrl: string | null;
  transcripts: { language: string; cues: TranscriptCue[] }[];
  questions: PracticeQuestion[];
  flashcards: LessonLearningData["flashcards"];
  checkpoints: CheckpointItem[];
  aiEnabled: boolean;
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [activeStage, setActiveStage] = useState<StageKey>("video");
  const [titleFr, setTitleFr] = useState(lesson.titleFr);
  const [titleAr, setTitleAr] = useState(lesson.titleAr);
  const [descriptionFr, setDescriptionFr] = useState(lesson.descriptionFr);
  const [descriptionAr, setDescriptionAr] = useState(lesson.descriptionAr);
  const [moduleId, setModuleId] = useState(lesson.moduleId ?? "");
  const [preview, setPreview] = useState(lesson.preview);
  const [durationSeconds, setDurationSeconds] = useState(lesson.durationSeconds);
  const [videoUrl, setVideoUrl] = useState(lesson.videoUrl ?? "");
  const [mediaProvider, setMediaProvider] = useState(lesson.mediaProvider);
  const [mediaRef, setMediaRef] = useState(lesson.mediaRef ?? "");
  const [livePreviewUrl, setLivePreviewUrl] = useState<string | null>(playableVideoUrl);
  const [editingManualDuration, setEditingManualDuration] = useState(false);

  const trackedSnapshot = JSON.stringify({
    titleFr,
    titleAr,
    descriptionFr,
    descriptionAr,
    moduleId,
    preview,
    durationSeconds,
  });
  const lastCommittedSnapshotRef = useRef(trackedSnapshot);

  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [secondsAgo, setSecondsAgo] = useState(0);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [pendingUpload, setPendingUpload] = useState(false);

  const hasVideo = Boolean(videoUrl || (mediaProvider !== "internal" && mediaRef));
  const translation = hasMissingLessonTranslation({
    titleFr,
    titleAr,
    descriptionFr,
    descriptionAr,
  });

  const outlineHref = `/${locale}/admin/courses/editor/${courseId}?section=lessons`;
  const previewHref = `/${locale}/admin/courses/editor/${courseId}/lessons/${lesson.id}/preview?stage=${activeStage}`;

  useEffect(() => {
    if (!lastSavedAt) return;
    const interval = setInterval(() => {
      setSecondsAgo(Math.max(1, Math.floor((Date.now() - lastSavedAt) / 1000)));
    }, 1000);
    return () => clearInterval(interval);
  }, [lastSavedAt]);

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    };
  }, []);

  function focusFirstError(errors: Record<string, string>) {
    const firstKey = Object.keys(errors)[0];
    if (!firstKey || !formRef.current) return;
    requestAnimationFrame(() => {
      formRef.current?.querySelector<HTMLElement>(`[name="${firstKey}"]`)?.focus();
    });
  }

  async function saveLesson(options?: {
    isAutosave?: boolean;
    mediaOverride?: {
      videoUrl?: string;
      mediaProvider?: string;
      mediaRef?: string;
      durationSeconds?: number;
    };
  }) {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }

    const busy = Boolean(formRef.current?.querySelector('[data-video-upload-busy="true"]'));
    setPendingUpload(busy);
    if (busy && !options?.mediaOverride) return false;

    const docKey =
      formRef.current?.querySelector<HTMLInputElement>('input[name="documentObjectKey"]')?.value?.trim() || "";

    const effectiveVideoUrl = options?.mediaOverride?.videoUrl ?? videoUrl;
    const effectiveProvider = options?.mediaOverride?.mediaProvider ?? mediaProvider;
    const effectiveRef = options?.mediaOverride?.mediaRef ?? mediaRef;
    const effectiveDuration = options?.mediaOverride?.durationSeconds ?? durationSeconds;

    const payload: Record<string, unknown> = {
      titleFr: titleFr.trim(),
      titleAr: titleAr.trim(),
      descriptionFr: descriptionFr.trim(),
      descriptionAr: descriptionAr.trim(),
      moduleId: moduleId || null,
      preview,
      durationSeconds: effectiveDuration,
    };

    if (effectiveVideoUrl) {
      payload.videoUrl = effectiveVideoUrl;
      payload.mediaProvider = "internal";
      if (effectiveRef) payload.mediaRef = effectiveRef;
    } else if (effectiveProvider) {
      payload.mediaProvider = effectiveProvider;
      if (effectiveRef) payload.mediaRef = effectiveRef;
    }
    if (docKey) {
      payload.documentUrl = docKey;
    }

    setSaveState("saving");
    setFormError("");
    if (!options?.isAutosave) setFieldErrors({});

    try {
      const res = await fetch(`/api/admin/lessons/${lesson.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const extracted = extractApiErrors(body, locale);
        setFieldErrors(extracted.fieldErrors);
        setFormError(extracted.formError);
        setSaveState("error");
        if (!options?.isAutosave) focusFirstError(extracted.fieldErrors);
        return false;
      }

      lastCommittedSnapshotRef.current = JSON.stringify({
        titleFr,
        titleAr,
        descriptionFr,
        descriptionAr,
        moduleId,
        preview,
        durationSeconds: effectiveDuration,
      });
      setFieldErrors({});
      setFormError("");
      setSaveState("saved");
      setLastSavedAt(Date.now());
      setSecondsAgo(1);
      if (!options?.isAutosave) {
        router.refresh();
      }
      return true;
    } catch {
      setSaveState("error");
      setFormError(ar ? "تعذّر الاتصال. أعد المحاولة." : "Connexion interrompue. Réessayez.");
      return false;
    }
  }

  useEffect(() => {
    if (trackedSnapshot === lastCommittedSnapshotRef.current) {
      return;
    }
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => {
      void saveLesson({ isAutosave: true });
    }, 1200);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackedSnapshot]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await saveLesson({ isAutosave: false });
  }

  const savedLabel =
    secondsAgo <= 1
      ? ar
        ? "تم الحفظ الآن"
        : "Enregistré à l’instant"
      : ar
      ? `تم الحفظ · منذ ${secondsAgo} ث`
      : `Enregistré · il y a ${secondsAgo} s`;

  const sectionLinks: Array<{ id: string; stage: StageKey; label: string }> = [
    { id: "video", stage: "video", label: ar ? "الفيديو والمعلومات" : "Vidéo & infos" },
    { id: "transcript", stage: "transcript", label: ar ? "النص المزامن" : "Transcription" },
    { id: "flashcards", stage: "recall", label: ar ? `بطاقات التذكّر (${flashcards.length})` : `Fiches (${flashcards.length})` },
    { id: "quiz", stage: "quiz", label: ar ? `الاختبار (${questions.length})` : `Quiz (${questions.length})` },
    { id: "checkpoints", stage: "checkpoints", label: ar ? `نقاط التفاعل (${checkpoints.length})` : `Points (${checkpoints.length})` },
  ];

  return (
    <div className="admin-editor-workspace space-y-6">
      <div className="admin-editor-sticky-header space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <Link
              href={outlineHref}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden="true" />
              <span>{ar ? `العودة إلى الدروس · ${courseTitle}` : `Retour aux leçons · ${courseTitle}`}</span>
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900 truncate">
                {ar ? titleAr : titleFr}
              </h1>
              {translation.hasMissing ? (
                <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                  {translation.missingAr
                    ? ar
                      ? "ترجمة عربية ناقصة"
                      : "Traduction AR manquante"
                    : ar
                    ? "ترجمة فرنسية ناقصة"
                    : "Traduction FR manquante"}
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span aria-live="polite">
              {saveState === "saving" ? (
                <span className="studio-autosave-pill is-saving">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>{ar ? "جارٍ الحفظ…" : "Enregistrement…"}</span>
                </span>
              ) : saveState === "saved" ? (
                <span className="studio-autosave-pill is-saved">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{savedLabel}</span>
                </span>
              ) : saveState === "error" ? (
                <button
                  type="button"
                  onClick={() => void saveLesson({ isAutosave: false })}
                  className="studio-autosave-pill is-error cursor-pointer"
                >
                  <CloudOff className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{ar ? "لم يُحفظ، أعد المحاولة" : "Non enregistré, réessayer"}</span>
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : null}
            </span>

            <Link className="btn btn-secondary btn-sm min-h-10 inline-flex items-center gap-1.5" href={previewHref}>
              <Play className="h-4 w-4" aria-hidden="true" />
              <span>{ar ? "معاينة كمتعلّم" : "Aperçu apprenant"}</span>
            </Link>
          </div>
        </div>

        <nav className="flex flex-wrap gap-1.5" aria-label={ar ? "أقسام الدرس" : "Sections de la leçon"}>
          {sectionLinks.map((item) => (
            <a
              key={item.id}
              href={`#${item.id}`}
              onClick={() => setActiveStage(item.stage)}
              className={`inline-flex min-h-10 items-center rounded-lg px-3 py-1.5 text-xs font-semibold border transition ${
                activeStage === item.stage
                  ? "bg-blue-50 border-blue-300 text-blue-800"
                  : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
              }`}
            >
              {item.label}
            </a>
          ))}
        </nav>
      </div>

      {/* SECTION 1: VIDEO & DETAILS */}
      <section
        id="video"
        className="admin-surface space-y-5"
        onFocusCapture={() => setActiveStage("video")}
      >
        <div>
          <h2>{ar ? "الفيديو والمعلومات الأساسية" : "Vidéo et informations"}</h2>
          <p className="small-muted">
            {ar
              ? "أضف فيديو الدرس والعنوان باللغتين. تُحتسب المدة تلقائيًا."
              : "Importez la vidéo et renseignez le titre bilingue. La durée est lue automatiquement."}
          </p>
        </div>

        <form ref={formRef} className="admin-course-form space-y-5" onSubmit={onSubmit} noValidate>
          <input type="hidden" name="durationSeconds" value={durationSeconds} />

          <AdminCourseBilingualField
            locale={locale}
            nameFr="titleFr"
            nameAr="titleAr"
            labelFr={ar ? "عنوان الدرس (بالفرنسية)" : "Titre de la leçon (FR)"}
            labelAr={ar ? "عنوان الدرس (بالعربية)" : "Titre de la leçon (AR)"}
            valueFr={titleFr}
            valueAr={titleAr}
            onChangeFr={setTitleFr}
            onChangeAr={setTitleAr}
            errorFr={fieldErrors.titleFr}
            errorAr={fieldErrors.titleAr}
            required
          />

          <AdminCourseBilingualField
            locale={locale}
            nameFr="descriptionFr"
            nameAr="descriptionAr"
            type="textarea"
            rows={3}
            labelFr={ar ? "وصف الدرس (بالفرنسية)" : "Description (FR)"}
            labelAr={ar ? "وصف الدرس (بالعربية)" : "Description (AR)"}
            valueFr={descriptionFr}
            valueAr={descriptionAr}
            onChangeFr={setDescriptionFr}
            onChangeAr={setDescriptionAr}
            errorFr={fieldErrors.descriptionFr}
            errorAr={fieldErrors.descriptionAr}
          />

          <div className="grid gap-4 md:grid-cols-2">
            <label className="grid gap-1.5">
              <span className="text-[13px] font-semibold text-slate-800">
                {ar ? "الوحدة (اختياري)" : "Module (optionnel)"}
              </span>
              <select
                name="moduleId"
                value={moduleId}
                onChange={(e) => setModuleId(e.target.value)}
                className="studio-input"
              >
                <option value="">{ar ? "بدون وحدة" : "Sans module"}</option>
                {modules.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid gap-1.5">
              <span className="text-[13px] font-semibold text-slate-800">
                {ar ? "المدة" : "Durée"}
              </span>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 min-h-11">
                <span className="text-sm font-semibold text-slate-900 tabular-nums">
                  {formatLessonDuration(durationSeconds, locale)}
                </span>
                {!hasVideo ? (
                  <button
                    type="button"
                    onClick={() => setEditingManualDuration((v) => !v)}
                    className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                  >
                    {ar ? "تعديل" : "Modifier"}
                  </button>
                ) : null}
              </div>
              {!hasVideo && editingManualDuration ? (
                <div className="flex items-center gap-3 mt-1">
                  <label className="text-xs text-slate-700 flex items-center gap-1.5">
                    <span>{ar ? "دقائق" : "Minutes"}</span>
                    <input
                      type="number"
                      min={0}
                      max={1440}
                      className="studio-input !min-h-9 !w-24"
                      value={Math.floor(durationSeconds / 60)}
                      onChange={(e) => {
                        const mins = Math.max(0, Number(e.target.value) || 0);
                        setDurationSeconds(mins * 60 + (durationSeconds % 60));
                      }}
                    />
                  </label>
                </div>
              ) : null}
            </div>
          </div>

          <label className="checkbox-row min-h-11">
            <input
              name="preview"
              type="checkbox"
              checked={preview}
              onChange={(e) => setPreview(e.target.checked)}
            />
            <span>{ar ? "معاينة عامة مجانية" : "Leçon en aperçu public gratuit"}</span>
          </label>

          <AdminStreamVideoUploader
            locale={locale}
            lessonId={lesson.id}
            courseId={courseId}
            deferLessonAttachment
            initialMediaProvider={lesson.mediaProvider}
            initialMediaRef={lesson.mediaRef}
            initialVideoUrl={lesson.videoUrl}
            initialDurationSeconds={lesson.durationSeconds}
            onDurationDetected={(dur) => {
              if (dur > 0) setDurationSeconds(dur);
            }}
            onUploaded={(result) => {
              const nextDur = result.durationSeconds && result.durationSeconds > 0 ? result.durationSeconds : durationSeconds;
              const nextUrl = result.videoUrl ?? "";
              setVideoUrl(nextUrl);
              setMediaProvider(result.provider);
              setMediaRef(result.mediaRef);
              setDurationSeconds(nextDur);
              if (nextUrl.startsWith("/") || nextUrl.startsWith("http")) {
                setLivePreviewUrl(nextUrl);
              }
              void saveLesson({
                isAutosave: false,
                mediaOverride: {
                  videoUrl: nextUrl || undefined,
                  mediaProvider: result.provider,
                  mediaRef: result.mediaRef,
                  durationSeconds: nextDur,
                },
              });
            }}
          />

          <div className="space-y-1.5">
            {lesson.documentUrl ? (
              <p className="text-xs text-slate-600">
                {ar ? "مستند PDF مرفق حاليًا." : "Un document PDF est déjà joint à cette leçon."}
              </p>
            ) : null}
            <AdminObjectUpload
              locale={locale}
              name="documentObjectKey"
              category="course"
              accept="application/pdf"
              labelFr="Document PDF d’accompagnement (facultatif)"
              labelAr="ملف PDF مرفق (اختياري)"
            />
          </div>

          {formError ? <p role="alert" className="studio-field-error">{formError}</p> : null}
          {pendingUpload ? (
            <p role="alert" className="studio-field-error">
              {ar ? "انتظر اكتمال رفع الفيديو." : "Attendez la fin du transfert vidéo."}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <button className="btn btn-primary min-h-11" disabled={saveState === "saving"}>
              {saveState === "saving"
                ? ar
                  ? "جارٍ الحفظ…"
                  : "Enregistrement…"
                : ar
                ? "حفظ الدرس"
                : "Enregistrer la leçon"}
            </button>
          </div>
        </form>
      </section>

      {/* SECTIONS 2, 3, 4: TRANSCRIPT, FLASHCARDS, QUIZ */}
      <AdminLessonLearningMaterials
        locale={locale}
        lessonId={lesson.id}
        transcripts={transcripts}
        questions={questions}
        flashcards={flashcards}
        aiEnabled={aiEnabled}
        onSectionFocus={(stage) => setActiveStage(stage)}
      />

      {/* SECTION 5: INTERACTION POINTS */}
      <section
        id="checkpoints"
        className="admin-surface space-y-4"
        onFocusCapture={() => setActiveStage("checkpoints")}
      >
        <div>
          <h2>{ar ? "نقاط التفاعل على الفيديو" : "Points d’interaction"}</h2>
          <p className="small-muted">
            {ar
              ? "أضف سؤال تأمل أو اختيار من متعدد في اللحظة المناسبة مباشرة على خط الفيديو."
              : "Ajoutez des pauses de réflexion ou questions rapides directement sur la ligne temporelle de la vidéo."}
          </p>
        </div>

        <AdminLessonCheckpointsEditor
          locale={locale}
          lessonId={lesson.id}
          durationSeconds={durationSeconds}
          playableVideoUrl={livePreviewUrl}
          initialCheckpoints={checkpoints}
        />
      </section>
    </div>
  );
}
