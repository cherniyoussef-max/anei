"use client";

import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { AlertCircle, CheckCircle2, Film, RefreshCw, UploadCloud } from "lucide-react";
import type { Locale } from "@/types";
import {
  clampVideoDurationSeconds,
  classifyVideoUploadEndpoint,
  isLocalObjectBlobUrl,
  sanitizeMediaPreviewUrl,
} from "@/lib/security/url-allowlist";
import { formatEtaSeconds, formatLessonDuration } from "@/components/admin/AdminCourseStudioUtils";

export type VideoUploaderState = "idle" | "preparing" | "uploading" | "processing" | "ready" | "error";

export interface AdminStreamVideoUploaderProps {
  locale: Locale;
  initialMediaProvider?: string;
  initialMediaRef?: string | null;
  initialVideoUrl?: string | null;
  lessonId?: string | null;
  courseId?: string | null;
  deferLessonAttachment?: boolean;
  initialDurationSeconds?: number;
  onDurationDetected?: (durationSeconds: number) => void;
  onUploaded?: (result: {
    provider: string;
    mediaRef: string;
    videoUrl?: string;
    durationSeconds?: number;
    thumbnailUrl?: string;
  }) => void;
}

const MAX_CLIENT_VIDEO_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB hard ceiling; server enforces 500 MB R2 / 200 MB Stream
const VALID_VIDEO_EXT = /\.(mp4|mov|webm|mkv|m4v)$/i;

function formatBytes(bytes: number, ar: boolean): string {
  if (bytes <= 0) return ar ? "0 ميغابايت" : "0 Mo";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} ${ar ? "غيغابايت" : "Go"}`;
  }
  return `${mb.toFixed(1)} ${ar ? "ميغابايت" : "Mo"}`;
}

export function inspectLocalVideoDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    try {
      if (typeof window === "undefined" || !window.URL) return resolve(null);
      const url = URL.createObjectURL(file);
      if (!isLocalObjectBlobUrl(url)) {
        URL.revokeObjectURL(url);
        return resolve(null);
      }
      const video = document.createElement("video");
      video.preload = "metadata";
      let settled = false;
      const cleanup = () => {
        video.onloadedmetadata = null;
        video.onerror = null;
        video.removeAttribute("src");
        URL.revokeObjectURL(url);
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(null);
      }, 2500);
      video.onloadedmetadata = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const dur = clampVideoDurationSeconds(Math.round(video.duration));
        cleanup();
        resolve(dur && dur > 0 ? dur : null);
      };
      video.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        resolve(null);
      };
      video.src = url;
    } catch {
      resolve(null);
    }
  });
}

function syncDurationField(fileInput: HTMLInputElement | null, durationSeconds: number | null) {
  const safeDuration = clampVideoDurationSeconds(durationSeconds);
  if (safeDuration === null || safeDuration <= 0) return;
  try {
    const formEl = fileInput?.closest("form");
    const formDurationInput =
      formEl?.querySelector<HTMLInputElement>('input[name="durationSeconds"]') ??
      document.querySelector<HTMLInputElement>('input[name="durationSeconds"]');
    if (formDurationInput) {
      formDurationInput.value = String(safeDuration);
      formDurationInput.dispatchEvent(new Event("change", { bubbles: true }));
    }
  } catch {
    // ignore DOM selector error
  }
}

export function translateVideoUploadError(code: string, locale: Locale): string {
  const ar = locale === "ar";
  if (code === "FILE_TOO_LARGE_2GB") {
    return ar ? "يتجاوز هذا الملف الحد الأقصى (2 غيغابايت)." : "Le fichier dépasse la taille maximale de 2 Go.";
  }
  if (code === "STREAM_DIRECT_UPLOAD_TOO_LARGE") {
    return ar
      ? "حجم الملف أكبر من الحد المسموح للرفع المباشر (200 ميغابايت على Stream أو 500 ميغابايت على التخزين)."
      : "Le fichier dépasse la limite autorisée pour l’envoi direct (200 Mo Stream / 500 Mo R2).";
  }
  if (code === "UNSUPPORTED_FORMAT") {
    return ar
      ? "هذا التنسيق غير مدعوم، يُرجى استخدام ملف MP4 (أو MOV / WebM)."
      : "Ce format n’est pas pris en charge, utilisez un fichier MP4 (ou MOV, WebM).";
  }
  if (code === "RATE_LIMITED") {
    return ar
      ? "تم تجاوز عدد المحاولات المسموح. انتظر قليلاً ثم أعد المحاولة."
      : "Trop de tentatives récentes. Patientez quelques secondes avant de réessayer.";
  }
  if (code === "R2_PUT_NETWORK_ERROR" || code.startsWith("R2_PUT_STATUS_")) {
    return ar
      ? "تعذّر نقل الفيديو إلى خادم التخزين. تحقّق من الاتصال أو إعدادات CORS ثم أعد المحاولة."
      : "Le transfert du fichier vers le stockage a été interrompu ou bloqué (réseau/CORS). Réessayez.";
  }
  if (code === "INVALID_MP4_METADATA") {
    return ar
      ? "ملف MP4 غير صالح أو تعذّر قراءة مدّته. أعد تصدير الفيديو بصيغة MP4."
      : "Ce fichier MP4 est invalide ou incomplet. Exportez-le à nouveau au format MP4.";
  }
  if (code === "UNTRUSTED_UPLOAD_ENDPOINT") {
    return ar ? "عنوان الرفع غير موثوق." : "L’adresse de téléversement est invalide.";
  }
  return ar
    ? "تعذّر رفع الفيديو. تحقّق من الملف والاتصال ثم أعد المحاولة."
    : "Impossible d’envoyer la vidéo. Vérifiez le fichier et votre connexion, puis réessayez.";
}

export interface VideoUploadProgress {
  phase: "preparing" | "uploading" | "processing";
  percent: number;
  bytesUploaded: number;
  totalBytes: number;
  etaSeconds: number | null;
}

export interface CompletedVideoUpload {
  provider: "internal" | "cloudflare_stream";
  mediaRef: string;
  videoUrl: string;
  previewVideoUrl: string;
  durationSeconds: number;
  thumbnailUrl: string | null;
  assetId: string;
}

/**
 * Shared single-file upload runner used both by AdminStreamVideoUploader
 * and the multi-video batch importer on the Outline step.
 */
export async function uploadLessonVideoFile(input: {
  file: File;
  lessonId?: string | null;
  courseId?: string | null;
  deferLessonAttachment?: boolean;
  onProgress?: (progress: VideoUploadProgress) => void;
  onDurationDetected?: (durationSeconds: number) => void;
  onProcessingAsset?: (assetId: string, uid: string) => void;
}): Promise<CompletedVideoUpload> {
  const { file } = input;
  if (!file.type.startsWith("video/") && !VALID_VIDEO_EXT.test(file.name)) {
    throw new Error("UNSUPPORTED_FORMAT");
  }
  if (file.size > MAX_CLIENT_VIDEO_BYTES) {
    throw new Error("FILE_TOO_LARGE_2GB");
  }

  input.onProgress?.({
    phase: "preparing",
    percent: 0,
    bytesUploaded: 0,
    totalBytes: file.size,
    etaSeconds: null,
  });

  const detectedDuration = await inspectLocalVideoDuration(file);
  if (detectedDuration && detectedDuration > 0) {
    input.onDurationDetected?.(detectedDuration);
  }

  const sessionRes = await fetch("/api/admin/media/video/upload-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: file.name,
      fileSizeBytes: file.size,
      mimeType: file.type || "video/mp4",
      durationSeconds: detectedDuration || undefined,
      lessonId: input.deferLessonAttachment ? null : (input.lessonId || null),
      courseId: input.courseId || null,
    }),
  });

  const sessionData = (await sessionRes.json().catch(() => ({}))) as {
    assetId?: string;
    uploadUrl?: string;
    uid?: string;
    provider?: string;
    objectKey?: string;
    method?: "POST" | "PUT";
    headers?: Record<string, string>;
    error?: string;
  };

  if (sessionRes.status === 413) {
    throw new Error("STREAM_DIRECT_UPLOAD_TOO_LARGE");
  }
  if (!sessionRes.ok || !sessionData.uploadUrl || !sessionData.assetId) {
    throw new Error(sessionData.error || "UPLOAD_SESSION_INIT_FAILED");
  }

  const { uploadUrl, assetId, uid = "" } = sessionData;
  const currentOrigin = typeof window !== "undefined" ? window.location.origin : undefined;
  const endpoint = classifyVideoUploadEndpoint(uploadUrl, currentOrigin, {
    allowLoopbackPut: sessionData.provider === "CLOUDFLARE_R2" || sessionData.method === "PUT",
  });
  if (!endpoint) {
    throw new Error("UNTRUSTED_UPLOAD_ENDPOINT");
  }

  const startedAt = Date.now();
  const computeEta = (loaded: number, total: number): number | null => {
    const elapsedSec = (Date.now() - startedAt) / 1000;
    if (elapsedSec < 0.3 || loaded <= 0 || loaded >= total) return null;
    const rate = loaded / elapsedSec;
    return rate > 0 ? Math.max(1, Math.round((total - loaded) / rate)) : null;
  };

  // Path A: Direct presigned PUT to Cloudflare R2 / MinIO
  if (sessionData.provider === "CLOUDFLARE_R2" || sessionData.method === "PUT") {
    await new Promise<void>((resolve, reject) => {
      const putXhr = new XMLHttpRequest();
      putXhr.open("PUT", endpoint.url);
      for (const [headerName, headerValue] of Object.entries(
        sessionData.headers ?? { "Content-Type": file.type || "video/mp4" },
      )) {
        putXhr.setRequestHeader(headerName, headerValue);
      }
      putXhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const percent = Math.min(99, Math.round((event.loaded / event.total) * 100));
          input.onProgress?.({
            phase: "uploading",
            percent,
            bytesUploaded: event.loaded,
            totalBytes: event.total,
            etaSeconds: computeEta(event.loaded, event.total),
          });
        }
      };
      putXhr.onload = () => {
        if (putXhr.status >= 200 && putXhr.status < 300) resolve();
        else reject(new Error(`R2_PUT_STATUS_${putXhr.status}`));
      };
      putXhr.onerror = () => reject(new Error("R2_PUT_NETWORK_ERROR"));
      putXhr.send(file);
    });

    input.onProgress?.({
      phase: "processing",
      percent: 100,
      bytesUploaded: file.size,
      totalBytes: file.size,
      etaSeconds: null,
    });

    const completeRes = await fetch(`/api/admin/media/video/${assetId}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(detectedDuration && detectedDuration > 0 ? { durationSeconds: detectedDuration } : {}),
      }),
    });

    if (!completeRes.ok) {
      if (completeRes.status === 422) {
        throw new Error("INVALID_MP4_METADATA");
      }
      throw new Error("R2_COMPLETION_FAILED");
    }

    const completed = (await completeRes.json()) as {
      objectKey: string;
      uid: string;
      durationSeconds: number;
      previewUrl?: string | null;
    };

    const finalDur = clampVideoDurationSeconds(completed.durationSeconds || detectedDuration) ?? 0;
    const localPreview = URL.createObjectURL(file);
    const safePreview =
      sanitizeMediaPreviewUrl(completed.previewUrl, { allowBlob: true }) ??
      (isLocalObjectBlobUrl(localPreview) ? localPreview : "");
    if (safePreview !== localPreview) {
      URL.revokeObjectURL(localPreview);
    }

    return {
      provider: "internal",
      mediaRef: completed.uid,
      videoUrl: completed.objectKey,
      previewVideoUrl: safePreview,
      durationSeconds: finalDur,
      thumbnailUrl: null,
      assetId,
    };
  }

  // Path B: Local / PostgreSQL chunked upload
  if (endpoint.kind === "local") {
    const chunkSize = 3.5 * 1024 * 1024;
    const totalChunks = Math.ceil(file.size / chunkSize);
    const uploadId = uid || crypto.randomUUID();

    let finalFileUrl = "";
    for (let i = 0; i < totalChunks; i++) {
      const start = i * chunkSize;
      const end = Math.min(file.size, (i + 1) * chunkSize);
      const chunkBlob = file.slice(start, end);

      const chunkForm = new FormData();
      chunkForm.append("uploadId", uploadId);
      chunkForm.append("chunkIndex", String(i));
      chunkForm.append("totalChunks", String(totalChunks));
      chunkForm.append("category", "video");
      chunkForm.append("filename", file.name);
      chunkForm.append("contentType", file.type || "video/mp4");
      if (!input.deferLessonAttachment && input.lessonId) chunkForm.append("lessonId", input.lessonId);
      if (input.courseId) chunkForm.append("courseId", input.courseId);
      if (detectedDuration) chunkForm.append("durationSeconds", String(detectedDuration));
      chunkForm.append("chunk", chunkBlob);

      const chunkRes = await fetch("/api/storage/chunked-upload", {
        method: "POST",
        body: chunkForm,
      });

      if (!chunkRes.ok) {
        throw new Error("CHUNKED_VIDEO_UPLOAD_FAILED");
      }

      const chunkData = (await chunkRes.json()) as {
        complete?: boolean;
        fileUrl?: string;
      };

      const pct = Math.min(99, Math.round(((i + 1) / totalChunks) * 100));
      input.onProgress?.({
        phase: "uploading",
        percent: pct,
        bytesUploaded: end,
        totalBytes: file.size,
        etaSeconds: computeEta(end, file.size),
      });

      if (chunkData.complete) {
        finalFileUrl =
          sanitizeMediaPreviewUrl(chunkData.fileUrl) ??
          `/api/storage/files/video/${uploadId}.mp4`;
      }
    }

    if (!finalFileUrl) throw new Error("VIDEO_UPLOAD_NOT_FINALIZED");
    const finalUid = uploadId.replace(/-/g, "").slice(0, 32);
    return {
      provider: "internal",
      mediaRef: finalUid,
      videoUrl: finalFileUrl,
      previewVideoUrl: finalFileUrl,
      durationSeconds: detectedDuration ?? 0,
      thumbnailUrl: null,
      assetId,
    };
  }

  // Path C: External Cloudflare Stream Direct Upload
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", endpoint.url);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        const percent = Math.min(99, Math.round((event.loaded / event.total) * 100));
        input.onProgress?.({
          phase: "uploading",
          percent,
          bytesUploaded: event.loaded,
          totalBytes: event.total,
          etaSeconds: computeEta(event.loaded, event.total),
        });
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error("STREAM_UPLOAD_FAILED"));
    };
    xhr.onerror = () => reject(new Error("STREAM_UPLOAD_NETWORK_ERROR"));

    const formData = new FormData();
    formData.append("file", file);
    if (assetId) formData.append("assetId", assetId);
    if (detectedDuration && detectedDuration > 0) {
      formData.append("durationSeconds", String(detectedDuration));
    }
    xhr.send(formData);
  });

  input.onProcessingAsset?.(assetId, uid);
  input.onProgress?.({
    phase: "processing",
    percent: 100,
    bytesUploaded: file.size,
    totalBytes: file.size,
    etaSeconds: null,
  });

  // Poll until Cloudflare Stream finishes encoding
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await new Promise((r) => setTimeout(r, attempt === 0 ? 1200 : 3000));
    const res = await fetch(`/api/admin/media/video/${assetId}/status`).catch(() => null);
    if (!res?.ok) continue;
    const data = (await res.json()) as {
      isReady?: boolean;
      status?: string;
      durationSeconds?: number;
      thumbnailUrl?: string;
      cloudflareUid?: string;
    };
    if (data.isReady || data.status === "READY") {
      const dur = clampVideoDurationSeconds(data.durationSeconds || detectedDuration) ?? 0;
      const safeThumb = sanitizeMediaPreviewUrl(data.thumbnailUrl, { requireCloudflareHost: true });
      return {
        provider: "cloudflare_stream",
        mediaRef: data.cloudflareUid || uid,
        videoUrl: "",
        previewVideoUrl: "",
        durationSeconds: dur,
        thumbnailUrl: safeThumb,
        assetId,
      };
    }
    if (data.status === "ERROR") {
      throw new Error("STREAM_ENCODING_ERROR");
    }
  }

  throw new Error("STREAM_ENCODING_TIMEOUT");
}

export function AdminStreamVideoUploader({
  locale,
  lessonId,
  courseId,
  deferLessonAttachment = false,
  initialMediaProvider = "cloudflare_stream",
  initialMediaRef = null,
  initialVideoUrl = null,
  initialDurationSeconds = 0,
  onDurationDetected,
  onUploaded,
}: AdminStreamVideoUploaderProps) {
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const blobUrlRef = useRef<string | null>(null);
  const ar = locale === "ar";

  const isManagedFileUpload = Boolean(
    initialVideoUrl &&
      (/^course\/\d{4}-\d{2}-\d{2}\//.test(initialVideoUrl) ||
        initialVideoUrl.startsWith("/api/storage/files/")),
  );
  const hasExistingMedia = Boolean(initialVideoUrl || initialMediaRef);
  const [provider, setProvider] = useState<string>(
    isManagedFileUpload || !hasExistingMedia
      ? "cloudflare_stream"
      : initialMediaProvider || "cloudflare_stream",
  );
  const [mediaRef, setMediaRef] = useState<string>(initialMediaRef || "");
  const [videoUrl, setVideoUrl] = useState<string>(initialVideoUrl || "");
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string>(
    initialVideoUrl && (initialVideoUrl.startsWith("/") || initialVideoUrl.startsWith("http"))
      ? initialVideoUrl
      : "",
  );
  const [durationSeconds, setDurationSeconds] = useState<number>(initialDurationSeconds || 0);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);

  const isInitiallyReady = Boolean(
    (initialMediaRef && initialMediaProvider === "cloudflare_stream") ||
      initialVideoUrl ||
      (initialMediaProvider === "youtube" && initialMediaRef),
  );

  const [state, setState] = useState<VideoUploaderState>(isInitiallyReady ? "ready" : "idle");
  const [uploadPercent, setUploadPercent] = useState<number>(isInitiallyReady ? 100 : 0);
  const [bytesUploaded, setBytesUploaded] = useState<number>(0);
  const [totalBytes, setTotalBytes] = useState<number>(0);
  const [etaSeconds, setEtaSeconds] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [isDragOver, setIsDragOver] = useState(false);
  const [youtubeInput, setYoutubeInput] = useState<string>(
    initialMediaProvider === "youtube" ? initialMediaRef || "" : "",
  );

  const uploadBusy = state === "preparing" || state === "uploading" || state === "processing";

  const handledPreselectedRef = useRef(false);

  useEffect(() => {
    const preselected = fileInputRef.current?.files?.[0];
    if (preselected && !handledPreselectedRef.current && state === "idle") {
      handledPreselectedRef.current = true;
      void handleFileSelected(preselected);
    }
    return () => {
      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!uploadBusy) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [uploadBusy]);

  async function handleFileSelected(file: File) {
    if (!file) return;
    setErrorMessage("");
    setUploadPercent(0);
    setBytesUploaded(0);
    setTotalBytes(file.size);
    setEtaSeconds(null);
    setState("preparing");

    try {
      const completed = await uploadLessonVideoFile({
        file,
        lessonId,
        courseId,
        deferLessonAttachment,
        onDurationDetected: (dur) => {
          setDurationSeconds(dur);
          syncDurationField(fileInputRef.current, dur);
          onDurationDetected?.(dur);
        },
        onProgress: (progress) => {
          setState(progress.phase);
          setUploadPercent(progress.percent);
          setBytesUploaded(progress.bytesUploaded);
          setTotalBytes(progress.totalBytes);
          setEtaSeconds(progress.etaSeconds);
        },
      });

      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
      if (completed.previewVideoUrl.startsWith("blob:")) {
        blobUrlRef.current = completed.previewVideoUrl;
      }

      setMediaRef(completed.mediaRef);
      setVideoUrl(completed.videoUrl);
      setPreviewVideoUrl(completed.previewVideoUrl);
      setThumbnailUrl(completed.thumbnailUrl);
      setDurationSeconds(completed.durationSeconds);
      syncDurationField(fileInputRef.current, completed.durationSeconds);
      if (completed.durationSeconds > 0) {
        onDurationDetected?.(completed.durationSeconds);
      }
      setUploadPercent(100);
      setState("ready");

      onUploaded?.({
        provider: completed.provider,
        mediaRef: completed.mediaRef,
        videoUrl: completed.videoUrl,
        durationSeconds: completed.durationSeconds,
        thumbnailUrl: completed.thumbnailUrl ?? undefined,
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : "UPLOAD_FAILED";
      setErrorMessage(translateVideoUploadError(code, locale));
      setState("error");
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFileSelected(file);
  }

  function handleReset() {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setState("idle");
    setUploadPercent(0);
    setBytesUploaded(0);
    setTotalBytes(0);
    setEtaSeconds(null);
    setMediaRef("");
    setVideoUrl("");
    setPreviewVideoUrl("");
    setThumbnailUrl(null);
    setErrorMessage("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  const effectiveProvider = videoUrl
    ? "internal"
    : provider === "cloudflare_stream" && !mediaRef
    ? "internal"
    : provider;

  const etaLabel = formatEtaSeconds(etaSeconds, locale);
  const safePreviewVideoUrl = sanitizeMediaPreviewUrl(previewVideoUrl || videoUrl, { allowBlob: true });
  const safeThumbnailUrl = sanitizeMediaPreviewUrl(thumbnailUrl, { requireCloudflareHost: true });

  return (
    <div
      className="w-full space-y-3"
      dir={ar ? "rtl" : "ltr"}
      data-video-upload-busy={uploadBusy}
      aria-busy={uploadBusy}
    >
      <input type="hidden" name="mediaProvider" value={effectiveProvider} />
      <input
        type="hidden"
        name="mediaRef"
        value={effectiveProvider === "youtube" ? youtubeInput : mediaRef}
      />
      <input type="hidden" name="videoUrl" value={videoUrl} />

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-sm font-semibold text-slate-900">
          {ar ? "فيديو الدرس" : "Vidéo de la leçon"}
        </h3>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs border border-slate-200">
          <button
            type="button"
            className={`min-h-9 px-3 py-1 rounded-md font-medium transition cursor-pointer ${
              provider === "cloudflare_stream"
                ? "bg-white text-slate-900 shadow-xs border border-slate-200 font-semibold"
                : "text-slate-600 hover:text-slate-900"
            }`}
            disabled={uploadBusy}
            aria-pressed={provider === "cloudflare_stream"}
            onClick={() => setProvider("cloudflare_stream")}
          >
            {ar ? "ملف فيديو" : "Fichier vidéo"}
          </button>
          <button
            type="button"
            className={`min-h-9 px-3 py-1 rounded-md font-medium transition cursor-pointer ${
              provider === "internal"
                ? "bg-white text-slate-900 shadow-xs border border-slate-200 font-semibold"
                : "text-slate-600 hover:text-slate-900"
            }`}
            disabled={uploadBusy}
            aria-pressed={provider === "internal"}
            onClick={() => setProvider("internal")}
          >
            {ar ? "رابط مباشر" : "Lien vidéo"}
          </button>
          <button
            type="button"
            className={`min-h-9 px-3 py-1 rounded-md font-medium transition cursor-pointer ${
              provider === "youtube"
                ? "bg-white text-slate-900 shadow-xs border border-slate-200 font-semibold"
                : "text-slate-600 hover:text-slate-900"
            }`}
            disabled={uploadBusy}
            aria-pressed={provider === "youtube"}
            onClick={() => setProvider("youtube")}
          >
            YouTube
          </button>
        </div>
      </div>

      {provider === "cloudflare_stream" && (
        <div className="w-full">
          {state === "idle" && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={handleDrop}
              className={`relative flex flex-col items-center justify-center p-6 text-center rounded-xl border-2 border-dashed transition-colors ${
                isDragOver
                  ? "border-blue-600 bg-blue-50/70"
                  : "border-slate-300 bg-slate-50 hover:bg-slate-100/70 hover:border-slate-400"
              }`}
            >
              <input
                id={fileInputId}
                aria-label={ar ? "اختيار ملف فيديو" : "Choisir un fichier vidéo"}
                ref={fileInputRef}
                type="file"
                accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-m4v"
                className="sr-only"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  if (file) void handleFileSelected(file);
                }}
              />

              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-blue-700 border border-blue-200">
                <UploadCloud className="h-6 w-6" aria-hidden="true" />
              </div>

              <h4 className="text-sm font-semibold text-slate-900 mb-1">
                {ar
                  ? "اسحب وأفلت ملف الفيديو هنا، أو اضغط للاختيار"
                  : "Glissez-déposez votre vidéo ici, ou appuyez pour choisir"}
              </h4>
              <p className="text-xs text-slate-600 max-w-md mb-4 leading-relaxed">
                {ar
                  ? "الصيغ المدعومة: MP4، MOV، WebM · الحد الأقصى 500 ميغابايت. تُقرأ المدة تلقائيًا."
                  : "Formats acceptés : MP4, MOV, WebM · Max 500 Mo. La durée est détectée automatiquement."}
              </p>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-slate-800 border border-slate-300 shadow-2xs hover:bg-slate-50 transition cursor-pointer"
              >
                <Film className="h-4 w-4 text-blue-700" aria-hidden="true" />
                <span>{ar ? "اختيار ملف من الجهاز" : "Choisir un fichier"}</span>
              </button>
            </div>
          )}

          {state === "preparing" && (
            <div className="flex flex-col items-center justify-center p-6 rounded-xl border border-blue-200 bg-blue-50/50 text-center space-y-2">
              <div className="h-7 w-7 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
              <p className="text-xs font-semibold text-blue-900">
                {ar ? "جارٍ قراءة بيانات الفيديو وتجهيز الرفع…" : "Analyse de la vidéo et préparation de l’envoi…"}
              </p>
            </div>
          )}

          {state === "uploading" && (
            <div className="p-5 rounded-xl border border-slate-200 bg-white space-y-3" role="status" aria-live="polite">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800">
                <span>{ar ? "جارٍ رفع الفيديو…" : "Envoi de la vidéo en cours…"}</span>
                <span className="font-mono text-blue-700 font-bold tabular-nums">
                  {uploadPercent}%{etaLabel ? ` · ${etaLabel}` : ""}
                </span>
              </div>

              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-blue-600 transition-[width] duration-200 ease-out"
                  style={{ width: `${uploadPercent}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-600 font-mono tabular-nums">
                <span>
                  {formatBytes(bytesUploaded, ar)} / {formatBytes(totalBytes, ar)}
                </span>
                <span>{ar ? "لا تغلق هذه الصفحة" : "Ne quittez pas cette page"}</span>
              </div>
            </div>
          )}

          {state === "processing" && (
            <div className="p-5 rounded-xl border border-amber-200 bg-amber-50/70 text-center space-y-2" role="status" aria-live="polite">
              <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-amber-600 border-t-transparent" />
              <p className="text-xs font-semibold text-amber-950">
                {ar ? "جارٍ المعالجة والتحقق من الفيديو…" : "Traitement en cours…"}
              </p>
              <p className="text-[11px] text-amber-900/80">
                {ar
                  ? "يتم التحقق من المدة وتجهيز المعاينة."
                  : "Vérification du fichier et préparation de la miniature."}
              </p>
            </div>
          )}

          {state === "ready" && (
            <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative h-20 w-32 rounded-lg overflow-hidden bg-slate-950 border border-slate-700 flex-none flex items-center justify-center">
                  {safePreviewVideoUrl ? (
                    <video
                      src={safePreviewVideoUrl}
                      controls
                      playsInline
                      preload="metadata"
                      className="h-full w-full object-contain"
                    />
                  ) : safeThumbnailUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={safeThumbnailUrl}
                      alt={ar ? "صورة مصغرة للفيديو" : "Miniature vidéo"}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Film className="h-6 w-6 text-white" aria-hidden="true" />
                  )}
                </div>

                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-900">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700 flex-none" aria-hidden="true" />
                    <span>{ar ? "الفيديو جاهز" : "Vidéo prête"}</span>
                  </div>
                  <p className="text-xs text-slate-700 tabular-nums">
                    {ar ? "المدة:" : "Durée :"} <strong>{formatLessonDuration(durationSeconds, locale)}</strong>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleReset}
                className="min-h-11 rounded-lg bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 border border-slate-300 shadow-2xs hover:bg-slate-50 transition cursor-pointer flex-none"
              >
                {ar ? "استبدال الفيديو" : "Remplacer la vidéo"}
              </button>
            </div>
          )}

          {state === "error" && (
            <div className="p-4 rounded-xl border border-red-200 bg-red-50 space-y-3" role="alert">
              <div className="flex items-start gap-2 text-xs font-semibold text-red-800">
                <AlertCircle className="h-4 w-4 text-red-700 flex-none mt-0.5" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-red-800 border border-red-300 shadow-2xs hover:bg-red-50 transition cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{ar ? "المحاولة بملف آخر" : "Réessayer"}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {provider === "youtube" && (
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
          <label className="block text-xs font-semibold text-slate-800">
            {ar
              ? "رابط أو معرّف فيديو YouTube (للمعاينة العامة فقط)"
              : "Lien ou identifiant YouTube (aperçu public uniquement)"}
          </label>
          <input
            type="text"
            dir="ltr"
            value={youtubeInput}
            placeholder="https://www.youtube.com/watch?v=..."
            onChange={(e) => setYoutubeInput(e.target.value)}
            className="studio-input"
          />
          <p className="text-[11px] text-slate-600">
            {ar
              ? "ملاحظة: يجب تفعيل خيار «معاينة عامة» لهذا الدرس عند استخدام YouTube."
              : "Remarque : cochez « Aperçu public » si vous utilisez un lien YouTube."}
          </p>
        </div>
      )}

      {provider === "internal" && (
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
          <label className="block text-xs font-semibold text-slate-800">
            {ar ? "مسار الفيديو المباشر" : "Chemin ou lien vidéo direct"}
          </label>
          <input
            type="text"
            dir="ltr"
            value={videoUrl}
            placeholder="/demo/video.mp4"
            onChange={(e) => setVideoUrl(e.target.value)}
            className="studio-input"
          />
        </div>
      )}
    </div>
  );
}
