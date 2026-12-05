"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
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

export function AdminLessonRow({ locale, courseId, lesson, modules = [] }: { locale: Locale; courseId: string; lesson: LessonRow; modules?: Array<{ id: string; title: string }> }) {
  const ar = locale === "ar";
  const router = useRouter();
  const [pendingUpload, setPendingUpload] = useState(false);
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [position, setPosition] = useState(lesson.position);
  const [currentTitleFr, setCurrentTitleFr] = useState(lesson.titleFr);
  const [currentTitleAr, setCurrentTitleAr] = useState(lesson.titleAr);
  const [currentDuration, setCurrentDuration] = useState(lesson.durationSeconds);
  const [currentMediaProvider, setCurrentMediaProvider] = useState(lesson.mediaProvider);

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
        setCurrentTitleFr(payload.titleFr as string);
        setCurrentTitleAr(payload.titleAr as string);
        setCurrentDuration(payload.durationSeconds as number);
        if (mediaProvider) setCurrentMediaProvider(mediaProvider);
        setPosition(payload.position as number);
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

  async function move(delta: 1 | -1) {
    const nextPosition = position + delta;
    if (nextPosition < 1) return;
    const prevPosition = position;
    setPosition(nextPosition);
    setState("loading");
    try {
      const res = await fetch(`/api/admin/lessons/${lesson.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ position: nextPosition }) });
      if (res.ok) {
        setState("idle");
        router.refresh();
      } else {
        setPosition(prevPosition);
        setState("error");
      }
    } catch {
      setPosition(prevPosition);
      setState("error");
    }
  }

  if (!editing) return <article>
    <b>{position}</b>
    <div><strong>{ar ? currentTitleAr : currentTitleFr}</strong><small>{currentMediaProvider === "cloudflare_stream" ? "Cloudflare Stream" : currentMediaProvider} · {Math.round(currentDuration / 60)} min</small></div>
    <div className="admin-list-actions">
      <button type="button" className="btn btn-ghost btn-sm" disabled={state === "loading"} onClick={() => move(-1)} aria-label={ar ? "نقل لأعلى" : "Monter"}>↑</button>
      <button type="button" className="btn btn-ghost btn-sm" disabled={state === "loading"} onClick={() => move(1)} aria-label={ar ? "نقل لأسفل" : "Descendre"}>↓</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>{ar ? "تعديل" : "Modifier"}</button>
      <Link className="btn btn-secondary btn-sm" href={`/${locale}/admin/courses/editor/${courseId}/lessons/${lesson.id}/learning`}>{ar ? "النص والتدريب" : "Transcription et QCM"}</Link>
      <Link className="btn btn-ghost btn-sm" href={`/${locale}/admin/courses/editor/${courseId}/lessons/${lesson.id}/checkpoints`}>{ar ? "نقاط التفاعل" : "Checkpoints"}</Link>
      <AdminDeleteButton locale={locale} endpoint={`/api/admin/lessons/${lesson.id}`} confirmMessage={ar ? "هل تريد حذف هذا الدرس؟" : "Supprimer cette leçon ?"} />
      {state === "error" ? <small className="form-error">{ar ? "تعذر التحريك." : "Échec du déplacement."}</small> : null}
    </div>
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
