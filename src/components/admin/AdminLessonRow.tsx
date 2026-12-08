"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronUp, Pencil, Play } from "lucide-react";
import { useRouter } from "next/navigation";
import type { Locale } from "@/types";
import { AdminDeleteButton } from "@/components/admin/AdminDeleteButton";
import { AdminObjectUpload } from "@/components/admin/AdminObjectUpload";
import { AdminStreamVideoUploader } from "@/components/admin/AdminStreamVideoUploader";

type LessonRow = {
  id: string; position: number; titleFr: string; titleAr: string; descriptionFr: string; descriptionAr: string;
  durationSeconds: number; mediaProvider: string; mediaRef?: string | null; preview?: boolean; moduleId?: string | null;
  videoUrl?: string | null; documentUrl?: string | null;
};

export function AdminLessonRow({ locale, courseId, lesson, modules = [], coverage, previousPosition, nextPosition, displayPosition }: {
  locale: Locale; courseId: string; lesson: LessonRow; modules?: Array<{ id: string; title: string }>;
  coverage?: { languages: string[]; practiceCount: number; flashcardCount: number }; previousPosition?: number; nextPosition?: number; displayPosition?: number;
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const [pendingUpload, setPendingUpload] = useState(false);
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const busy = Boolean(event.currentTarget.querySelector('[data-video-upload-busy="true"]'));
    setPendingUpload(busy);
    if (busy) return;
    setState("loading");
    const f = new FormData(event.currentTarget);
    const rawProvider = String(f.get("mediaProvider") || "");
    const mediaRef = String(f.get("mediaRef") || "").trim();
    const mediaProvider = rawProvider === "cloudflare_stream" && !mediaRef ? (lesson.mediaRef ? "cloudflare_stream" : "internal") : rawProvider;
    const videoUrl = String(f.get("videoUrl") || f.get("videoObjectKey") || "").trim();
    const documentObjectKey = String(f.get("documentObjectKey") || "").trim();

    const payload: Record<string, unknown> = {
      position: Number(f.get("position")),
      titleFr: String(f.get("titleFr")),
      titleAr: String(f.get("titleAr")),
      descriptionFr: String(f.get("descriptionFr") || ""),
      descriptionAr: String(f.get("descriptionAr") || ""),
      durationSeconds: Number(f.get("durationSeconds")),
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
      const res = await fetch(`/api/admin/lessons/${lesson.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (res.ok) {
        setEditing(false);
        setState("idle");
        router.refresh();
      } else {
        setState("error");
      }
    } catch {
      setState("error");
    }
  }

  async function move(target: number | undefined) {
    if (target === undefined) return;
    setState("loading");
    try {
      const res = await fetch(`/api/admin/lessons/${lesson.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ position: target }) });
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

  const base = `/${locale}/admin/courses/editor/${courseId}/lessons/${lesson.id}`;
  const minutes = Math.ceil(lesson.durationSeconds / 60);
  const hasVideo = Boolean(lesson.videoUrl || (lesson.mediaProvider !== "internal" && lesson.mediaRef));

  if (!editing) return <article className="studio-lesson">
    <div className="studio-lesson-title">
      <span className="studio-lesson-position">{displayPosition ?? lesson.position}</span>
      <div>
        <strong>{ar ? lesson.titleAr : lesson.titleFr}</strong>
        <small>{hasVideo ? (ar ? "فيديو" : "Vidéo") : (ar ? "درس نصي" : "Leçon texte")}{minutes > 0 ? ` · ${minutes} ${ar ? "د" : "min"}` : ""}</small>
      </div>
    </div>
    {coverage && <ul className="studio-lesson-metadata" aria-label={ar ? "مواد الدرس" : "Supports de la leçon"}>
      <li>{ar ? "النص" : "Transcription"} <strong dir="ltr">{coverage.languages.map(language => language.toUpperCase()).join(" / ") || (ar ? "غير مضاف" : "À ajouter")}</strong></li>
      <li>{ar ? "بطاقات المراجعة" : "Cartes recto / verso"} <strong>{coverage.flashcardCount}</strong></li>
      <li>{ar ? "أسئلة التدريب" : "Quiz post-vidéo"} <strong>{coverage.practiceCount}</strong></li>
      {hasVideo && (coverage.flashcardCount === 0 || coverage.practiceCount === 0) && (
        <li>
          <Link href={`${base}/learning`} className="font-semibold text-amber-800 underline underline-offset-2">
            {ar ? "أضف بطاقات / اختباراً بعد الفيديو" : "À compléter : cartes / quiz"}
          </Link>
        </li>
      )}
    </ul>}
    <div className="studio-lesson-actions">
      <button type="button" className="btn btn-ghost btn-sm" disabled={state === "loading" || (coverage ? previousPosition === undefined : lesson.position <= 1)} onClick={() => move(coverage ? previousPosition : lesson.position - 1)} aria-label={ar ? "نقل لأعلى" : "Monter"}><ChevronUp size={16} aria-hidden="true" /></button>
      <button type="button" className="btn btn-ghost btn-sm" disabled={state === "loading" || (coverage && nextPosition === undefined)} onClick={() => move(coverage ? nextPosition : lesson.position + 1)} aria-label={ar ? "نقل لأسفل" : "Descendre"}><ChevronDown size={16} aria-hidden="true" /></button>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(true)}><Pencil size={14} aria-hidden="true" />{ar ? "تعديل" : "Modifier"}</button>
      <Link className="btn btn-ghost btn-sm" href={`${base}/learning`}>{ar ? "النص والتدريب" : "Supports pédagogiques"}</Link>
      <Link className="btn btn-ghost btn-sm" href={`${base}/preview`}><Play size={14} aria-hidden="true" />{ar ? "معاينة" : "Aperçu"}</Link>
      <details className="studio-extra-actions">
        <summary>{ar ? "المزيد" : "Plus d’actions"}</summary>
        <div>
          <Link className="btn btn-ghost btn-sm" href={`${base}/checkpoints`}>{ar ? "نقاط التفاعل" : "Points d’interaction"}</Link>
          <AdminDeleteButton locale={locale} endpoint={`/api/admin/lessons/${lesson.id}`} confirmMessage={ar ? "هل تريد حذف هذا الدرس؟" : "Supprimer cette leçon ?"} />
        </div>
      </details>
    </div>
    {state === "error" && <p role="alert" className="form-error">{ar ? "تعذّر تغيير الترتيب." : "Le déplacement a échoué."}</p>}
  </article>;

  return <article>
    <form className="admin-course-form" onSubmit={submit}>
      <div className="field-row"><label><span>{ar ? "الترتيب" : "Position"}</span><input name="position" type="number" min="1" defaultValue={lesson.position} required /></label><label><span>{ar ? "المدة بالثواني" : "Durée (secondes)"}</span><input name="durationSeconds" type="number" min="0" defaultValue={lesson.durationSeconds} required /></label></div>
      <div className="field-row"><label><span>Titre FR</span><input name="titleFr" defaultValue={lesson.titleFr} required /></label><label><span>العنوان AR</span><input name="titleAr" dir="rtl" defaultValue={lesson.titleAr} required /></label></div>
      <div className="field-row"><label><span>Description FR</span><textarea name="descriptionFr" defaultValue={lesson.descriptionFr} /></label><label><span>الوصف AR</span><textarea name="descriptionAr" dir="rtl" defaultValue={lesson.descriptionAr} /></label></div>
      <div className="field-row">
        <label><span>{ar ? "الوحدة (اختياري)" : "Module (optionnel)"}</span>
          <select name="moduleId" defaultValue={lesson.moduleId ?? ""}>
            <option value="">{ar ? "بدون وحدة" : "Sans module"}</option>
            {modules.map((module) => <option value={module.id} key={module.id}>{module.title}</option>)}
          </select>
        </label>
        <label className="checkbox-row"><input name="preview" type="checkbox" defaultChecked={lesson.preview ?? false} /><span>{ar ? "معاينة عامة" : "Leçon en aperçu public"}</span></label>
      </div>
      <div className="field-row" style={{ display: "grid", gap: "14px" }}>
        <AdminStreamVideoUploader
          locale={locale}
          lessonId={lesson.id}
          courseId={courseId}
          deferLessonAttachment
          initialMediaProvider={lesson.mediaProvider}
          initialMediaRef={lesson.mediaRef}
          initialVideoUrl={lesson.videoUrl}
          initialDurationSeconds={lesson.durationSeconds}
        />
        <div>
          {lesson.documentUrl ? <p className="small-muted">{ar ? "الوثيقة الحالية:" : "Document actuel :"} <code className="object-key-preview">{lesson.documentUrl}</code></p> : null}
          <AdminObjectUpload locale={locale} name="documentObjectKey" category="course" accept="application/pdf" labelFr="Remplacer le document PDF" labelAr="استبدال ملف PDF"/>
        </div>
      </div>

      <div className="admin-row-actions">
        <button className="btn btn-primary btn-sm" disabled={state === "loading"}>{ar ? "حفظ" : "Enregistrer"}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>{ar ? "إلغاء" : "Annuler"}</button>
        {pendingUpload && <p role="alert" className="form-error">{ar ? "انتظر اكتمال رفع الفيديو." : "Attendez la fin du transfert avant d’enregistrer."}</p>}
        {state === "error" ? <small className="form-error">{ar ? "تعذر الحفظ." : "Échec de l’enregistrement."}</small> : null}
      </div>
    </form>
  </article>;
}
