"use client";

import { useId, useRef, useState, useEffect, type DragEvent } from "react";
import type { Locale } from "@/types";
import { Icon } from "@/components/ui/Icon";
import {
  clampVideoDurationSeconds,
  classifyVideoUploadEndpoint,
  isLocalObjectBlobUrl,
  sanitizeMediaPreviewUrl,
} from "@/lib/security/url-allowlist";

type UploaderState = "idle" | "preparing" | "uploading" | "processing" | "ready" | "error";

interface AdminCloudflareVideoUploaderProps {
  locale: Locale;
  lessonId?: string | null;
  courseId?: string | null;
  deferLessonAttachment?: boolean;
  initialMediaProvider?: string;
  initialMediaRef?: string | null;
  initialVideoUrl?: string | null;
  initialDurationSeconds?: number;
  onUploaded?: (result: {
    provider: string;
    mediaRef: string;
    durationSeconds?: number;
    thumbnailUrl?: string;
  }) => void;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 Mo";
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} Mo`;
}

function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return "0 min";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) {
    if (m === 0 && s === 0) return `${h}h`;
    if (s === 0) return `${h}h ${m} min`;
    return `${h}h ${m} min ${s}s`;
  }
  if (m === 0) return `${s}s`;
  if (s === 0) return `${m} min`;
  return `${m} min ${s}s`;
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

function inspectVideoDuration(file: File): Promise<number | null> {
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

export function AdminCloudflareVideoUploader({
  locale,
  lessonId,
  courseId,
  deferLessonAttachment = false,
  initialMediaProvider = "cloudflare_stream",
  initialMediaRef = null,
  initialVideoUrl = null,
  initialDurationSeconds = 0,
  onUploaded,
}: AdminCloudflareVideoUploaderProps) {
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const ar = locale === "ar";

  const isManagedFileUpload = Boolean(
    initialVideoUrl &&
      (/^course\/\d{4}-\d{2}-\d{2}\//.test(initialVideoUrl) ||
        initialVideoUrl.startsWith("/api/storage/files/")),
  );
  const [provider, setProvider] = useState<string>(
    isManagedFileUpload ? "cloudflare_stream" : (initialMediaProvider || "cloudflare_stream"),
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

  const [state, setState] = useState<UploaderState>(isInitiallyReady ? "ready" : "idle");
  const [uploadPercent, setUploadPercent] = useState<number>(isInitiallyReady ? 100 : 0);
  const [bytesUploaded, setBytesUploaded] = useState<number>(0);
  const [totalBytes, setTotalBytes] = useState<number>(0);
  const [encodingTimedOut, setEncodingTimedOut] = useState(false);
  const [encodingProgress, setEncodingProgress] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [isDragOver, setIsDragOver] = useState(false);
  const [currentAssetId, setCurrentAssetId] = useState<string | null>(null);
  const [youtubeInput, setYoutubeInput] = useState<string>(
    initialMediaProvider === "youtube" ? initialMediaRef || "" : "",
  );
  const blobUrlRef = useRef<string | null>(null);

  // Clean up polling timer and blob preview URL on unmount
  useEffect(() => {
    return () => {
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
    };
  }, []);

  // Poll video status during Phase 2 (Optimization / Processing)
  async function pollStatus(assetId: string, attempts = 0) {
    if (attempts > 60) {
      setEncodingTimedOut(true);
      setState("error");
      setErrorMessage(ar
        ? "لا يزال ترميز الفيديو جارياً. تحقق من حالة الملف قبل إرفاقه بالدرس."
        : "L’encodage continue. Vérifiez l’état du fichier avant de l’associer à la leçon.");
      return;
    }

    try {
      const res = await fetch(`/api/admin/media/video/${assetId}/status`);
      if (res.ok) {
        const data = (await res.json()) as {
          isReady?: boolean;
          progressPercent?: number;
          durationSeconds?: number;
          thumbnailUrl?: string;
          status?: string;
          cloudflareUid?: string;
        };

        if (data.progressPercent) {
          setEncodingProgress(data.progressPercent);
        }

        if (data.isReady || data.status === "READY") {
          const dur = clampVideoDurationSeconds(data.durationSeconds) ?? 0;
          const safeThumbnailUrl = sanitizeMediaPreviewUrl(data.thumbnailUrl, {
            requireCloudflareHost: true,
          });
          setDurationSeconds(dur);
          if (safeThumbnailUrl) setThumbnailUrl(safeThumbnailUrl);
          if (data.cloudflareUid) setMediaRef(data.cloudflareUid);

          setState("ready");
          syncDurationField(fileInputRef.current, dur);

          if (onUploaded) {
            onUploaded({
              provider: "cloudflare_stream",
              mediaRef: data.cloudflareUid || mediaRef,
              durationSeconds: dur,
              thumbnailUrl: safeThumbnailUrl ?? undefined,
            });
          }
          return;
        }

        if (data.status === "ERROR") {
          setState("error");
          setErrorMessage(
            ar
              ? "حدث خطأ أثناء معالجة وترميز الفيديو على Cloudflare."
              : "Une erreur est survenue lors de l'encodage de la vidéo.",
          );
          return;
        }
      }
    } catch {
      // Continue polling on transient network hiccup
    }

    pollTimerRef.current = setTimeout(() => {
      void pollStatus(assetId, attempts + 1);
    }, 3000);
  }

  // Handle video file selected
  async function handleFileSelected(file: File) {
    if (!file) return;
    if (pollTimerRef.current) clearTimeout(pollTimerRef.current);

    const validExtensions = /\.(mp4|mov|webm|mkv|m4v)$/i;
    if (!file.type.startsWith("video/") && !validExtensions.test(file.name)) {
      setErrorMessage(
        ar
          ? "يرجى اختيار ملف فيديو صالح (.mp4, .mov, .webm, .mkv)."
          : "Veuillez sélectionner un fichier vidéo valide (.mp4, .mov, .webm, .mkv).",
      );
      setState("error");
      return;
    }

    setErrorMessage("");
    setUploadPercent(0);
    setBytesUploaded(0);
    setTotalBytes(file.size);
    setEncodingProgress(0);
    setState("preparing");

    try {
      // 0. Detect video duration if browser can parse metadata
      const detectedDuration = await inspectVideoDuration(file);
      if (detectedDuration && detectedDuration > 0) {
        setDurationSeconds(detectedDuration);
        syncDurationField(fileInputRef.current, detectedDuration);
      }

      // 1. Request direct upload session from ANEI API
      const sessionRes = await fetch("/api/admin/media/video/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          fileSizeBytes: file.size,
          mimeType: file.type || "video/mp4",
          durationSeconds: detectedDuration || undefined,
          lessonId: deferLessonAttachment ? null : (lessonId || null),
          courseId: courseId || null,
        }),
      });

      const sessionData = (await sessionRes.json()) as {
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
        throw new Error(ar ? "يتجاوز الفيديو حد الرفع المباشر (200 ميغابايت)." : "Le fichier dépasse la limite de l’envoi direct (200 Mo).");
      }
      if (!sessionRes.ok || !sessionData.uploadUrl || !sessionData.assetId) {
        throw new Error(sessionData.error || "UPLOAD_SESSION_INIT_FAILED");
      }

      const { uploadUrl, assetId, uid } = sessionData;
      const currentOrigin = typeof window !== "undefined" ? window.location.origin : undefined;
      const endpoint = classifyVideoUploadEndpoint(uploadUrl, currentOrigin, {
        allowLoopbackPut: sessionData.provider === "CLOUDFLARE_R2" || sessionData.method === "PUT",
      });
      if (!endpoint) {
        throw new Error("UNTRUSTED_UPLOAD_ENDPOINT");
      }

      setCurrentAssetId(assetId);
      if (uid) setMediaRef(uid);

      // 2. Phase 1: Uploading directly to destination
      setState("uploading");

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
              setUploadPercent(percent);
              setBytesUploaded(event.loaded);
              setTotalBytes(event.total);
            }
          };
          putXhr.onload = () => {
            if (putXhr.status >= 200 && putXhr.status < 300) resolve();
            else reject(new Error(`R2_PUT_STATUS_${putXhr.status}`));
          };
          putXhr.onerror = () => reject(new Error("R2_PUT_NETWORK_ERROR"));
          putXhr.send(file);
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
            throw new Error(
              ar
                ? "ملف MP4 غير صالح أو تعذّر التحقق من مدّته."
                : "Fichier MP4 invalide ou durée introuvable dans les métadonnées.",
            );
          }
          throw new Error("R2_COMPLETION_FAILED");
        }

        const completed = (await completeRes.json()) as {
          objectKey: string;
          uid: string;
          durationSeconds: number;
          previewUrl?: string | null;
        };

        setUploadPercent(100);
        setBytesUploaded(file.size);
        const finalDur = clampVideoDurationSeconds(completed.durationSeconds || detectedDuration) ?? 0;
        if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
        const localPreview = URL.createObjectURL(file);
        blobUrlRef.current = localPreview;
        const safePreview =
          sanitizeMediaPreviewUrl(completed.previewUrl, { allowBlob: true }) ??
          (isLocalObjectBlobUrl(localPreview) ? localPreview : "");

        setMediaRef(completed.uid);
        setVideoUrl(completed.objectKey);
        setPreviewVideoUrl(safePreview);
        setDurationSeconds(finalDur);
        syncDurationField(fileInputRef.current, finalDur);

        setState("ready");

        if (onUploaded) {
          onUploaded({
            provider: "internal",
            mediaRef: completed.uid,
            durationSeconds: finalDur,
          });
        }
        return;
      }

      if (endpoint.kind === "local") {
        // Upload the REAL video binary to persistent native storage using 3.5MB chunks (bypasses Vercel 4.5MB limit)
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
          if (lessonId) chunkForm.append("lessonId", lessonId);
          if (courseId) chunkForm.append("courseId", courseId);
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
            uid?: string;
            durationSeconds?: number;
          };

          const pct = Math.min(99, Math.round(((i + 1) / totalChunks) * 100));
          setUploadPercent(pct);
          setBytesUploaded(end);

          if (chunkData.complete) {
            finalFileUrl =
              sanitizeMediaPreviewUrl(chunkData.fileUrl) ??
              `/api/storage/files/video/${uploadId}.mp4`;
          }
        }

        if (!finalFileUrl) throw new Error("VIDEO_UPLOAD_NOT_FINALIZED");
        setUploadPercent(100);
        setBytesUploaded(file.size);

        const finalUid = uploadId.replace(/-/g, "").slice(0, 32);
        const finalDur = detectedDuration ?? 0;
        setMediaRef(finalUid);
        setVideoUrl(finalFileUrl);
        setPreviewVideoUrl(finalFileUrl);
        setDurationSeconds(finalDur);
        syncDurationField(fileInputRef.current, finalDur);

        setState("ready");

        if (onUploaded) {
          onUploaded({
            provider: "internal",
            mediaRef: finalUid,
            durationSeconds: finalDur,
          });
        }
        return;
      }

      // External Cloudflare Direct Upload URL (validated https://upload.videodelivery.net/... or Cloudflare host)
      const xhr = new XMLHttpRequest();
      xhr.open("POST", endpoint.url);

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const percent = Math.min(99, Math.round((event.loaded / event.total) * 100));
          setUploadPercent(percent);
          setBytesUploaded(event.loaded);
          setTotalBytes(event.total);
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          setUploadPercent(100);
          setBytesUploaded(file.size);
          // Transition to Phase 2: Processing & Encoding
          setState("processing");
          void pollStatus(assetId, 0);
        } else {
          setState("error");
          setErrorMessage(
            ar
              ? "فشل رفع الفيديو إلى خادم البث. يرجى إعادة المحاولة."
              : "Le téléversement de la vidéo a échoué. Veuillez réessayer.",
          );
        }
      };

      xhr.onerror = () => {
        setState("error");
        setErrorMessage(
          ar
            ? "انقطع الاتصال أثناء الرفع. تحقق من اتصال الإنترنت ثم أعد المحاولة."
            : "La connexion a été interrompue pendant l'envoi. Vérifiez votre connexion.",
        );
      };

      const formData = new FormData();
      formData.append("file", file);
      if (assetId) formData.append("assetId", assetId);
      if (detectedDuration && detectedDuration > 0) {
        formData.append("durationSeconds", String(detectedDuration));
      }
      xhr.send(formData);
    } catch (err) {
      setState("error");
      const code = err instanceof Error ? err.message : "INIT_FAILED";
      setErrorMessage(
        code === "RATE_LIMITED"
          ? ar
            ? "تم تجاوز معدل المحاولات المسموح. يرجى الانتظار قليلاً."
            : "Trop de tentatives récentes. Veuillez patienter un instant."
          : ar
          ? "تعذر بدء جلسة الرفع الآمنة. يرجى إعادة المحاولة."
          : "Impossible d'initialiser la session de téléversement sécurisée.",
      );
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFileSelected(file);
  }

  function handleReset() {
    if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setState("idle");
    setUploadPercent(0);
    setBytesUploaded(0);
    setTotalBytes(0);
    setEncodingProgress(0);
    setMediaRef("");
    setVideoUrl("");
    setPreviewVideoUrl("");
    setThumbnailUrl(null);
    setErrorMessage("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  const uploadBusy = ["preparing", "uploading", "processing"].includes(state);
  const effectiveProvider = videoUrl
    ? "internal"
    : provider === "cloudflare_stream" && !mediaRef
    ? "internal"
    : provider;

  return (
    <div className="w-full space-y-3" dir={ar ? "rtl" : "ltr"} data-video-upload-busy={uploadBusy} aria-busy={uploadBusy}>
      {/* Hidden inputs submitted with the parent HTML form */}
      <input type="hidden" name="mediaProvider" value={effectiveProvider} />
      <input
        type="hidden"
        name="mediaRef"
        value={
          effectiveProvider === "youtube"
            ? youtubeInput
            : effectiveProvider === "cloudflare_stream"
            ? mediaRef
            : (mediaRef || "")
        }
      />
      <input
        type="hidden"
        name="videoUrl"
        value={videoUrl}
      />

      {/* Header bar and Provider Tabs */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-sm font-semibold text-slate-900">{ar ? "فيديو الدرس" : "Vidéo de la leçon"}</h3>
        {/* Tab switcher */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
          <button
            type="button"
            className={`px-3 py-1 rounded-md font-medium transition cursor-pointer ${
              provider === "cloudflare_stream"
                ? "bg-white text-slate-900 shadow-xs border border-slate-200 font-semibold"
                : "text-slate-600 hover:text-slate-900"
            }`}
            disabled={uploadBusy}
            aria-pressed={provider === "cloudflare_stream"}
            onClick={() => setProvider("cloudflare_stream")}
          >
            {ar ? "رفع ملف فيديو" : "Téléverser un fichier"}
          </button>
          <button
            type="button"
            className={`px-3 py-1 rounded-md font-medium transition cursor-pointer ${
              provider === "internal"
                ? "bg-white text-slate-900 shadow-xs border border-slate-200 font-semibold"
                : "text-slate-600 hover:text-slate-900"
            }`}
            disabled={uploadBusy}
            aria-pressed={provider === "internal"}
            onClick={() => setProvider("internal")}
          >
            {ar ? "رابط فيديو مباشر" : "URL vidéo directe"}
          </button>
          <button
            type="button"
            className={`px-3 py-1 rounded-md font-medium transition cursor-pointer ${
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

      {/* MAIN CLOUDFLARE ZERO-TOUCH EXPERIENCE */}
      {provider === "cloudflare_stream" && (
        <div className="w-full">
          {/* STATE 0: IDLE (Drag & Drop Zone) */}
          {state === "idle" && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={handleDrop}
              className={`relative flex flex-col items-center justify-center p-8 text-center rounded-xl border-2 border-dashed transition-all cursor-pointer ${
                isDragOver
                  ? "border-blue-600 bg-blue-50/70 scale-[1.01]"
                  : "border-slate-300 bg-slate-50 hover:bg-slate-100/70 hover:border-slate-400"
              }`}
            >
              <input
                id={fileInputId}
                aria-label={ar ? "اختيار ملف فيديو" : "Choisir un fichier vidéo"}
                ref={fileInputRef}
                type="file"
                accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-m4v"
                className="hidden"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  if (file) void handleFileSelected(file);
                }}
              />

              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-100/80 text-blue-700 shadow-xs">
                <Icon name="play" size={26} />
              </div>

              <h4 className="text-sm font-semibold text-slate-900 mb-1">
                {ar
                  ? "اسحب وأفلت فيديو الدرس هنا، أو اضغط للاختيار"
                  : "Glissez-déposez la vidéo de la leçon ici, ou cliquez pour choisir"}
              </h4>
              <p className="text-xs text-slate-500 max-w-md mb-4 leading-relaxed">
                {ar
                  ? "يوصى بملف MP4. انتظر اكتمال الرفع قبل حفظ الدرس."
                  : "MP4 recommandé. Attendez la fin du transfert avant d’enregistrer la leçon."}
              </p>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 shadow-xs hover:bg-slate-50 transition"
              >
                <Icon name="book" size={14} />
                <span>{ar ? "اختيار ملف فيديو من الجهاز" : "Parcourir les fichiers"}</span>
              </button>
            </div>
          )}

          {/* STATE 1: PREPARING (Fetching Direct Upload URL) */}
          {state === "preparing" && (
            <div className="flex flex-col items-center justify-center p-8 rounded-xl border border-blue-200 bg-blue-50/50 text-center space-y-3">
              <div className="h-8 w-8 animate-spin rounded-full border-3 border-blue-600 border-t-transparent" />
              <p className="text-xs font-semibold text-blue-900">
                {ar
                  ? "جارٍ تجهيز رفع الفيديو…"
                  : "Préparation du téléversement…"}
              </p>
            </div>
          )}

          {/* STATE 2: PHASE 1 — UPLOADING (0% -> 100%) */}
          {state === "uploading" && (
            <div className="p-6 rounded-xl border border-slate-200 bg-white shadow-xs space-y-4">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                <div className="flex items-center gap-2">
                  <span className="flex h-2 w-2 rounded-full bg-blue-600 animate-ping" />
                  <span>
                    {ar
                      ? "جارٍ رفع الفيديو…"
                      : "Téléversement de la vidéo…"}
                  </span>
                </div>
                <span className="font-mono text-blue-700 font-bold">{uploadPercent}%</span>
              </div>

              {/* Progress Bar */}
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-blue-600 transition-all duration-200 ease-out"
                  style={{ width: `${uploadPercent}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono">
                <span>
                  {formatBytes(bytesUploaded)} / {formatBytes(totalBytes)}
                </span>

              </div>
            </div>
          )}

          {/* STATE 3: PHASE 2 — PROCESSING / ENCODING */}
          {state === "processing" && (
            <div className="p-6 rounded-xl border border-amber-200 bg-amber-50/60 shadow-xs space-y-4 text-center">
              <div className="flex flex-col items-center gap-2">
                <div className="h-9 w-9 animate-spin rounded-full border-3 border-amber-600 border-t-transparent" />
                <h4 className="text-xs font-semibold text-amber-950">
                  {ar
                    ? "المرحلة 2 : تم استلام الفيديو! جارٍ التحسين التلقائي عالي الدقة (ألياف وهواتف)..."
                    : "Phase 2 : Vidéo reçue ! Optimisation multi-qualité (Mobile & Fibre) en cours..."}
                </h4>
                <p className="text-[11px] text-amber-800/80 max-w-md">
                  {ar
                    ? "يتم تجهيز الجودات المختلفة وتوليد الصورة المصغرة وحساب مدة الفيديو بدقة..."
                    : "Génération automatique des profils adaptatifs HLS, de la miniature et calcul de la durée..."}
                </p>
              </div>

              {/* Encoding Progress indicator */}
              <div className="max-w-xs mx-auto space-y-1">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-amber-200">
                  <div
                    className="h-full rounded-full bg-amber-600 transition-all duration-300"
                    style={{ width: `${Math.max(10, encodingProgress)}%` }}
                  />
                </div>
                <span className="text-[10px] font-mono text-amber-800">
                  {encodingProgress > 0 ? `${encodingProgress}%` : ar ? "جارٍ الترميز..." : "Optimisation en cours..."}
                </span>
              </div>
            </div>
          )}

          {/* STATE 4: PHASE 3 — READY & LINKED (Vidéo prête) */}
          {state === "ready" && (
            <div className="p-5 rounded-xl border border-emerald-200 bg-emerald-50/50 shadow-xs flex flex-col md:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                {/* Playable Video Preview or Thumbnail */}
                {(() => {
                  const safePreviewVideoUrl = sanitizeMediaPreviewUrl(previewVideoUrl || videoUrl, {
                    allowBlob: true,
                  });
                  const safeThumbnailUrl = sanitizeMediaPreviewUrl(thumbnailUrl, {
                    requireCloudflareHost: true,
                  });
                  return (
                    <div className="relative h-20 w-32 rounded-lg overflow-hidden bg-black border border-slate-700 flex-none flex items-center justify-center">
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
                          alt="Aperçu vidéo"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="text-white">
                          <Icon name="play" size={20} />
                        </div>
                      )}
                      {durationSeconds > 0 && !safePreviewVideoUrl && (
                        <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-white">
                          {formatDuration(durationSeconds)}
                        </span>
                      )}
                    </div>
                  );
                })()}

                {/* Details */}
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-800">
                      <Icon name="check" size={14} className="text-emerald-600" />
                      {ar ? "الفيديو جاهز ومحمي" : "Vidéo prête & protégée"}
                    </span>
                    <span className="rounded-full bg-emerald-100 border border-emerald-300 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                      {videoUrl ? (ar ? "الجودة الأصلية للملف" : "Qualité d’origine du fichier") : (ar ? "بث HLS متكيّف" : "HLS adaptatif Cloudflare")}
                    </span>
                  </div>

                  <p className="text-xs text-slate-600">
                    {durationSeconds > 0
                      ? (ar ? `المدة ${formatDuration(durationSeconds)}` : `Durée ${formatDuration(durationSeconds)}`)
                      : (ar ? "أدخل مدة الفيديو في إعدادات الدرس." : "Renseignez la durée dans les paramètres de la leçon.")}
                  </p>

                  <div className="font-mono text-[11px] text-slate-500">
                    UID: <span className="text-slate-700 font-semibold">{mediaRef}</span>
                  </div>
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center gap-2 flex-none">
                <button
                  type="button"
                  onClick={handleReset}
                  className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 shadow-xs hover:bg-slate-50 transition"
                >
                  {ar ? "استبدال الفيديو" : "Remplacer la vidéo"}
                </button>
              </div>
            </div>
          )}

          {/* STATE 5: ERROR */}
          {state === "error" && (
            <div className="p-5 rounded-xl border border-red-200 bg-red-50 text-center space-y-3">
              <p role="alert" className="text-xs font-semibold text-red-700">{errorMessage}</p>
              <button
                type="button"
                onClick={() => {
                  if (encodingTimedOut && currentAssetId) {
                    setEncodingTimedOut(false);
                    setState("processing");
                    void pollStatus(currentAssetId);
                  } else {
                    handleReset();
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-red-700 border border-red-300 shadow-xs hover:bg-red-50 transition"
              >
                <span>{encodingTimedOut ? ar ? "تحقّق من الترميز" : "Vérifier l’encodage" : ar ? "إعادة المحاولة" : "Réessayer"}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* YOUTUBE PROVIDER PANEL */}
      {provider === "youtube" && (
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
          <label className="block text-xs font-semibold text-slate-700">
            {ar
              ? "معرف أو رابط فيديو YouTube (معاينة عامة مجانية فقط)"
              : "Lien ou identifiant de vidéo YouTube (aperçu public gratuit)"}
          </label>
          <input
            type="text"
            value={youtubeInput}
            placeholder="e.g. https://www.youtube.com/watch?v=..."
            onChange={(e) => setYoutubeInput(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-blue-600"
          />
          <p className="text-[11px] text-slate-500">
            {ar
              ? "ملاحظة: فيديوهات YouTube تتطلب تفعيل خيار 'معاينة عامة'."
              : "Remarque : les vidéos YouTube requièrent que la leçon soit cochée en aperçu public."}
          </p>
        </div>
      )}

      {/* INTERNAL / DIRECT URL PROVIDER PANEL */}
      {provider === "internal" && (
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
          <label className="block text-xs font-semibold text-slate-700">
            {ar ? "رابط مباشر أو مفتاح التخزين" : "Chemin local ou clé de stockage privé"}
          </label>
          <input
            type="text"
            value={videoUrl}
            placeholder="/demo/video.mp4"
            onChange={(e) => setVideoUrl(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-blue-600"
          />
        </div>
      )}
    </div>
  );
}
