"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Play } from "lucide-react";
import { useStudioSave } from "./AdminCourseAutosave";
import type { TranscriptCue } from "@/lib/lesson-transcript";
import type { LessonLearningData } from "@/server/queries/learning-experience";
import type { Locale } from "@/types";
import { AdminCourseBilingualField } from "@/components/admin/AdminCourseBilingualField";
import {
  lessonFormat,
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
  version,
  actor,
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
  version: string;
  actor: string;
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
  const [activeStage, setActiveStage] = useState<StageKey>("video");
  const [format, setFormat] = useState(lessonFormat(lesson, questions.length) ?? "video");
  const [editingManualDuration, setEditingManualDuration] = useState(false);
  const [livePreviewUrl, setLivePreviewUrl] = useState<string | null>(playableVideoUrl);
  const { values, change, save, feedback, status, fieldErrors } = useStudioSave({
    locale, version, endpoint: `/api/admin/lessons/${lesson.id}`,
    storageKey: `studio:${actor}:lesson:${lesson.id}`,
    initial: {
      titleFr: lesson.titleFr, titleAr: lesson.titleAr, descriptionFr: lesson.descriptionFr, descriptionAr: lesson.descriptionAr,
      moduleId: lesson.moduleId ?? "", preview: lesson.preview, durationSeconds: lesson.durationSeconds,
      videoUrl: lesson.videoUrl ?? "", mediaProvider: lesson.mediaProvider, mediaRef: lesson.mediaRef ?? "",
      documentUrl: lesson.documentUrl ?? "",
    },
    payload: v => ({ ...v, moduleId: v.moduleId || null, mediaRef: v.mediaRef || null,
      videoUrl: v.videoUrl || null, documentUrl: v.documentUrl || null }),
  });
  const { titleFr, titleAr, descriptionFr, descriptionAr, moduleId, preview, durationSeconds } = values;
  const hasVideo = lessonFormat(values, questions.length) === "video";
  const translation = hasMissingLessonTranslation(values);
  const outlineHref = `/${locale}/admin/courses/editor/${courseId}?section=programme`;
  const previewHref = `/${locale}/admin/courses/editor/${courseId}/lessons/${lesson.id}/preview?stage=${activeStage}`;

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
              data-return-to-outline href={outlineHref} replace
              className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline"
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
            {feedback}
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
          <h2>{ar ? "المعلومات والمواد" : "Informations et supports"}</h2>
          <p className="small-muted">
            {ar
              ? "أدخل عنوان الدرس باللغتين ثم أضف المواد."
              : "Renseignez le titre dans les deux langues puis ajoutez les supports."}
          </p>
        </div>

        <form className="admin-course-form space-y-5" onSubmit={event => { event.preventDefault(); void save(); }} noValidate>
          <input type="hidden" name="durationSeconds" value={durationSeconds} />

          <AdminCourseBilingualField
            locale={locale}
            nameFr="titleFr"
            nameAr="titleAr"
            labelFr={ar ? "عنوان الدرس (بالفرنسية)" : "Titre de la leçon (FR)"}
            labelAr={ar ? "عنوان الدرس (بالعربية)" : "Titre de la leçon (AR)"}
            valueFr={titleFr}
            valueAr={titleAr}
            onChangeFr={titleFr => change({ titleFr })}
            onChangeAr={titleAr => change({ titleAr })}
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
            onChangeFr={descriptionFr => change({ descriptionFr })}
            onChangeAr={descriptionAr => change({ descriptionAr })}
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
                onChange={(e) => change({ moduleId: e.target.value })}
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
                        change({ durationSeconds: mins * 60 + (durationSeconds % 60) });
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
              onChange={(e) => change({ preview: e.target.checked })}
            />
            <span>{ar ? "معاينة عامة مجانية" : "Leçon en aperçu public gratuit"}</span>
          </label>

          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{ar ? "نوع المحتوى" : "Type de contenu"}</legend>
            <div className="flex flex-wrap gap-2">
              {(["video", "document", "quiz"] as const).map(type =>
                <button key={type} type="button" aria-pressed={format === type}
                  className={`btn min-h-11 ${format === type ? "btn-primary" : "btn-secondary"}`}
                  onClick={() => {
                    setFormat(type);
                    setActiveStage(type === "quiz" ? "quiz" : "video");
                  }}>
                  {type === "video" ? ar ? "فيديو" : "Vidéo" : type === "document" ? ar ? "مستند" : "Document" : ar ? "اختبار" : "Quiz"}
                </button>)}
            </div>
            <p className="small-muted">{ar ? "يمكن الجمع بين أنواع المحتوى في الدرس نفسه." : "Vous pouvez combiner plusieurs types de contenu dans cette leçon."}</p>
          </fieldset>
          <div hidden={format !== "video"}>
            <AdminStreamVideoUploader
              locale={locale}
              lessonId={lesson.id}
              courseId={courseId}
              deferLessonAttachment
              initialMediaProvider={lesson.mediaProvider}
              initialMediaRef={lesson.mediaRef}
              initialVideoUrl={lesson.videoUrl}
              initialDurationSeconds={lesson.durationSeconds}
              onDurationDetected={detected => {
                if (detected > 0) change({ durationSeconds: detected });
              }}
              onUploaded={result => {
                const nextUrl = result.videoUrl ?? "";
                change({ videoUrl: nextUrl, mediaProvider: result.provider,
                  mediaRef: result.mediaRef, durationSeconds: result.durationSeconds || durationSeconds });
                if (nextUrl.startsWith("/") || nextUrl.startsWith("http")) setLivePreviewUrl(nextUrl);
                void save();
              }}
            />
          </div>
          {format === "quiz" && <a href="#quiz" className="btn btn-secondary min-h-11">
            {ar ? "تحرير أسئلة الاختبار" : "Modifier les questions du quiz"}
          </a>}
          <div hidden={format !== "document"} className="space-y-1.5">
            {lesson.documentUrl ? (
              <p className="text-xs text-slate-600">
                {ar ? "مستند PDF مرفق حاليًا." : "Un document PDF est déjà joint à cette leçon."}
              </p>
            ) : null}
            <AdminObjectUpload
              locale={locale}
              name="documentObjectKey"
              onUploaded={documentUrl => change({ documentUrl })}
              category="course"
              accept="application/pdf"
              labelFr="Document PDF d’accompagnement (facultatif)"
              labelAr="ملف PDF مرفق (اختياري)"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button className="btn btn-primary min-h-11" disabled={status === "saving"}>
              {status === "saving"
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
          playableVideoUrl={livePreviewUrl ?? playableVideoUrl}
          initialCheckpoints={checkpoints}
        />
      </section>
    </div>
  );
}
