"use client";

import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Film, Loader2, UploadCloud } from "lucide-react";
import type { Locale } from "@/types";
import { AdminLessonRow } from "@/components/admin/AdminLessonRow";
import { AdminModuleRow } from "@/components/admin/AdminModuleRow";
import {
  cleanFilenameToLessonTitle,
  computeGroupLessonOrder,
  computeReorderPositions,
  formatEtaSeconds,
  formatLessonDuration,
} from "@/components/admin/AdminCourseStudioUtils";
import { translateVideoUploadError, uploadLessonVideoFile } from "@/components/admin/AdminStreamVideoUploader";

export type OutlineLesson = {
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

export type OutlineModule = {
  id: string;
  courseId: string;
  position: number;
  titleFr: string;
  titleAr: string;
  descriptionFr: string;
  descriptionAr: string;
};

export type OutlineCoverage = {
  id: string;
  languages: string[];
  practiceCount: number;
  flashcardCount: number;
  checkpointCount?: number;
};

type BatchUploadJob = {
  jobId: string;
  file: File;
  lessonTitle: string;
  lessonId?: string;
  status: "queued" | "creating" | "uploading" | "processing" | "ready" | "error";
  percent: number;
  etaSeconds: number | null;
  durationSeconds: number;
  error?: string;
};

export function AdminCourseOutlineStudio({
  locale,
  courseId,
  initialModules,
  initialLessons,
  coverageList,
}: {
  locale: Locale;
  courseId: string;
  initialModules: OutlineModule[];
  initialLessons: OutlineLesson[];
  coverageList: OutlineCoverage[];
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const batchInputId = useId();
  const batchInputRef = useRef<HTMLInputElement>(null);

  const [optimisticLessons, setOptimisticLessons] = useState<{
    base: OutlineLesson[];
    list: OutlineLesson[];
  } | null>(null);
  const lessons =
    optimisticLessons?.base === initialLessons ? optimisticLessons.list : initialLessons;
  function setLessons(next: OutlineLesson[]) {
    setOptimisticLessons({ base: initialLessons, list: next });
  }
  const [draggedLessonId, setDraggedLessonId] = useState<string | null>(null);
  const [dragOverLessonId, setDragOverLessonId] = useState<string | null>(null);
  const [reorderStatus, setReorderStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const [batchJobs, setBatchJobs] = useState<BatchUploadJob[]>([]);
  const [isBatchDragOver, setIsBatchDragOver] = useState(false);

  const activeBatchUploads = batchJobs.some((j) =>
    ["queued", "creating", "uploading", "processing"].includes(j.status),
  );

  useEffect(() => {
    if (!activeBatchUploads) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [activeBatchUploads]);

  const coverageMap = new Map(coverageList.map((entry) => [entry.id, entry]));
  const moduleOptions = initialModules.map((m) => ({
    id: m.id,
    title: ar ? m.titleAr : m.titleFr,
  }));
  const moduleIds = new Set(initialModules.map((m) => m.id));

  const groups = [
    ...initialModules.map((m) => ({
      id: m.id,
      moduleId: m.id as string | null,
      title: ar ? m.titleAr : m.titleFr,
      lessons: lessons.filter((l) => l.moduleId === m.id),
    })),
    {
      id: "unassigned",
      moduleId: null as string | null,
      title: initialModules.length
        ? ar
          ? "دروس دون وحدة"
          : "Leçons sans module"
        : ar
        ? "دروس الدورة"
        : "Leçons de la formation",
      lessons: lessons.filter((l) => !l.moduleId || !moduleIds.has(l.moduleId)),
    },
  ].filter((g) => g.lessons.length > 0);

  const displayPositions = new Map(
    groups.flatMap((g) => g.lessons).map((lesson, idx) => [lesson.id, idx + 1]),
  );

  async function persistLessonOrder(nextGroups: typeof groups) {
    const orderedItems = computeGroupLessonOrder(
      nextGroups.map((g) => ({
        moduleId: g.moduleId,
        lessonIds: g.lessons.map((l) => l.id),
      })),
    );

    const byId = new Map(lessons.map((l) => [l.id, l]));
    const reorderedLessons = orderedItems
      .map((item) => {
        const prev = byId.get(item.id);
        return prev ? { ...prev, moduleId: item.moduleId, position: item.position } : null;
      })
      .filter((x): x is OutlineLesson => Boolean(x));

    const snapshot = lessons;
    setLessons(reorderedLessons);
    setReorderStatus("saving");

    try {
      const res = await fetch("/api/admin/lessons/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courseId,
          items: orderedItems.map((item) => ({ id: item.id, moduleId: item.moduleId })),
        }),
      });
      if (!res.ok) {
        setLessons(snapshot);
        setReorderStatus("error");
        return;
      }
      setReorderStatus("saved");
      router.refresh();
    } catch {
      setLessons(snapshot);
      setReorderStatus("error");
    }
  }

  function handleMoveWithinGroup(groupId: string, lessonId: string, direction: -1 | 1) {
    const nextGroups = groups.map((group) => {
      if (group.id !== groupId) return group;
      const idx = group.lessons.findIndex((l) => l.id === lessonId);
      const targetIdx = idx + direction;
      if (idx < 0 || targetIdx < 0 || targetIdx >= group.lessons.length) return group;
      const reordered = computeReorderPositions(group.lessons, idx, targetIdx);
      const map = new Map(group.lessons.map((l) => [l.id, l]));
      return {
        ...group,
        lessons: reordered.map((r) => map.get(r.id)!),
      };
    });
    void persistLessonOrder(nextGroups);
  }

  function handleDropLesson(targetGroupId: string, targetLessonId: string) {
    if (!draggedLessonId || draggedLessonId === targetLessonId) {
      setDraggedLessonId(null);
      setDragOverLessonId(null);
      return;
    }

    const draggedLesson = lessons.find((l) => l.id === draggedLessonId);
    if (!draggedLesson) return;

    const nextGroups = groups.map((group) => {
      const filtered = group.lessons.filter((l) => l.id !== draggedLessonId);
      if (group.id !== targetGroupId) {
        return { ...group, lessons: filtered };
      }
      const targetIdx = filtered.findIndex((l) => l.id === targetLessonId);
      const insertAt = targetIdx >= 0 ? targetIdx : filtered.length;
      const updated = [...filtered];
      updated.splice(insertAt, 0, { ...draggedLesson, moduleId: group.moduleId });
      return { ...group, lessons: updated };
    });

    setDraggedLessonId(null);
    setDragOverLessonId(null);
    void persistLessonOrder(nextGroups);
  }

  async function processSingleBatchJob(job: BatchUploadJob) {
    const updateJob = (patch: Partial<BatchUploadJob>) => {
      setBatchJobs((prev) => prev.map((j) => (j.jobId === job.jobId ? { ...j, ...patch } : j)));
    };

    try {
      updateJob({ status: "creating" });
      const createRes = await fetch("/api/admin/lessons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courseId,
          titleFr: job.lessonTitle,
          titleAr: job.lessonTitle,
          durationSeconds: 0,
        }),
      });
      const createdBody = await createRes.json().catch(() => ({}));
      if (!createRes.ok || !createdBody.lesson) {
        throw new Error(createdBody.error || "LESSON_CREATE_FAILED");
      }
      const lessonId: string = createdBody.lesson.id;
      updateJob({ lessonId, status: "uploading" });

      const uploaded = await uploadLessonVideoFile({
        file: job.file,
        lessonId,
        courseId,
        deferLessonAttachment: false,
        onDurationDetected: (dur) => updateJob({ durationSeconds: dur }),
        onProgress: (p) => {
          updateJob({
            status: p.phase === "processing" ? "processing" : "uploading",
            percent: p.percent,
            etaSeconds: p.etaSeconds,
          });
        },
      });

      const patchRes = await fetch(`/api/admin/lessons/${lessonId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoUrl: uploaded.videoUrl || undefined,
          mediaProvider: uploaded.provider,
          mediaRef: uploaded.mediaRef || undefined,
          durationSeconds: uploaded.durationSeconds,
        }),
      });
      if (!patchRes.ok) {
        throw new Error("LESSON_ATTACH_FAILED");
      }

      updateJob({
        status: "ready",
        percent: 100,
        durationSeconds: uploaded.durationSeconds,
        etaSeconds: null,
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : "UPLOAD_FAILED";
      updateJob({
        status: "error",
        error: translateVideoUploadError(code, locale),
      });
    }
  }

  async function enqueueBatchFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList).filter((f) => f.size > 0);
    if (!files.length) return;

    const newJobs: BatchUploadJob[] = files.map((file) => ({
      jobId: crypto.randomUUID(),
      file,
      lessonTitle: cleanFilenameToLessonTitle(file.name),
      status: "queued",
      percent: 0,
      etaSeconds: null,
      durationSeconds: 0,
    }));

    setBatchJobs((prev) => [...newJobs, ...prev]);

    // Upload at most 3 files concurrently
    const queue = [...newJobs];
    const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
      while (queue.length > 0) {
        const next = queue.shift();
        if (next) {
          await processSingleBatchJob(next);
        }
      }
    });
    await Promise.all(workers);
    router.refresh();
  }

  function handleBatchDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsBatchDragOver(false);
    if (e.dataTransfer.files?.length) {
      void enqueueBatchFiles(e.dataTransfer.files);
    }
  }

  return (
    <div className="space-y-6">
      {/* Multi-video batch upload dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsBatchDragOver(true);
        }}
        onDragLeave={() => setIsBatchDragOver(false)}
        onDrop={handleBatchDrop}
        className={`rounded-xl border-2 border-dashed p-5 transition-colors ${
          isBatchDragOver
            ? "border-blue-600 bg-blue-50/70"
            : "border-slate-300 bg-slate-50/80 hover:border-slate-400"
        }`}
      >
        <input
          id={batchInputId}
          ref={batchInputRef}
          type="file"
          multiple
          accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-m4v"
          className="sr-only"
          onChange={(e) => {
            if (e.currentTarget.files?.length) {
              void enqueueBatchFiles(e.currentTarget.files);
              e.currentTarget.value = "";
            }
          }}
        />
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-blue-700 border border-blue-200 flex-none">
              <UploadCloud className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {ar
                  ? "استيراد عدة فيديوهات دفعة واحدة"
                  : "Importer plusieurs vidéos en une fois"}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {ar
                  ? "اسحب ملفات الفيديو هنا لإنشاء دروس تلقائيًا (حتى 3 ملفات معًا · MP4, MOV, WebM · حد أقصى 500 ميغابايت)."
                  : "Glissez vos fichiers vidéo ici : chaque vidéo crée un brouillon de leçon (3 envois simultanés max · MP4, MOV, WebM · max 500 Mo)."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => batchInputRef.current?.click()}
            className="btn btn-secondary min-h-11 inline-flex items-center gap-2 flex-none"
          >
            <Film className="h-4 w-4" aria-hidden="true" />
            <span>{ar ? "اختيار فيديوهات" : "Choisir des vidéos"}</span>
          </button>
        </div>

        {batchJobs.length > 0 ? (
          <ul className="mt-4 space-y-2" aria-label={ar ? "قائمة رفع الفيديوهات" : "File d’envoi vidéo"}>
            {batchJobs.map((job) => {
              const eta = formatEtaSeconds(job.etaSeconds, locale);
              return (
                <li
                  key={job.jobId}
                  className="rounded-lg border border-slate-200 bg-white p-3 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <strong className="text-slate-900 truncate">{job.lessonTitle}</strong>
                    <span className="font-semibold text-slate-700 flex-none tabular-nums">
                      {job.status === "queued"
                        ? ar
                          ? "في الانتظار"
                          : "En attente"
                        : job.status === "creating"
                        ? ar
                          ? "إنشاء الدرس…"
                          : "Création de la leçon…"
                        : job.status === "uploading"
                        ? `${job.percent}%${eta ? ` · ${eta}` : ""}`
                        : job.status === "processing"
                        ? ar
                          ? "جارٍ المعالجة…"
                          : "Traitement en cours…"
                        : job.status === "ready"
                        ? ar
                          ? `جاهز (${formatLessonDuration(job.durationSeconds, locale)})`
                          : `Prête (${formatLessonDuration(job.durationSeconds, locale)})`
                        : ar
                        ? "خطأ"
                        : "Erreur"}
                    </span>
                  </div>
                  {(job.status === "uploading" || job.status === "processing") && (
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-blue-600 transition-[width] duration-200"
                        style={{ width: `${job.percent}%` }}
                      />
                    </div>
                  )}
                  {job.status === "ready" && (
                    <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-medium">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{ar ? "تم إنشاء الدرس وإرفاق الفيديو." : "Leçon créée et vidéo associée."}</span>
                    </div>
                  )}
                  {job.status === "error" && (
                    <div className="flex items-center justify-between gap-2 text-xs text-red-700">
                      <span className="flex items-center gap-1.5">
                        <AlertCircle className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
                        {job.error}
                      </span>
                      <button
                        type="button"
                        onClick={() => void processSingleBatchJob(job)}
                        className="font-semibold underline cursor-pointer"
                      >
                        {ar ? "إعادة المحاولة" : "Réessayer"}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>

      {/* Reorder status feedback */}
      {reorderStatus !== "idle" ? (
        <div role="status" aria-live="polite" className="flex items-center gap-2 text-xs font-semibold">
          {reorderStatus === "saving" ? (
            <span className="studio-autosave-pill is-saving">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              {ar ? "جارٍ حفظ الترتيب…" : "Enregistrement de l’ordre…"}
            </span>
          ) : reorderStatus === "saved" ? (
            <span className="studio-autosave-pill is-saved">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              {ar ? "تم حفظ الترتيب." : "Ordre enregistré."}
            </span>
          ) : (
            <span className="studio-autosave-pill is-error">
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
              {ar ? "تعذر حفظ الترتيب." : "Impossible d’enregistrer l’ordre."}
            </span>
          )}
        </div>
      ) : null}

      {/* Ordered groups */}
      {groups.map((group) => (
        <section className="studio-outline-group" key={group.id}>
          <h3>
            {group.title}{" "}
            <span>
              {group.lessons.length}{" "}
              {ar ? "دروس" : group.lessons.length <= 1 ? "leçon" : "leçons"}
            </span>
          </h3>
          <div className="admin-curriculum-list">
            {group.lessons.map((lesson, index) => (
              <AdminLessonRow
                key={lesson.id}
                locale={locale}
                courseId={courseId}
                lesson={lesson}
                modules={moduleOptions}
                coverage={coverageMap.get(lesson.id)}
                displayPosition={displayPositions.get(lesson.id)}
                isFirst={index === 0}
                isLast={index === group.lessons.length - 1}
                onMove={(dir) => handleMoveWithinGroup(group.id, lesson.id, dir)}
                draggable
                onDragStart={() => setDraggedLessonId(lesson.id)}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverLessonId !== lesson.id) setDragOverLessonId(lesson.id);
                }}
                onDrop={() => handleDropLesson(group.id, lesson.id)}
                onDragEnd={() => {
                  setDraggedLessonId(null);
                  setDragOverLessonId(null);
                }}
                isDragging={draggedLessonId === lesson.id}
                isDragOver={dragOverLessonId === lesson.id && draggedLessonId !== lesson.id}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export function AdminCourseModulesStudio({
  locale,
  courseId,
  initialModules,
  lessonCounts,
}: {
  locale: Locale;
  courseId: string;
  initialModules: OutlineModule[];
  lessonCounts: Record<string, number>;
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const [optimisticModules, setOptimisticModules] = useState<{
    base: OutlineModule[];
    list: OutlineModule[];
  } | null>(null);
  const modules =
    optimisticModules?.base === initialModules ? optimisticModules.list : initialModules;
  function setModules(next: OutlineModule[]) {
    setOptimisticModules({ base: initialModules, list: next });
  }
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");

  async function persistModuleOrder(nextList: OutlineModule[]) {
    const snapshot = modules;
    setModules(nextList.map((m, idx) => ({ ...m, position: idx + 1 })));
    setStatus("saving");
    try {
      const res = await fetch("/api/admin/modules/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courseId,
          moduleIds: nextList.map((m) => m.id),
        }),
      });
      if (!res.ok) {
        setModules(snapshot);
        setStatus("error");
        return;
      }
      setStatus("saved");
      router.refresh();
    } catch {
      setModules(snapshot);
      setStatus("error");
    }
  }

  function moveModule(moduleId: string, direction: -1 | 1) {
    const idx = modules.findIndex((m) => m.id === moduleId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= modules.length) return;
    const reordered = computeReorderPositions(modules, idx, targetIdx);
    const map = new Map(modules.map((m) => [m.id, m]));
    void persistModuleOrder(reordered.map((r) => map.get(r.id)!));
  }

  function dropModule(targetId: string) {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      setDragOverId(null);
      return;
    }
    const fromIdx = modules.findIndex((m) => m.id === draggedId);
    const toIdx = modules.findIndex((m) => m.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const reordered = computeReorderPositions(modules, fromIdx, toIdx);
    const map = new Map(modules.map((m) => [m.id, m]));
    setDraggedId(null);
    setDragOverId(null);
    void persistModuleOrder(reordered.map((r) => map.get(r.id)!));
  }

  return (
    <div className="space-y-3">
      {status !== "idle" ? (
        <div role="status" aria-live="polite" className="text-xs font-semibold">
          {status === "saving" ? (
            <span className="studio-autosave-pill is-saving">
              {ar ? "جارٍ حفظ ترتيب الوحدات…" : "Enregistrement de l’ordre…"}
            </span>
          ) : status === "saved" ? (
            <span className="studio-autosave-pill is-saved">
              {ar ? "تم حفظ ترتيب الوحدات." : "Ordre enregistré."}
            </span>
          ) : (
            <span className="studio-autosave-pill is-error">
              {ar ? "تعذر حفظ الترتيب." : "Impossible d’enregistrer l’ordre."}
            </span>
          )}
        </div>
      ) : null}

      <div className="admin-curriculum-list">
        {modules.map((mod, index) => (
          <AdminModuleRow
            key={mod.id}
            locale={locale}
            module={mod}
            lessonCount={lessonCounts[mod.id] ?? 0}
            displayIndex={index + 1}
            isFirst={index === 0}
            isLast={index === modules.length - 1}
            onMove={(dir) => moveModule(mod.id, dir)}
            draggable
            onDragStart={() => setDraggedId(mod.id)}
            onDragOver={(e) => {
              e.preventDefault();
              if (dragOverId !== mod.id) setDragOverId(mod.id);
            }}
            onDrop={() => dropModule(mod.id)}
            onDragEnd={() => {
              setDraggedId(null);
              setDragOverId(null);
            }}
            isDragging={draggedId === mod.id}
            isDragOver={dragOverId === mod.id && draggedId !== mod.id}
          />
        ))}
      </div>
    </div>
  );
}
