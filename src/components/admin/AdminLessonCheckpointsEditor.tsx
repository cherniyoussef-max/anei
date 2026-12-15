"use client";

import { FormEvent, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Minus, Pause, Play, Plus, Trash2 } from "lucide-react";
import type { Locale } from "@/types";
import { sanitizeMediaPreviewUrl } from "@/lib/security/url-allowlist";
import { AdminCourseBilingualField } from "@/components/admin/AdminCourseBilingualField";
import {
  clampTriggerSecondsToDuration,
  extractApiErrors,
  formatTimestamp,
} from "@/components/admin/AdminCourseStudioUtils";

export type CheckpointItem = {
  id: string;
  triggerSeconds: number;
  kind: string;
  promptFr: string;
  promptAr: string;
  options: Array<{ id: string; textFr: string; textAr: string }> | null;
  correctOptionId: string | null;
  position: number;
};

const OPTION_KEYS = ["a", "b", "c", "d"] as const;

export function AdminLessonCheckpointsEditor({
  locale,
  lessonId,
  durationSeconds,
  playableVideoUrl,
  initialCheckpoints,
}: {
  locale: Locale;
  lessonId: string;
  durationSeconds: number;
  playableVideoUrl?: string | null;
  initialCheckpoints: CheckpointItem[];
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const [optimisticCheckpoints, setOptimisticCheckpoints] = useState<{
    base: CheckpointItem[];
    list: CheckpointItem[];
  } | null>(null);
  const checkpoints =
    optimisticCheckpoints?.base === initialCheckpoints
      ? optimisticCheckpoints.list
      : initialCheckpoints;
  function setCheckpoints(
    updater: CheckpointItem[] | ((prev: CheckpointItem[]) => CheckpointItem[]),
  ) {
    setOptimisticCheckpoints((prev) => {
      const current = prev?.base === initialCheckpoints ? prev.list : initialCheckpoints;
      const next = typeof updater === "function" ? updater(current) : updater;
      return { base: initialCheckpoints, list: next };
    });
  }
  const [loadedVideoDuration, setLoadedVideoDuration] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState(false);

  const [creatingAt, setCreatingAt] = useState<number | null>(null);
  const [postVideo, setPostVideo] = useState(false);
  const [kind, setKind] = useState<"REFLECTION" | "QUIZ">("REFLECTION");
  const [promptFr, setPromptFr] = useState("");
  const [promptAr, setPromptAr] = useState("");
  const [optionValues, setOptionValues] = useState<Record<string, { fr: string; ar: string }>>({
    a: { fr: "", ar: "" },
    b: { fr: "", ar: "" },
    c: { fr: "", ar: "" },
    d: { fr: "", ar: "" },
  });
  const [correctOptionId, setCorrectOptionId] = useState<string>("a");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "error">("idle");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragPreviewSeconds, setDragPreviewSeconds] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const effectiveTimelineMax = Math.max(
    1,
    durationSeconds > 0 ? durationSeconds : loadedVideoDuration > 0 ? loadedVideoDuration : 60,
  );
  const maxTriggerSeconds = durationSeconds > 0 ? Math.floor(durationSeconds) : 86400;
  const safeVideoSrc = sanitizeMediaPreviewUrl(playableVideoUrl, { allowBlob: true });

  function seekTo(seconds: number) {
    const clamped = Math.max(0, Math.min(effectiveTimelineMax, Math.floor(seconds)));
    setCurrentTime(clamped);
    if (videoRef.current && Number.isFinite(videoRef.current.duration)) {
      videoRef.current.currentTime = clamped;
    }
  }

  function togglePlay() {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play().catch(() => undefined);
    } else {
      vid.pause();
    }
  }

  function openCreatorAtCurrentTime() {
    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
    }
    setPostVideo(false);
    setCreatingAt(clampTriggerSecondsToDuration(Math.floor(currentTime), durationSeconds));
    setFieldErrors({});
    setFormError("");
  }

  function secondsFromPointer(clientX: number): number {
    const track = trackRef.current;
    if (!track) return 0;
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return clampTriggerSecondsToDuration(Math.round(ratio * effectiveTimelineMax), durationSeconds);
  }

  async function updateCheckpointSeconds(checkpointId: string, nextSeconds: number) {
    const bounded = clampTriggerSecondsToDuration(nextSeconds, durationSeconds);
    const snapshot = checkpoints;
    setBusyId(checkpointId);
    setCheckpoints((prev) =>
      prev
        .map((cp) => (cp.id === checkpointId ? { ...cp, triggerSeconds: bounded } : cp))
        .sort((a, b) => a.triggerSeconds - b.triggerSeconds),
    );
    try {
      const res = await fetch(`/api/admin/lessons/${lessonId}/checkpoints/${checkpointId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ triggerSeconds: bounded }),
      });
      if (!res.ok) {
        setCheckpoints(snapshot);
      } else {
        router.refresh();
      }
    } catch {
      setCheckpoints(snapshot);
    } finally {
      setBusyId(null);
    }
  }

  async function deleteCheckpoint(checkpointId: string) {
    if (!window.confirm(ar ? "هل تريد حذف نقطة التفاعل هذه؟" : "Supprimer ce point d’interaction ?")) return;
    setBusyId(checkpointId);
    try {
      const res = await fetch(`/api/admin/lessons/${lessonId}/checkpoints/${checkpointId}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setCheckpoints((prev) => prev.filter((cp) => cp.id !== checkpointId));
        router.refresh();
      }
    } finally {
      setBusyId(null);
    }
  }

  async function submitNewCheckpoint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldErrors({});
    setFormError("");

    const localErrors: Record<string, string> = {};
    if (promptFr.trim().length < 3) {
      localErrors.promptFr = ar ? "أدخل السؤال بالفرنسية (3 أحرف على الأقل)." : "Saisissez la question en français (3 caractères minimum).";
    }
    if (promptAr.trim().length < 3) {
      localErrors.promptAr = ar ? "أدخل السؤال بالعربية (3 أحرف على الأقل)." : "Saisissez la question en arabe (3 caractères minimum).";
    }

    const options =
      kind === "QUIZ"
        ? OPTION_KEYS.map((key) => ({
            id: key,
            textFr: optionValues[key].fr.trim(),
            textAr: optionValues[key].ar.trim(),
          })).filter((o) => o.textFr && o.textAr)
        : undefined;

    if (kind === "QUIZ" && (!options || options.length < 2)) {
      localErrors.options = ar
        ? "أضف خيارين على الأقل باللغتين لسؤال الاختيار."
        : "Renseignez au moins 2 options en français et en arabe.";
    }
    if (kind === "QUIZ" && options && !options.some((o) => o.id === correctOptionId)) {
      localErrors.correctOptionId = ar ? "اختر إجابة صحيحة من الخيارات المعبأة." : "Sélectionnez une bonne réponse parmi les options remplies.";
    }

    if (Object.keys(localErrors).length) {
      setFieldErrors(localErrors);
      setFormError(ar ? "يرجى تصحيح الحقول المحددة." : "Veuillez compléter les champs signalés.");
      const firstKey = Object.keys(localErrors)[0];
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>(`[name="${firstKey}"]`)?.focus());
      return;
    }

    const triggerSeconds = postVideo
      ? clampTriggerSecondsToDuration(effectiveTimelineMax, durationSeconds)
      : clampTriggerSecondsToDuration(creatingAt ?? Math.floor(currentTime), durationSeconds);

    setSaveState("saving");
    try {
      const res = await fetch(`/api/admin/lessons/${lessonId}/checkpoints`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          triggerSeconds,
          kind,
          promptFr: promptFr.trim(),
          promptAr: promptAr.trim(),
          ...(kind === "QUIZ" ? { options, correctOptionId } : {}),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.checkpoint) {
        const extracted = extractApiErrors(body, locale);
        setFieldErrors(extracted.fieldErrors);
        setFormError(extracted.formError);
        setSaveState("error");
        return;
      }

      setCheckpoints((prev) =>
        [...prev, body.checkpoint as CheckpointItem].sort((a, b) => a.triggerSeconds - b.triggerSeconds),
      );
      setPromptFr("");
      setPromptAr("");
      setOptionValues({
        a: { fr: "", ar: "" },
        b: { fr: "", ar: "" },
        c: { fr: "", ar: "" },
        d: { fr: "", ar: "" },
      });
      setCreatingAt(null);
      setPostVideo(false);
      setSaveState("idle");
      router.refresh();
    } catch {
      setFormError(ar ? "تعذّر الاتصال. أعد المحاولة." : "Connexion interrompue. Réessayez.");
      setSaveState("error");
    }
  }

  return (
    <div className="space-y-5">
      {/* Compact video + timeline picker */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
        {safeVideoSrc ? (
          <div className="space-y-3">
            <video
              ref={videoRef}
              src={safeVideoSrc}
              controls
              playsInline
              preload="metadata"
              onLoadedMetadata={(e) => {
                const dur = Math.round(e.currentTarget.duration);
                if (Number.isFinite(dur) && dur > 0) setLoadedVideoDuration(dur);
              }}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              className="aspect-video w-full max-h-[320px] rounded-lg bg-slate-950"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={togglePlay}
                  className="btn btn-secondary btn-sm min-h-10 inline-flex items-center gap-1.5"
                >
                  {isPlaying ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
                  <span>{isPlaying ? (ar ? "إيقاف مؤقت" : "Pause") : ar ? "تشغيل" : "Lire"}</span>
                </button>
                <span className="text-xs font-mono font-semibold text-slate-800 tabular-nums" dir="ltr">
                  {formatTimestamp(currentTime)} / {formatTimestamp(effectiveTimelineMax)}
                </span>
              </div>

              <button
                type="button"
                onClick={openCreatorAtCurrentTime}
                className="btn btn-primary btn-sm min-h-11 inline-flex items-center gap-1.5"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>
                  {ar
                    ? `إضافة نقطة هنا (${formatTimestamp(currentTime)})`
                    : `Ajouter un point ici (${formatTimestamp(currentTime)})`}
                </span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              {ar
                ? "اختر لحظة على الشريط الزمني أدناه أو أضف فيديو الدرس لتحديد اللحظة بدقة."
                : "Cliquez sur la barre temporelle ci-dessous (ou ajoutez d’abord la vidéo de la leçon)."}
            </div>
            <button
              type="button"
              onClick={openCreatorAtCurrentTime}
              className="btn btn-primary btn-sm min-h-11 inline-flex items-center gap-1.5"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>
                {ar
                  ? `إضافة نقطة هنا (${formatTimestamp(currentTime)})`
                  : `Ajouter un point ici (${formatTimestamp(currentTime)})`}
              </span>
            </button>
          </div>
        )}

        {/* Scrubbable timeline with draggable markers (LTR media axis per Material Design bidi) */}
        <div className="space-y-1.5" dir="ltr">
          <div
            ref={trackRef}
            className="studio-timeline-track"
            role="slider"
            tabIndex={0}
            aria-label={ar ? "الخط الزمني للفيديو" : "Ligne temporelle de la vidéo"}
            aria-valuemin={0}
            aria-valuemax={effectiveTimelineMax}
            aria-valuenow={Math.floor(currentTime)}
            onClick={(e) => {
              if (draggingId) return;
              seekTo(secondsFromPointer(e.clientX));
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") {
                e.preventDefault();
                seekTo(currentTime + 1);
              } else if (e.key === "ArrowLeft") {
                e.preventDefault();
                seekTo(currentTime - 1);
              }
            }}
            onPointerMove={(e) => {
              if (!draggingId) return;
              setDragPreviewSeconds(secondsFromPointer(e.clientX));
            }}
            onPointerUp={(e) => {
              if (!draggingId) return;
              const targetSeconds = dragPreviewSeconds ?? secondsFromPointer(e.clientX);
              const targetId = draggingId;
              setDraggingId(null);
              setDragPreviewSeconds(null);
              void updateCheckpointSeconds(targetId, targetSeconds);
            }}
          >
            <div
              className="studio-timeline-fill"
              style={{ width: `${Math.min(100, (currentTime / effectiveTimelineMax) * 100)}%` }}
            />
            <div
              className="studio-timeline-playhead"
              style={{ left: `${Math.min(100, (currentTime / effectiveTimelineMax) * 100)}%` }}
            />

            {checkpoints.map((cp, index) => {
              const displaySec = draggingId === cp.id && dragPreviewSeconds !== null ? dragPreviewSeconds : cp.triggerSeconds;
              const pct = Math.max(0, Math.min(100, (displaySec / effectiveTimelineMax) * 100));
              return (
                <button
                  key={cp.id}
                  type="button"
                  className={`studio-timeline-marker ${draggingId === cp.id ? "is-active" : ""}`}
                  style={{ left: `${pct}%` }}
                  title={`${formatTimestamp(displaySec)} — ${ar ? cp.promptAr : cp.promptFr}`}
                  aria-label={`${ar ? "نقطة تفاعل" : "Point d’interaction"} ${index + 1} · ${formatTimestamp(displaySec)}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    seekTo(cp.triggerSeconds);
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setDraggingId(cp.id);
                    setDragPreviewSeconds(cp.triggerSeconds);
                    trackRef.current?.setPointerCapture(e.pointerId);
                  }}
                >
                  {index + 1}
                </button>
              );
            })}
          </div>
          <div className="flex justify-between text-[11px] font-mono text-slate-500">
            <span>0:00</span>
            <span>{formatTimestamp(effectiveTimelineMax)}</span>
          </div>
        </div>
      </div>

      {/* Inline checkpoint creator at picked moment */}
      {creatingAt !== null ? (
        <form
          ref={formRef}
          onSubmit={submitNewCheckpoint}
          noValidate
          className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-sm text-slate-900">
                {postVideo
                  ? ar
                    ? "نقطة تفاعل بعد الفيديو"
                    : "Point après la vidéo"
                  : ar
                  ? `نقطة تفاعل عند ${formatTimestamp(creatingAt)}`
                  : `Point à ${formatTimestamp(creatingAt)}`}
              </strong>
              {!postVideo ? (
                <div className="inline-flex items-center gap-1" dir="ltr">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm !min-h-9 !px-2 text-xs"
                    disabled={(creatingAt ?? 0) <= 0}
                    onClick={() => setCreatingAt((s) => Math.max(0, (s ?? 0) - 1))}
                    aria-label={ar ? "تقديم ثانية للخلف" : "Reculer d’une seconde"}
                  >
                    <Minus className="h-3.5 w-3.5" aria-hidden="true" /> 1 s
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm !min-h-9 !px-2 text-xs"
                    disabled={(creatingAt ?? 0) >= maxTriggerSeconds}
                    onClick={() => setCreatingAt((s) => Math.min(maxTriggerSeconds, (s ?? 0) + 1))}
                    aria-label={ar ? "تقديم ثانية للأمام" : "Avancer d’une seconde"}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" /> 1 s
                  </button>
                </div>
              ) : null}
            </div>

            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={postVideo}
                onChange={(e) => setPostVideo(e.target.checked)}
                className="h-4 w-4 accent-blue-600"
              />
              <span>{ar ? "بعد نهاية الفيديو" : "Placer après la vidéo"}</span>
            </label>
          </div>

          <label className="grid gap-1.5">
            <span className="text-[13px] font-semibold text-slate-800">{ar ? "نوع التفاعل" : "Type d’interaction"}</span>
            <select
              className="studio-input"
              value={kind}
              onChange={(e) => setKind(e.target.value as "REFLECTION" | "QUIZ")}
            >
              <option value="REFLECTION">{ar ? "سؤال تأمل مفتوح" : "Réflexion (question ouverte)"}</option>
              <option value="QUIZ">{ar ? "سؤال اختيار من متعدد" : "Question à choix"}</option>
            </select>
          </label>

          <AdminCourseBilingualField
            locale={locale}
            nameFr="promptFr"
            nameAr="promptAr"
            type="textarea"
            rows={2}
            labelFr={ar ? "السؤال (بالفرنسية)" : "Question (FR)"}
            labelAr={ar ? "السؤال (بالعربية)" : "Question (AR)"}
            valueFr={promptFr}
            valueAr={promptAr}
            onChangeFr={setPromptFr}
            onChangeAr={setPromptAr}
            errorFr={fieldErrors.promptFr}
            errorAr={fieldErrors.promptAr}
            required
          />

          {kind === "QUIZ" ? (
            <div className="space-y-3">
              {OPTION_KEYS.map((key, idx) => (
                <AdminCourseBilingualField
                  key={key}
                  locale={locale}
                  nameFr={`option-${key}-fr`}
                  nameAr={`option-${key}-ar`}
                  labelFr={ar ? `الخيار ${idx + 1} (بالفرنسية)` : `Option ${idx + 1} (FR)`}
                  labelAr={ar ? `الخيار ${idx + 1} (بالعربية)` : `Option ${idx + 1} (AR)`}
                  valueFr={optionValues[key].fr}
                  valueAr={optionValues[key].ar}
                  onChangeFr={(v) =>
                    setOptionValues((prev) => ({ ...prev, [key]: { ...prev[key], fr: v } }))
                  }
                  onChangeAr={(v) =>
                    setOptionValues((prev) => ({ ...prev, [key]: { ...prev[key], ar: v } }))
                  }
                />
              ))}
              {fieldErrors.options ? (
                <p role="alert" className="studio-field-error">
                  {fieldErrors.options}
                </p>
              ) : null}

              <label className="grid gap-1.5">
                <span className="text-[13px] font-semibold text-slate-800">
                  {ar ? "الإجابة الصحيحة" : "Bonne réponse"}
                </span>
                <select
                  name="correctOptionId"
                  className="studio-input"
                  value={correctOptionId}
                  onChange={(e) => setCorrectOptionId(e.target.value)}
                >
                  {OPTION_KEYS.map((key, idx) => (
                    <option key={key} value={key}>
                      {ar ? `الخيار ${idx + 1}` : `Option ${idx + 1}`}
                    </option>
                  ))}
                </select>
                {fieldErrors.correctOptionId ? (
                  <p role="alert" className="studio-field-error">
                    {fieldErrors.correctOptionId}
                  </p>
                ) : null}
              </label>
            </div>
          ) : null}

          {formError ? <p role="alert" className="studio-field-error">{formError}</p> : null}

          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary min-h-11" disabled={saveState === "saving"}>
              {saveState === "saving"
                ? ar
                  ? "جارٍ الحفظ…"
                  : "Enregistrement…"
                : ar
                ? "حفظ نقطة التفاعل"
                : "Enregistrer le point"}
            </button>
            <button
              type="button"
              className="btn btn-ghost min-h-11"
              onClick={() => setCreatingAt(null)}
            >
              {ar ? "إلغاء" : "Annuler"}
            </button>
          </div>
        </form>
      ) : null}

      {/* Existing checkpoints list with ±1s nudge and delete */}
      {checkpoints.length > 0 ? (
        <ul className="space-y-2" aria-label={ar ? "نقاط التفاعل الحالية" : "Points d’interaction enregistrés"}>
          {checkpoints.map((cp, index) => (
            <li
              key={cp.id}
              className="rounded-lg border border-slate-200 bg-white p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 text-white text-xs font-bold flex-none">
                  {index + 1}
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-900">
                    <button
                      type="button"
                      onClick={() => seekTo(cp.triggerSeconds)}
                      className="font-mono text-blue-700 hover:underline cursor-pointer"
                      dir="ltr"
                    >
                      {formatTimestamp(cp.triggerSeconds)}
                    </button>
                    {durationSeconds > 0 && cp.triggerSeconds >= durationSeconds ? (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">
                        {ar ? "بعد الفيديو" : "Post-vidéo"}
                      </span>
                    ) : null}
                    <span className="text-slate-500">
                      {cp.kind === "QUIZ" ? (ar ? "اختيار من متعدد" : "Quiz") : ar ? "تأمل" : "Réflexion"}
                    </span>
                  </div>
                  <p className="text-sm text-slate-800 mt-0.5 break-words">
                    {ar ? cp.promptAr : cp.promptFr}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-none">
                <button
                  type="button"
                  disabled={busyId === cp.id || cp.triggerSeconds <= 0}
                  onClick={() => void updateCheckpointSeconds(cp.id, cp.triggerSeconds - 1)}
                  className="btn btn-ghost btn-sm min-h-10"
                  aria-label={ar ? "تقديم نقطة التفاعل ثانية للخلف" : "Reculer d’1 seconde"}
                >
                  -1 s
                </button>
                <button
                  type="button"
                  disabled={busyId === cp.id || cp.triggerSeconds >= maxTriggerSeconds}
                  onClick={() => void updateCheckpointSeconds(cp.id, cp.triggerSeconds + 1)}
                  className="btn btn-ghost btn-sm min-h-10"
                  aria-label={ar ? "تقديم نقطة التفاعل ثانية للأمام" : "Avancer d’1 seconde"}
                >
                  +1 s
                </button>
                <button
                  type="button"
                  disabled={busyId === cp.id}
                  onClick={() => void deleteCheckpoint(cp.id)}
                  className="btn btn-ghost btn-sm min-h-10 text-red-700"
                  aria-label={ar ? "حذف نقطة التفاعل" : "Supprimer le point"}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-slate-600">
          {ar
            ? "لا توجد نقاط تفاعل بعد. شغّل الفيديو واضغط «إضافة نقطة هنا» في اللحظة المناسبة."
            : "Aucun point d’interaction pour le moment. Placez le curseur sur la vidéo puis cliquez sur « Ajouter un point ici »."}
        </p>
      )}
    </div>
  );
}
