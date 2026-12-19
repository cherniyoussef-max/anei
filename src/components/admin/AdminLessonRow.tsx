"use client";

import { FormEvent, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronUp, GripVertical, Pencil, Play } from "lucide-react";
import { useRouter } from "next/navigation";
import type { Locale } from "@/types";
import { AdminCourseRowActions } from "./AdminCourseRowActions";
import { AdminCourseInlineRename } from "./AdminCourseInlineRename";
import { AdminObjectUpload } from "@/components/admin/AdminObjectUpload";
import { AdminStreamVideoUploader } from "@/components/admin/AdminStreamVideoUploader";
import { AdminCourseBilingualField } from "@/components/admin/AdminCourseBilingualField";
import {
  extractApiErrors,
  formatLessonDuration,
  hasMissingLessonTranslation,
  reorderShortcut,
} from "@/components/admin/AdminCourseStudioUtils";

type LessonRow = {
  id: string;
  position: number;
  titleFr: string;
  titleAr: string;
  descriptionFr: string;
  descriptionAr: string;
  durationSeconds: number;
  mediaProvider: string;
  mediaRef?: string | null;
  preview?: boolean;
  moduleId?: string | null;
  videoUrl?: string | null;
  documentUrl?: string | null;
};

export function AdminLessonRow({
  locale,
  courseId,
  lesson,
  modules = [],
  coverage,
  previousPosition,
  nextPosition,
  displayPosition,
  isFirst,
  isLast,
  onMove,
  draggable,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  isDragging,
  isDragOver,
}: {
  locale: Locale;
  courseId: string;
  lesson: LessonRow;
  modules?: Array<{ id: string; title: string }>;
  coverage?: { languages: string[]; practiceCount: number; flashcardCount: number; checkpointCount?: number };
  previousPosition?: number;
  nextPosition?: number;
  displayPosition?: number;
  isFirst?: boolean;
  isLast?: boolean;
  onMove?: (direction: -1 | 1) => void;
  draggable?: boolean;
  onDragStart?: () => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDrop?: () => void;
  onDragEnd?: () => void;
  isDragging?: boolean;
  isDragOver?: boolean;
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [pendingUpload, setPendingUpload] = useState(false);
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [titleFr, setTitleFr] = useState(lesson.titleFr);
  const [titleAr, setTitleAr] = useState(lesson.titleAr);
  const [descriptionFr, setDescriptionFr] = useState(lesson.descriptionFr);
  const [descriptionAr, setDescriptionAr] = useState(lesson.descriptionAr);
  const [detectedDuration, setDetectedDuration] = useState(lesson.durationSeconds);
  const [editingManualDuration, setEditingManualDuration] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");

  const hasVideo = Boolean(lesson.videoUrl || (lesson.mediaProvider !== "internal" && lesson.mediaRef));
  const translation = hasMissingLessonTranslation(lesson);
  const lessonStudioUrl = `/${locale}/admin/courses/editor/${courseId}/lessons/${lesson.id}`;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const busy = Boolean(event.currentTarget.querySelector('[data-video-upload-busy="true"]'));
    setPendingUpload(busy);
    if (busy) return;
    setState("loading");
    setFieldErrors({});
    setFormError("");

    const f = new FormData(event.currentTarget);
    const rawProvider = String(f.get("mediaProvider") || "");
    const mediaRef = String(f.get("mediaRef") || "").trim();
    const mediaProvider =
      rawProvider === "cloudflare_stream" && !mediaRef
        ? lesson.mediaRef
          ? "cloudflare_stream"
          : "internal"
        : rawProvider;
    const videoUrl = String(f.get("videoUrl") || f.get("videoObjectKey") || "").trim();
    const documentObjectKey = String(f.get("documentObjectKey") || "").trim();

    const payload: Record<string, unknown> = {
      titleFr: titleFr.trim(),
      titleAr: titleAr.trim(),
      descriptionFr: descriptionFr.trim(),
      descriptionAr: descriptionAr.trim(),
      durationSeconds: Number(f.get("durationSeconds") ?? detectedDuration),
      preview: f.get("preview") === "on",
      moduleId: String(f.get("moduleId") || "") || null,
    };

    if (videoUrl) {
      payload.videoUrl = videoUrl;
      payload.mediaProvider = "internal";
      if (mediaRef) payload.mediaRef = mediaRef;
    } else if (mediaProvider) {
      payload.mediaProvider = mediaProvider;
      if (mediaRef) payload.mediaRef = mediaRef;
    }
    if (documentObjectKey) {
      payload.documentUrl = documentObjectKey;
    }

    try {
      const res = await fetch(`/api/admin/lessons/${lesson.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setEditing(false);
        setState("idle");
        router.refresh();
      } else {
        const extracted = extractApiErrors(body, locale);
        setFieldErrors(extracted.fieldErrors);
        setFormError(extracted.formError);
        setState("error");
        const firstKey = Object.keys(extracted.fieldErrors)[0];
        if (firstKey) {
          requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>(`[name="${firstKey}"]`)?.focus());
        }
      }
    } catch {
      setFormError(ar ? "تعذّر الاتصال. أعد المحاولة." : "Connexion interrompue. Réessayez.");
      setState("error");
    }
  }

  async function move(target: number | undefined, direction: -1 | 1) {
    if (onMove) {
      onMove(direction);
      return;
    }
    if (target === undefined) return;
    setState("loading");
    try {
      const res = await fetch(`/api/admin/lessons/${lesson.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ position: target }),
      });
      if (res.ok) {
        setState("idle");
        router.refresh();
      } else {
        setState("error");
      }
    } catch {
      setState("error");
    }
  }

  if (!editing) {
    return (
      <article
        draggable={draggable && state !== "loading"}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onDragEnd={onDragEnd}
        onKeyDown={(event) => {
          const direction = reorderShortcut(event);
          if (direction === null || state === "loading" || (direction < 0 ? isFirst : isLast)) return;
          event.preventDefault();
          void move(coverage ? (direction < 0 ? previousPosition : nextPosition) : lesson.position + direction, direction);
        }}
        className={`studio-lesson studio-draggable-row ${isDragging ? "is-dragging" : ""} ${isDragOver ? "is-drag-over" : ""}`}
      >
        <div className="studio-lesson-title">
          {draggable ? (
            <span className="text-slate-400 cursor-grab hidden sm:inline-flex mt-1" aria-hidden="true">
              <GripVertical className="h-4 w-4" />
            </span>
          ) : null}
          <span className="studio-lesson-position">{displayPosition ?? lesson.position}</span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <AdminCourseInlineRename locale={locale} endpoint={`/api/admin/lessons/${lesson.id}`}
                value={ar ? lesson.titleAr : lesson.titleFr}>
                <Link
                  href={lessonStudioUrl} prefetch={false}
                  className="font-semibold text-slate-900 hover:text-blue-700 hover:underline underline-offset-2"
                >
                  {ar ? lesson.titleAr : lesson.titleFr}
                </Link>
              </AdminCourseInlineRename>
              {translation.hasMissing ? (
                <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                  {translation.missingAr && translation.missingFr
                    ? ar
                      ? "ترجمة ناقصة"
                      : "Traduction à vérifier"
                    : translation.missingAr
                    ? ar
                      ? "ترجمة عربية ناقصة"
                      : "Traduction AR manquante"
                    : ar
                    ? "ترجمة فرنسية ناقصة"
                    : "Traduction FR manquante"}
                </span>
              ) : null}
            </div>
            <small>
              {hasVideo ? (ar ? "فيديو" : "Vidéo") : lesson.documentUrl ? (ar ? "مستند" : "Document") : coverage?.practiceCount ? (ar ? "اختبار" : "Quiz") : ar ? "درس نصي" : "Leçon texte"}
              {lesson.durationSeconds > 0 ? ` · ${formatLessonDuration(lesson.durationSeconds, locale)}` : ""}
            </small>
          </div>
        </div>

        {coverage && (
          <ul className="studio-lesson-metadata" aria-label={ar ? "مواد الدرس" : "Supports de la leçon"}>
            <li>
              {ar ? "النص" : "Transcription"}{" "}
              <strong dir="ltr">
                {coverage.languages.map((language) => language.toUpperCase()).join(" / ") ||
                  (ar ? "غير مضاف" : "À ajouter")}
              </strong>
            </li>
            <li>
              {ar ? "البطاقات" : "Fiches"} <strong>{coverage.flashcardCount}</strong>
            </li>
            <li>
              {ar ? "الاختبار" : "Quiz"} <strong>{coverage.practiceCount}</strong>
            </li>
            {typeof coverage.checkpointCount === "number" ? (
              <li>
                {ar ? "نقاط التفاعل" : "Points"} <strong>{coverage.checkpointCount}</strong>
              </li>
            ) : null}
          </ul>
        )}

        <div className="studio-lesson-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm min-h-11 min-w-11"
            disabled={state === "loading" || isFirst || (!onMove && (coverage ? previousPosition === undefined : lesson.position <= 1))}
            onClick={() => void move(coverage ? previousPosition : lesson.position - 1, -1)}
            aria-label={ar ? "نقل الدرس لأعلى" : "Monter"}
            aria-keyshortcuts="Alt+ArrowUp"
          >
            <ChevronUp size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm min-h-11 min-w-11"
            disabled={state === "loading" || isLast || (!onMove && Boolean(coverage && nextPosition === undefined))}
            onClick={() => void move(coverage ? nextPosition : lesson.position + 1, 1)}
            aria-label={ar ? "نقل الدرس لأسفل" : "Descendre"}
            aria-keyshortcuts="Alt+ArrowDown"
          >
            <ChevronDown size={16} aria-hidden="true" />
          </button>
          <Link className="btn btn-primary btn-sm min-h-11" href={lessonStudioUrl} prefetch={false}>
            {ar ? "تحرير الدرس" : "Éditer la leçon"}
          </Link>
          <button
            type="button"
            className="btn btn-secondary btn-sm min-h-11"
            onClick={() => setEditing(true)}
          >
            <Pencil size={14} aria-hidden="true" />
            {ar ? "تعديل" : "Modifier"}
          </button>
          <Link className="btn btn-ghost btn-sm min-h-11" href={`${lessonStudioUrl}/preview?stage=video`}>
            <Play size={14} aria-hidden="true" />
            {ar ? "معاينة" : "Aperçu"}
          </Link>
          <AdminCourseRowActions locale={locale} kind="lessons" courseId={courseId}
            id={lesson.id} title={ar ? titleAr : titleFr} />
        </div>
        {state === "error" && (
          <p role="alert" className="form-error">
            {ar ? "تعذّر تغيير الترتيب." : "Le déplacement a échoué."}
          </p>
        )}
      </article>
    );
  }

  return (
    <article>
      <form ref={formRef} className="admin-course-form space-y-4 w-full" onSubmit={submit} noValidate>
        <input type="hidden" name="durationSeconds" value={detectedDuration} />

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
          rows={2}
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
            <span className="text-[13px] font-semibold text-slate-800">{ar ? "الوحدة (اختياري)" : "Module (optionnel)"}</span>
            <select name="moduleId" defaultValue={lesson.moduleId ?? ""} className="studio-input">
              <option value="">{ar ? "بدون وحدة" : "Sans module"}</option>
              {modules.map((m) => (
                <option value={m.id} key={m.id}>
                  {m.title}
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-1.5">
            <span className="text-[13px] font-semibold text-slate-800">{ar ? "المدة" : "Durée"}</span>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 min-h-11">
              <span className="text-sm font-semibold text-slate-800 tabular-nums">
                {formatLessonDuration(detectedDuration, locale)}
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
              <div className="flex items-center gap-2 mt-1">
                <label className="text-xs text-slate-600 flex items-center gap-1.5">
                  <span>{ar ? "الدقائق" : "Minutes"}</span>
                  <input
                    type="number"
                    min={0}
                    max={1440}
                    className="studio-input !min-h-9 !w-24"
                    value={Math.floor(detectedDuration / 60)}
                    onChange={(e) => {
                      const mins = Math.max(0, Number(e.target.value) || 0);
                      setDetectedDuration(mins * 60 + (detectedDuration % 60));
                    }}
                  />
                </label>
              </div>
            ) : null}
          </div>
        </div>

        <label className="checkbox-row min-h-11">
          <input name="preview" type="checkbox" defaultChecked={lesson.preview ?? false} />
          <span>{ar ? "متاح كمعاينة عامة مجانية" : "Leçon en aperçu public gratuit"}</span>
        </label>

        <div className="grid gap-4">
          <AdminStreamVideoUploader
            locale={locale}
            lessonId={lesson.id}
            courseId={courseId}
            deferLessonAttachment
            initialMediaProvider={lesson.mediaProvider}
            initialMediaRef={lesson.mediaRef}
            initialVideoUrl={lesson.videoUrl}
            initialDurationSeconds={lesson.durationSeconds}
            onDurationDetected={(dur) => setDetectedDuration(dur)}
          />
          <div>
            {lesson.documentUrl ? (
              <p className="text-xs text-slate-600 mb-1">
                {ar ? "تم إرفاق مستند PDF حاليًا." : "Un document PDF est actuellement joint."}
              </p>
            ) : null}
            <AdminObjectUpload
              locale={locale}
              name="documentObjectKey"
              category="course"
              accept="application/pdf"
              labelFr="Remplacer le document PDF"
              labelAr="استبدال ملف PDF"
            />
          </div>
        </div>

        {formError ? <p role="alert" className="studio-field-error">{formError}</p> : null}

        <div className="admin-row-actions">
          <button className="btn btn-primary btn-sm min-h-11" disabled={state === "loading"}>
            {state === "loading" ? (ar ? "جارٍ الحفظ…" : "Enregistrement…") : ar ? "حفظ" : "Enregistrer"}
          </button>
          <button type="button" className="btn btn-ghost btn-sm min-h-11" onClick={() => setEditing(false)}>
            {ar ? "إلغاء" : "Annuler"}
          </button>
          {pendingUpload && (
            <p role="alert" className="form-error">
              {ar ? "انتظر اكتمال رفع الفيديو." : "Attendez la fin du transfert avant d’enregistrer."}
            </p>
          )}
        </div>
      </form>
    </article>
  );
}
