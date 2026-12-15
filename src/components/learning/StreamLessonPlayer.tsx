"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type Hls from "hls.js";
import { LessonPlaybackToolbar } from "./LessonPlaybackToolbar";
import { useLessonStageOptional } from "./LessonStageContext";
import { useLessonVideoControls } from "./useLessonVideoControls";
import {
  LessonPlaybackTelemetry,
  type ServerProgressSnapshot,
  type TelemetryErrorInfo,
} from "./lesson-playback-telemetry";
import type { TranscriptCue } from "@/lib/lesson-transcript";
import {
  sanitizeDirectVideoUrl,
  sanitizeStreamHlsUrl,
  sanitizeStreamIframeUrl,
} from "@/lib/security/url-allowlist";
import type { Locale } from "@/types";

type Playback =
  | { status: "loading" | "forbidden" | "unavailable" }
  | { status: "ready"; hlsUrl?: string; iframeUrl?: string; videoUrl?: string };

export function StreamLessonPlayer({
  lessonId,
  title,
  locale,
  initialSeconds = 0,
  initialWatchedSeconds,
  initiallyCompleted = false,
  transcript,
  onVideoEnded,
  onSkipVideo,
}: {
  lessonId: string;
  title: string;
  locale: Locale;
  initialSeconds?: number;
  initialWatchedSeconds?: number;
  initiallyCompleted?: boolean;
  transcript?: { language: string; cues: TranscriptCue[] } | null;
  onVideoEnded?: () => void;
  onSkipVideo?: () => void;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const videoRef = useRef<HTMLVideoElement>(null);
  const controls = useLessonVideoControls(videoRef, transcript);
  const stageCtx = useLessonStageOptional();
  const playerRef = useRef<Hls | null>(null);
  const telemetry = useRef(new LessonPlaybackTelemetry(lessonId));
  const position = useRef(initialSeconds);
  const savedPosition = useRef(initialWatchedSeconds ?? 0);
  const complete = useRef(initiallyCompleted);
  const [playback, setPlayback] = useState<Playback>({ status: "loading" });
  const [request, setRequest] = useState(0);
  const [fallback, setFallback] = useState(false);
  const [qualities, setQualities] = useState<{ label: string; index: number }[]>([]);
  const [quality, setQuality] = useState(-1);
  const [activeResolution, setActiveResolution] = useState<number | null>(null);
  const [saveError, setSaveError] = useState(false);
  const [saveErrorInfo, setSaveErrorInfo] = useState<TelemetryErrorInfo | null>(null);

  const applyServerSnapshot = useCallback((result: ServerProgressSnapshot) => {
    savedPosition.current = Math.floor(result.acceptedBudgetMs / 1000);
    if (result.lessonCompleted && !complete.current) {
      complete.current = true;
      router.refresh();
    } else {
      complete.current = result.lessonCompleted;
    }
  }, [router]);

  useEffect(() => {
    const sync = telemetry.current;
    sync.revive();
    sync.setUpdateListener((state) => {
      setSaveError(state.error);
      setSaveErrorInfo(state.errorInfo);
      if (state.snapshot) {
        applyServerSnapshot(state.snapshot);
      }
    });
    return () => {
      sync.setUpdateListener(undefined);
      sync.dispose();
    };
  }, [applyServerSnapshot]);

  const trackProgress = useCallback(async (progressPromise: Promise<ServerProgressSnapshot | null> | null) => {
    if (!progressPromise) return null;
    try {
      const result = await progressPromise;
      if (result) {
        applyServerSnapshot(result);
      }
      return result;
    } catch {
      return null;
    }
  }, [applyServerSnapshot]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/learning/video/${lessonId}/playback`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403) return setPlayback({ status: "forbidden" });
        if (!response.ok) return setPlayback({ status: "unavailable" });
        const raw = await response.json() as Omit<Extract<Playback, { status: "ready" }>, "status">;
        if (controller.signal.aborted) return;
        const hlsUrl = sanitizeStreamHlsUrl(raw.hlsUrl) ?? undefined;
        const iframeUrl = sanitizeStreamIframeUrl(raw.iframeUrl) ?? undefined;
        const videoUrl = sanitizeDirectVideoUrl(raw.videoUrl) ?? undefined;
        setPlayback(hlsUrl || iframeUrl || videoUrl
          ? { status: "ready", hlsUrl, iframeUrl, videoUrl }
          : { status: "unavailable" });
      } catch {
        if (!controller.signal.aborted) setPlayback({ status: "unavailable" });
      }
    }
    void load();
    return () => controller.abort();
  }, [lessonId, request]);

  const hlsUrl = playback.status === "ready" ? playback.hlsUrl : undefined;
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hlsUrl || fallback) return;
    let disposed = false;

    async function connect(media: HTMLVideoElement, url: string) {
      try {
        const { default: Player } = await import("hls.js");
        if (disposed) return;
        if (!Player.isSupported()) {
          if (media.canPlayType("application/vnd.apple.mpegurl")) media.src = url;
          else setFallback(true);
          return;
        }
        const player = new Player({ enableWorker: false, startPosition: position.current });
        playerRef.current = player;
        player.on(Player.Events.MANIFEST_PARSED, (_, manifest) => {
          const resolutions = new Map<number, number>();
          manifest.levels.forEach((level, index) => { if (level.height > 0) resolutions.set(level.height, index); });
          setQualities([...resolutions].sort(([left], [right]) => right - left).map(([height, index]) => ({ label: `${height}p`, index })));
        });
        player.on(Player.Events.LEVEL_SWITCHED, (_, event) => {
          setActiveResolution(player.levels[event.level]?.height || null);
        });
        player.on(Player.Events.ERROR, (_, error) => {
          if (error.fatal) setFallback(true);
        });
        player.attachMedia(media);
        player.loadSource(url);
      } catch {
        if (!disposed) setFallback(true);
      }
    }

    void connect(video, hlsUrl);
    return () => {
      disposed = true;
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, [hlsUrl, fallback, request]);

  const restoredInitial = useRef(false);
  const prepareCaptionsRef = useRef(controls.prepareCaptions);
  useEffect(() => { prepareCaptionsRef.current = controls.prepareCaptions; }, [controls.prepareCaptions]);

  useEffect(() => {
    const media = videoRef.current;
    if (!media) return;
    const applyRestore = () => {
      if (media.readyState < 1) return;
      prepareCaptionsRef.current(media);
      const mediaDuration = Number.isFinite(media.duration) ? media.duration : 0;
      if (!restoredInitial.current) {
        restoredInitial.current = true;
        if (position.current > 0 && (mediaDuration <= 0 || position.current < mediaDuration - 0.5)) {
          telemetry.current.suppressInitialRestoreSeek();
          media.currentTime = Math.min(position.current, mediaDuration || position.current);
        }
      }
    };
    applyRestore();
    media.addEventListener("loadedmetadata", applyRestore);
    return () => media.removeEventListener("loadedmetadata", applyRestore);
  }, [playback, fallback]);

  useEffect(() => {
    function seek(event: Event) {
      const seconds: unknown = (event as CustomEvent<{ seconds?: number }>).detail?.seconds;
      const video = videoRef.current;
      if (video && typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0) {
        if (!complete.current) void trackProgress(telemetry.current.beginSeek());
        video.currentTime = Math.min(seconds, video.duration || seconds);
        video.scrollIntoView({ block: "nearest" });
      }
    }
    window.addEventListener("anei:seek-video", seek);
    return () => window.removeEventListener("anei:seek-video", seek);
  }, [trackProgress]);

  function retry() {
    setQualities([]);
    setQuality(-1);
    setActiveResolution(null);
    setFallback(false);
    setPlayback({ status: "loading" });
    setRequest(previous => previous + 1);
  }

  if (playback.status !== "ready" || (fallback && !playback.iframeUrl)) {
    return (
      <div className="grid min-h-48 place-content-center gap-3 rounded-xl bg-slate-900 p-5 text-center text-white">
        <p role="status">{playback.status === "loading" ? ar ? "جارٍ تحميل الفيديو…" : "Chargement de la vidéo…"
          : playback.status === "forbidden" ? ar ? "يتطلّب الفيديو التسجيل في الدورة." : "L’inscription à la formation est requise."
            : ar ? "الفيديو غير متاح حاليًا." : "La vidéo est actuellement indisponible."}</p>
        {playback.status !== "loading" && playback.status !== "forbidden" &&
          <button type="button" className="min-h-11 rounded border border-white/60 px-3" onClick={retry}>{ar ? "أعد المحاولة" : "Réessayer"}</button>}
      </div>
    );
  }

  const iframeUrl = playback.iframeUrl;
  return (
    <div className="relative space-y-2">
      {fallback || (iframeUrl && !hlsUrl && !playback.videoUrl) ? (
        <iframe src={iframeUrl} title={title} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen className="aspect-video w-full rounded-xl border-0" />
      ) : (
        <video
          ref={videoRef}
          {...controls.bindings}
          onClick={event => { if (controls.consumeHoldClick()) event.preventDefault(); }}
          src={hlsUrl ? undefined : playback.videoUrl}
          className="aspect-video w-full rounded-xl bg-slate-900"
          aria-label={title}
          controls
          playsInline
          preload="metadata"
          onLoadedMetadata={event => {
            controls.prepareCaptions(event.currentTarget);
          }}
          onPlay={event => {
            if (!complete.current) void trackProgress(telemetry.current.onPlay(event.currentTarget.currentTime));
          }}
          onSeeking={() => {
            if (!complete.current) void trackProgress(telemetry.current.onSeeking());
          }}
          onSeeked={event => {
            if (!complete.current) void trackProgress(telemetry.current.onSeeked(event.currentTarget.currentTime, event.currentTarget.paused));
          }}
          onTimeUpdate={event => {
            position.current = event.currentTarget.currentTime;
            window.dispatchEvent(new CustomEvent("anei:video-time-update", { detail: { currentTime: position.current, time: position.current } }));
            if (!complete.current) {
              void trackProgress(telemetry.current.onTimeUpdate(event.currentTarget.currentTime, event.currentTarget.seeking, 30));
            }
          }}
          onPause={event => {
            if (!complete.current && !event.currentTarget.ended) {
              void trackProgress(telemetry.current.onPause(event.currentTarget.currentTime, event.currentTarget.ended));
            }
          }}
          onEnded={event => {
            if (!complete.current) {
              void trackProgress(telemetry.current.onEnded(event.currentTarget.currentTime));
            }
            onVideoEnded?.();
            stageCtx?.notifyVideoEnded();
          }}
          onError={() => setFallback(true)}
        />
      )}
      {!fallback && (hlsUrl || playback.videoUrl) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <LessonPlaybackToolbar locale={locale} rate={controls.rate} setSpeed={controls.setSpeed} seekBy={controls.seekBy}
            captions={controls.captionMode} toggleCaptions={transcript ? controls.toggleCaptions : undefined} />
          {(stageCtx?.hasRecall || stageCtx?.hasPractice || onSkipVideo) && (
            <button
              type="button"
              className="lesson-video-skip"
              onClick={() => {
                videoRef.current?.pause();
                onSkipVideo?.();
                stageCtx?.skipVideoToNextStage();
              }}
            >
              <span>{ar ? "تجاوز الفيديو" : locale === "en" ? "Skip video" : "Passer la vidéo"}</span>
            </button>
          )}
        </div>
      )}
      {(fallback || (iframeUrl && !hlsUrl && !playback.videoUrl)) && (stageCtx?.hasRecall || stageCtx?.hasPractice || onSkipVideo) && (
        <div className="flex justify-end px-2 py-1">
          <button
            type="button"
            className="lesson-video-skip"
            onClick={() => {
              onSkipVideo?.();
              stageCtx?.skipVideoToNextStage();
            }}
          >
            <span>{ar ? "تجاوز الفيديو" : locale === "en" ? "Skip video" : "Passer la vidéo"}</span>
          </button>
        </div>
      )}
      {controls.holding && <span className="lesson-hold-rate" aria-hidden="true" dir="ltr">1.5×</span>}
      {!fallback && qualities.length > 1 && (
        <label className="inline-flex min-h-11 items-center gap-2 text-sm font-medium">
          {ar ? "جودة الفيديو" : "Qualité vidéo"}
          <select className="min-h-11 rounded-md border border-slate-400 bg-white px-2 text-slate-900" value={quality}
            onChange={event => {
              const level = Number(event.currentTarget.value);
              if (playerRef.current) playerRef.current.nextLevel = level;
              setQuality(level);
            }}>
            <option value={-1}>{ar ? "تلقائية" : "Automatique"}</option>
            {qualities.map(level => <option value={level.index} key={level.index}>{level.label}</option>)}
          </select>
          {activeResolution && <span className="text-slate-700" role="status">{ar ? "الدقة الحالية" : "En cours"} · {activeResolution}p</span>}
        </label>
      )}
      {saveError && saveErrorInfo && !saveErrorInfo.retryable ? (
        <div
          role="alert"
          data-testid="stream-progress-non-retryable-alert"
          className="flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-950 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="space-y-1">
            <p className="font-semibold">
              {saveErrorInfo.status === 401
                ? ar
                  ? "انتهت صلاحية جلستك وتعذّر حفظ التقدّم."
                  : locale === "en"
                    ? "Your session expired and progress could not be saved."
                    : "Votre session a expiré et la progression de lecture n’a pas pu être enregistrée."
                : ar
                  ? "تعذّر قبول دفعة المشاهدة من الخادم. توقّفت المحاولات التلقائية."
                  : locale === "en"
                    ? "The server rejected this playback batch. Automatic retries are paused."
                    : "Le serveur a refusé cet envoi de progression. Les nouvelles tentatives automatiques sont en pause."}
            </p>
            <p className="text-xs text-red-800">
              {ar
                ? "يمكنك إعادة المحاولة يدوياً أو تجاهل الدفعة المحظورة لمتابعة المشاهدة."
                : locale === "en"
                  ? "You can retry manually or dismiss this blocked batch to continue tracking."
                  : "Vous pouvez réessayer manuellement ou ignorer ce lot bloqué pour reprendre le suivi."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {saveErrorInfo.status === 401 ? (
              <Link
                href={`/${locale}/connexion`}
                className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
              >
                {ar ? "تسجيل الدخول" : locale === "en" ? "Sign in" : "Se reconnecter"}
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => void telemetry.current.retryManual()}
              className="inline-flex min-h-[38px] items-center justify-center rounded-lg bg-red-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-900"
            >
              {ar ? "إعادة المحاولة" : locale === "en" ? "Retry save" : "Réessayer la sauvegarde"}
            </button>
            <button
              type="button"
              onClick={() => telemetry.current.discardBlockedBatch()}
              className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
            >
              {ar ? "تجاهل والمتابعة" : locale === "en" ? "Dismiss & resume" : "Ignorer et continuer"}
            </button>
          </div>
        </div>
      ) : saveError ? (
        <p role="status" className="text-sm text-red-800">
          {ar ? "تعذّر حفظ تقدّم المشاهدة." : "La progression de lecture n’a pas pu être enregistrée."}
        </p>
      ) : null}
    </div>
  );
}
