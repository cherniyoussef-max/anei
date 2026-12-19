"use client";

import { FormEvent, useRef, useState } from "react";
import { ChevronDown, ChevronUp, GripVertical } from "lucide-react";
import { useRouter } from "next/navigation";
import type { Locale } from "@/types";
import { AdminCourseRowActions } from "./AdminCourseRowActions";
import { AdminCourseInlineRename } from "./AdminCourseInlineRename";
import { AdminCourseBilingualField } from "@/components/admin/AdminCourseBilingualField";
import { extractApiErrors, reorderShortcut } from "@/components/admin/AdminCourseStudioUtils";

type ModuleRow = {
  courseId: string;
  id: string;
  position: number;
  titleFr: string;
  titleAr: string;
  descriptionFr: string;
  descriptionAr: string;
};

export function AdminModuleRow({
  locale,
  module,
  lessonCount,
  displayIndex,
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
  module: ModuleRow;
  lessonCount: number;
  displayIndex?: number;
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
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [titleFr, setTitleFr] = useState(module.titleFr);
  const [titleAr, setTitleAr] = useState(module.titleAr);
  const [descriptionFr, setDescriptionFr] = useState(module.descriptionFr);
  const [descriptionAr, setDescriptionAr] = useState(module.descriptionAr);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldErrors({});
    setFormError("");
    setState("loading");
    const payload = {
      titleFr: titleFr.trim(),
      titleAr: titleAr.trim(),
      descriptionFr: descriptionFr.trim(),
      descriptionAr: descriptionAr.trim(),
    };
    try {
      const res = await fetch(`/api/admin/modules/${module.id}`, {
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

  async function fallbackMove(delta: 1 | -1) {
    if (onMove) {
      onMove(delta);
      return;
    }
    const nextPosition = module.position + delta;
    if (nextPosition < 1) return;
    setState("loading");
    try {
      const res = await fetch(`/api/admin/modules/${module.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ position: nextPosition }),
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
          void fallbackMove(direction);
        }}
        className={`studio-draggable-row ${isDragging ? "is-dragging" : ""} ${isDragOver ? "is-drag-over" : ""}`}
      >
        <div className="flex items-center gap-2">
          {draggable ? (
            <span className="text-slate-400 cursor-grab hidden sm:inline-flex" aria-hidden="true">
              <GripVertical className="h-4 w-4" />
            </span>
          ) : null}
          <b>{displayIndex ?? module.position}</b>
        </div>
        <div>
          <AdminCourseInlineRename locale={locale} endpoint={`/api/admin/modules/${module.id}`} value={ar ? titleAr : titleFr}>
            <strong>{ar ? titleAr : titleFr}</strong>
          </AdminCourseInlineRename>
          <small>
            {lessonCount} {ar ? "دروس" : lessonCount <= 1 ? "leçon" : "leçons"}
          </small>
        </div>
        <div className="admin-list-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm min-h-11 min-w-11"
            disabled={state === "loading" || isFirst}
            onClick={() => void fallbackMove(-1)}
            aria-label={ar ? "نقل الوحدة لأعلى" : "Monter le module"}
            aria-keyshortcuts="Alt+ArrowUp"
          >
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm min-h-11 min-w-11"
            disabled={state === "loading" || isLast}
            onClick={() => void fallbackMove(1)}
            aria-label={ar ? "نقل الوحدة لأسفل" : "Descendre le module"}
            aria-keyshortcuts="Alt+ArrowDown"
          >
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-ghost btn-sm min-h-11" onClick={() => setEditing(true)}>
            {ar ? "تعديل" : "Modifier"}
          </button>
          <AdminCourseRowActions locale={locale} kind="modules" courseId={module.courseId}
            id={module.id} title={ar ? titleAr : titleFr} />
          {state === "error" ? (
            <small className="form-error">{ar ? "تعذر تغيير الترتيب." : "Échec du déplacement."}</small>
          ) : null}
        </div>
      </article>
    );
  }

  return (
    <article>
      <form ref={formRef} className="admin-course-form w-full space-y-4" onSubmit={submit} noValidate>
        <AdminCourseBilingualField
          locale={locale}
          nameFr="titleFr"
          nameAr="titleAr"
          labelFr={ar ? "عنوان الوحدة (بالفرنسية)" : "Titre du module (FR)"}
          labelAr={ar ? "عنوان الوحدة (بالعربية)" : "Titre du module (AR)"}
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
          labelFr={ar ? "وصف الوحدة (بالفرنسية)" : "Description du module (FR)"}
          labelAr={ar ? "وصف الوحدة (بالعربية)" : "Description du module (AR)"}
          valueFr={descriptionFr}
          valueAr={descriptionAr}
          onChangeFr={setDescriptionFr}
          onChangeAr={setDescriptionAr}
          errorFr={fieldErrors.descriptionFr}
          errorAr={fieldErrors.descriptionAr}
        />
        {formError ? <p role="alert" className="studio-field-error">{formError}</p> : null}
        <div className="admin-row-actions">
          <button className="btn btn-primary btn-sm min-h-11" disabled={state === "loading"}>
            {state === "loading" ? (ar ? "جارٍ الحفظ…" : "Enregistrement…") : ar ? "حفظ" : "Enregistrer"}
          </button>
          <button type="button" className="btn btn-ghost btn-sm min-h-11" onClick={() => setEditing(false)}>
            {ar ? "إلغاء" : "Annuler"}
          </button>
        </div>
      </form>
    </article>
  );
}
