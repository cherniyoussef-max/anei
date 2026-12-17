"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type Hls from "hls.js";
import {
  FastForward,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useLessonStageOptional } from "./LessonStageContext";
import {
  clearNextLessonVideoAutoplay,
  hasPendingNextLessonAutoplay,
  hasSeenDoubleTapHint,
  isEditableKeyboardTarget,
  isInteractiveControlTarget,
  isTouchCapableDevice,
  isVideoNearEnd,
  markDoubleTapHintSeen,
  useDoubleTapSeek,
  useLessonVideoControls,
} from "./useLessonVideoControls";
import { PlayerDoubleTapRipple } from "./PlayerDoubleTapRipple";
import { PlayerSettingsMenu } from "./PlayerSettingsMenu";
import { VideoEndOverlay } from "./VideoEndOverlay";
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

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function StreamLessonPlayer({
  lessonId,
  title,
  locale,
  initialSeconds = 0,
  initialWatchedSeconds,
  initiallyCompleted = false,
  transcript,
  nextLessonHref,
  nextLessonTitle,
  assessmentHref,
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
  nextLessonHref?: string;
  nextLessonTitle?: string;
  assessmentHref?: string;
  onVideoEnded?: () => void;
  onSkipVideo?: () => void;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const controls = useLessonVideoControls(videoRef, transcript);
  const stageCtx = useLessonStageOptional();
  const playerRef = useRef<Hls | null>(null);
  const telemetry = useRef(new LessonPlaybackTelemetry(lessonId));
  const position = useRef(initialSeconds);
  const savedPosition = useRef(initialWatchedSeconds ?? 0);
  const complete = useRef(initiallyCompleted);
  // Mirrors `complete` for rendering: the up-next countdown must start once the lesson is completed.
  const [lessonCompleted, setLessonCompleted] = useState(initiallyCompleted);
  const [playback, setPlayback] = useState<Playback>({ status: "loading" });
  const [request, setRequest] = useState(0);
  const [fallback, setFallback] = useState(false);
  const [qualities, setQualities] = useState<{ label: string; index: number }[]>([]);
  const [quality, setQuality] = useState(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [tapForSoundHint, setTapForSoundHint] = useState(false);
  const [showDoubleTapHint, setShowDoubleTapHint] = useState(false);
  const autoplayAttemptedRef = useRef(false);
  const doubleTapHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasOverlayHiddenOnDownRef = useRef(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [resumedAtSeconds, setResumedAtSeconds] = useState<number | null>(null);
  const [localNearEnd, setLocalNearEnd] = useState(false);
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const [upNextCountdownCancelled, setUpNextCountdownCancelled] = useState(false);
  const [localInteractionTick, setLocalInteractionTick] = useState(0);
  const [localVideoEnded, setLocalVideoEnded] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [saveErrorInfo, setSaveErrorInfo] = useState<TelemetryErrorInfo | null>(null);

  const isFullscreen = stageCtx ? stageCtx.isFullscreen : false;
  const videoEndedOpen = stageCtx ? stageCtx.videoEndedOpen : localVideoEnded;
  const hudHidden = stageCtx ? stageCtx.videoOverlayHidden : false;
  const reportVideoPlaying = stageCtx?.reportVideoPlaying;
  const reportVideoPlayingRef = useRef(reportVideoPlaying);
  useEffect(() => {
    reportVideoPlayingRef.current = reportVideoPlaying;
  }, [reportVideoPlaying]);

  const bumpInteraction = useCallback(() => {
    setLocalInteractionTick((t) => t + 1);
    stageCtx?.notifyVideoInteraction();
  }, [stageCtx]);

  // Resume toast automatically hides after 4 seconds
  useEffect(() => {
    if (resumedAtSeconds === null) return;
    const timer = setTimeout(() => {
      setResumedAtSeconds(null);
    }, 4000);
    return () => clearTimeout(timer);
  }, [resumedAtSeconds]);

  useEffect(() => {
    return () => {
      reportVideoPlayingRef.current?.(false);
      if (doubleTapHintTimerRef.current) clearTimeout(doubleTapHintTimerRef.current);
    };
  }, []);

  const dismissDoubleTapHint = useCallback(() => {
    markDoubleTapHintSeen();
    setShowDoubleTapHint(false);
    if (doubleTapHintTimerRef.current) {
      clearTimeout(doubleTapHintTimerRef.current);
      doubleTapHintTimerRef.current = null;
    }
  }, []);

  const maybeShowDoubleTapHint = useCallback(() => {
    if (!isTouchCapableDevice() || hasSeenDoubleTapHint()) return;
    markDoubleTapHintSeen();
    setShowDoubleTapHint(true);
    if (doubleTapHintTimerRef.current) clearTimeout(doubleTapHintTimerRef.current);
    doubleTapHintTimerRef.current = setTimeout(() => {
      setShowDoubleTapHint(false);
    }, 6500);
  }, []);

  const dismissEndOverlay = useCallback(() => {
    if (stageCtx) stageCtx.dismissVideoEnded();
    else setLocalVideoEnded(false);
  }, [stageCtx]);

  const applyServerSnapshot = useCallback((result: ServerProgressSnapshot) => {
    savedPosition.current = Math.floor(result.acceptedBudgetMs / 1000);
    if (result.lessonCompleted && !complete.current) {
      complete.current = true;
      router.refresh();
    } else {
      complete.current = result.lessonCompleted;
    }
    setLessonCompleted(result.lessonCompleted);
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
  const suppressInitialNearEndRef = useRef(false);
  const initialRestoredTargetRef = useRef(0);
  const prepareCaptionsRef = useRef(controls.prepareCaptions);
  useEffect(() => { prepareCaptionsRef.current = controls.prepareCaptions; }, [controls.prepareCaptions]);

  useEffect(() => {
    const media = videoRef.current;
    if (!media) return;
    let clearTimer: ReturnType<typeof setTimeout> | null = null;
    const applyRestore = () => {
      if (media.readyState < 1) return;
      const mediaDuration = Number.isFinite(media.duration) ? media.duration : 0;
      if (mediaDuration > 0) setDuration(mediaDuration);
      prepareCaptionsRef.current(media);
      if (!restoredInitial.current) {
        restoredInitial.current = true;
        if (position.current > 0 && (mediaDuration <= 0 || position.current < mediaDuration - 0.5)) {
          telemetry.current.suppressInitialRestoreSeek();
          const target = Math.min(position.current, mediaDuration || position.current);
          initialRestoredTargetRef.current = target;
          suppressInitialNearEndRef.current = true;
          media.currentTime = target;
          setCurrentTime(target);
          setResumedAtSeconds(Math.floor(target));
        }
      }
      if (!autoplayAttemptedRef.current && hasPendingNextLessonAutoplay()) {
        autoplayAttemptedRef.current = true;
        clearTimer = setTimeout(() => clearNextLessonVideoAutoplay(), 800);
        void media.play().catch(() => {
          media.muted = true;
          setIsMuted(true);
          setTapForSoundHint(true);
          void media.play().catch(() => {
            setTapForSoundHint(false);
          });
        });
      }
    };
    applyRestore();
    media.addEventListener("loadedmetadata", applyRestore);
    return () => {
      media.removeEventListener("loadedmetadata", applyRestore);
      if (clearTimer) clearTimeout(clearTimer);
    };
  }, [playback, fallback]);

  useEffect(() => {
    function seek(event: Event) {
      const seconds: unknown = (event as CustomEvent<{ seconds?: number }>).detail?.seconds;
      const video = videoRef.current;
      if (video && typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0) {
        dismissEndOverlay();
        setResumedAtSeconds(null);
        if (!complete.current) void trackProgress(telemetry.current.beginSeek());
        const target = Math.min(seconds, video.duration || seconds);
        video.currentTime = target;
        setCurrentTime(target);
        video.scrollIntoView({ block: "nearest" });
      }
    }
    window.addEventListener("anei:seek-video", seek);
    return () => window.removeEventListener("anei:seek-video", seek);
  }, [dismissEndOverlay, trackProgress]);

  const togglePlay = useCallback(() => {
    const media = videoRef.current;
    if (!media) return;
    bumpInteraction();
    if (media.paused) {
      dismissEndOverlay();
      void media.play().catch(() => undefined);
    } else {
      media.pause();
    }
  }, [bumpInteraction, dismissEndOverlay]);

  const toggleMute = useCallback(() => {
    const media = videoRef.current;
    if (!media) return;
    bumpInteraction();
    media.muted = !media.muted;
    setIsMuted(media.muted);
    if (!media.muted) {
      setTapForSoundHint(false);
    }
  }, [bumpInteraction]);

  const seekBy = useCallback(
    (delta: number) => {
      const media = videoRef.current;
      if (!media) return;
      bumpInteraction();
      dismissEndOverlay();
      setResumedAtSeconds(null);
      if (!complete.current) void trackProgress(telemetry.current.beginSeek());
      const maxDuration = Number.isFinite(media.duration) && media.duration > 0 ? media.duration : Infinity;
      const target = Math.max(0, Math.min(maxDuration, media.currentTime + delta));
      media.currentTime = target;
      setCurrentTime(target);
      if (!isFullscreen || !stageCtx?.videoOverlayHidden) {
        stageCtx?.wakeVideoOverlay();
      }
    },
    [bumpInteraction, dismissEndOverlay, isFullscreen, stageCtx, trackProgress],
  );

  const doubleTap = useDoubleTapSeek({
    enabled: !videoEndedOpen,
    onSeekDelta: (delta) => seekBy(delta),
    onFirstDoubleTap: dismissDoubleTapHint,
    onSingleTap: ({ pointerType }) => {
      if (controls.consumeHoldClick()) return;
      if (isFullscreen && stageCtx) {
        stageCtx.toggleVideoOverlay();
        return;
      }
      if (pointerType === "touch" && wasOverlayHiddenOnDownRef.current) {
        wasOverlayHiddenOnDownRef.current = false;
        stageCtx?.wakeVideoOverlay();
        return;
      }
      togglePlay();
    },
  });

  const toggleCaptionsRef = useRef(controls.toggleCaptions);
  useEffect(() => { toggleCaptionsRef.current = controls.toggleCaptions; }, [controls.toggleCaptions]);

  const toggleFullscreen = useCallback(() => {
    bumpInteraction();
    if (stageCtx) {
      void stageCtx.toggleFullscreen();
      return;
    }
    if (containerRef.current?.requestFullscreen) {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void containerRef.current.requestFullscreen();
    }
  }, [bumpInteraction, stageCtx]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (stageCtx && stageCtx.activeStage !== "video") return;
      const activeEl = document.activeElement;
      if (!stageCtx && (!activeEl || !containerRef.current?.contains(activeEl))) return;
      if (isEditableKeyboardTarget(e.target) || isEditableKeyboardTarget(activeEl)) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;

      if (e.key === " " || e.key === "k" || e.key === "K") {
        if (e.key === " " && isInteractiveControlTarget(e.target) && e.target !== containerRef.current && e.target !== videoRef.current) {
          return;
        }
        e.preventDefault();
        togglePlay();
      } else if (e.key === "j" || e.key === "J" || e.key === "ArrowLeft") {
        if (e.key === "ArrowLeft" && activeEl instanceof HTMLElement && activeEl.closest('[role="tab"], [role="slider"], [data-player-settings-sheet]')) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        seekBy(-10);
      } else if (e.key === "l" || e.key === "L" || e.key === "ArrowRight") {
        if (e.key === "ArrowRight" && activeEl instanceof HTMLElement && activeEl.closest('[role="tab"], [role="slider"], [data-player-settings-sheet]')) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        seekBy(10);
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        toggleCaptionsRef.current();
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        toggleMute();
      } else if (!stageCtx && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        toggleFullscreen();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [seekBy, stageCtx, toggleFullscreen, toggleMute, togglePlay]);

  function onSeekBarClick(event: React.MouseEvent<HTMLDivElement>) {
    const media = videoRef.current;
    if (!media || !duration) return;
    bumpInteraction();
    dismissEndOverlay();
    setResumedAtSeconds(null);
    if (!complete.current) void trackProgress(telemetry.current.beginSeek());
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const target = fraction * duration;
    media.currentTime = target;
    setCurrentTime(target);
    const near = isVideoNearEnd(target, duration);
    setLocalNearEnd(near);
    stageCtx?.reportVideoProgress(target, duration);
    if (!near) {
      setUpNextDismissed(false);
      setUpNextCountdownCancelled(false);
    }
  }

  function replayVideo() {
    dismissEndOverlay();
    setResumedAtSeconds(null);
    setLocalNearEnd(false);
    setUpNextDismissed(false);
    setUpNextCountdownCancelled(false);
    stageCtx?.reportVideoProgress(0, duration);
    const media = videoRef.current;
    if (media) {
      if (!complete.current) void trackProgress(telemetry.current.beginSeek());
      media.currentTime = 0;
      setCurrentTime(0);
      void media.play().catch(() => undefined);
    }
  }

  function retry() {
    setQualities([]);
    setQuality(-1);
    setFallback(false);
    setPlayback({ status: "loading" });
    setRequest(previous => previous + 1);
  }

  if (playback.status === "loading") {
    return (
      <div className="lesson-player-skeleton aspect-video w-full" aria-busy="true" aria-label={ar ? "جارٍ تحميل الفيديو…" : en ? "Loading video…" : "Chargement de la vidéo…"}>
        <span className="sr-only">{ar ? "جارٍ تحميل الفيديو…" : en ? "Loading video…" : "Chargement de la vidéo…"}</span>
      </div>
    );
  }

  if (playback.status !== "ready" || (fallback && !playback.iframeUrl)) {
    return (
      <div className="grid min-h-48 place-content-center gap-3 bg-slate-900 p-5 text-center text-white">
        <p role="status">
          {playback.status === "forbidden"
            ? ar ? "يتطلّب الفيديو التسجيل في الدورة." : en ? "Course enrollment is required." : "L’inscription à la formation est requise."
            : ar ? "الفيديو غير متاح حاليًا." : en ? "The video is currently unavailable." : "La vidéo est actuellement indisponible."}
        </p>
        {playback.status !== "forbidden" && (
          <button type="button" className="min-h-11 rounded border border-white/60 px-3" onClick={retry}>
            {ar ? "أعد المحاولة" : en ? "Retry" : "Réessayer"}
          </button>
        )}
      </div>
    );
  }

  const iframeUrl = playback.iframeUrl;
  const isIframeMode = fallback || (Boolean(iframeUrl) && !hlsUrl && !playback.videoUrl);
  const effectiveNextHref = nextLessonHref || assessmentHref;
  const canSkip = Boolean(stageCtx?.hasRecall || stageCtx?.hasPractice || effectiveNextHref || onSkipVideo);

  const upNextTitle = stageCtx?.nextStageAfterVideo === "recall"
    ? ar ? "البطاقات" : en ? "Flashcards" : "Cartes"
    : stageCtx?.nextStageAfterVideo === "quiz"
      ? ar ? "الاختبار" : en ? "Quiz" : "Quiz"
      : nextLessonTitle
        ? `${ar ? "الدرس التالي:" : en ? "Next lesson:" : "Leçon suivante :"} ${nextLessonTitle}`
        : ar ? "التقييم النهائي" : en ? "Final assessment" : "Évaluation finale";

  const showNextLessonPreviewOnEnd = !stageCtx?.nextStageAfterVideo && Boolean(nextLessonHref);

  return (
    <div className="lesson-player">
      <div
        ref={containerRef}
        tabIndex={0}
        role="group"
        aria-label={title}
        dir="ltr"
        className="lesson-video-stage relative overflow-hidden bg-black"
      >
        {isIframeMode ? (
          <>
            <iframe
              src={iframeUrl}
              title={title}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              className="lesson-video-media aspect-video w-full border-0"
            />
            <div dir={ar ? "rtl" : "ltr"} className="lesson-video-top-overlay absolute top-2.5 inset-x-2.5 flex items-center justify-end gap-2 pointer-events-none">
              <div className="pointer-events-auto flex items-center gap-1.5">
                <PlayerSettingsMenu
                  locale={locale}
                  rate={controls.rate}
                  onRateChange={controls.setSpeed}
                  hasCaptions={false}
                />
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  data-player-fullscreen-toggle
                  className="lesson-player-hud-btn"
                  aria-label={isFullscreen ? (ar ? "الخروج من ملء الشاشة" : en ? "Exit full screen" : "Quitter le plein écran") : ar ? "ملء الشاشة" : en ? "Full screen" : "Plein écran"}
                >
                  {isFullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
                </button>
                {canSkip && (
                  <button
                    type="button"
                    className="lesson-video-skip"
                    onClick={() => {
                      onSkipVideo?.();
                      stageCtx?.skipVideoToNextStage();
                    }}
                  >
                    <FastForward size={15} className="rtl:-scale-x-100" aria-hidden="true" />
                    <span>{ar ? "تجاوز الفيديو" : en ? "Skip video" : "Passer la vidéo"}</span>
                  </button>
                )}
              </div>
            </div>
          </>
        ) : (
          <>
            <video
              ref={videoRef}
              {...controls.bindings}
              onPointerDown={(event) => {
                wasOverlayHiddenOnDownRef.current = hudHidden;
                controls.bindings.onPointerDown(event);
                doubleTap.surfaceHandlers.onPointerDown(event);
              }}
              onPointerMove={(event) => {
                controls.bindings.onPointerMove(event);
                doubleTap.surfaceHandlers.onPointerMove(event);
              }}
              onClick={doubleTap.surfaceHandlers.onClick}
              onDoubleClick={(event) => event.stopPropagation()}
              src={hlsUrl ? undefined : playback.videoUrl}
              className="lesson-video-media aspect-video w-full cursor-pointer bg-slate-900 touch-pan-y"
              aria-label={title}
              playsInline
              preload="metadata"
              onLoadedMetadata={event => {
                const mediaDuration = Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0;
                if (mediaDuration > 0) setDuration(mediaDuration);
                controls.prepareCaptions(event.currentTarget);
              }}
              onPlay={event => {
                setIsPlaying(true);
                suppressInitialNearEndRef.current = false;
                stageCtx?.reportVideoPlaying(true);
                maybeShowDoubleTapHint();
                dismissEndOverlay();
                if (!complete.current) void trackProgress(telemetry.current.onPlay(event.currentTarget.currentTime));
              }}
              onSeeking={() => {
                dismissEndOverlay();
                if (!complete.current) void trackProgress(telemetry.current.onSeeking());
              }}
              onSeeked={event => {
                if (!complete.current) void trackProgress(telemetry.current.onSeeked(event.currentTarget.currentTime, event.currentTarget.paused));
              }}
              onTimeUpdate={event => {
                position.current = event.currentTarget.currentTime;
                const total = Number.isFinite(event.currentTarget.duration) && event.currentTarget.duration > 0 ? event.currentTarget.duration : duration;
                setCurrentTime(position.current);
                const rawNear = isVideoNearEnd(position.current, total);
                if (!event.currentTarget.paused || !rawNear || Math.abs(position.current - initialRestoredTargetRef.current) > 0.35) {
                  suppressInitialNearEndRef.current = false;
                }
                const near = rawNear && !suppressInitialNearEndRef.current;
                setLocalNearEnd(near);
                stageCtx?.reportVideoProgress(position.current, total);
                if (!near) {
                  setUpNextDismissed(false);
                  setUpNextCountdownCancelled(false);
                }
                window.dispatchEvent(new CustomEvent("anei:video-time-update", { detail: { currentTime: position.current, time: position.current } }));
                if (!complete.current) {
                  void trackProgress(telemetry.current.onTimeUpdate(event.currentTarget.currentTime, event.currentTarget.seeking, 30));
                }
              }}
              onPause={event => {
                setIsPlaying(false);
                stageCtx?.reportVideoPlaying(false);
                if (!event.currentTarget.ended) {
                  setUpNextCountdownCancelled(true);
                  bumpInteraction();
                  dismissEndOverlay();
                  if (!complete.current) {
                    void trackProgress(telemetry.current.onPause(event.currentTarget.currentTime, event.currentTarget.ended));
                  }
                }
              }}
              onEnded={event => {
                setIsPlaying(false);
                setLocalNearEnd(true);
                stageCtx?.reportVideoPlaying(false);
                stageCtx?.reportVideoProgress(duration, duration);
                setResumedAtSeconds(null);
                if (!complete.current) {
                  void trackProgress(telemetry.current.onEnded(event.currentTarget.currentTime));
                }
                onVideoEnded?.();
                if (stageCtx) stageCtx.notifyVideoEnded();
                else if (effectiveNextHref) setLocalVideoEnded(true);
              }}
              onError={() => setFallback(true)}
            />

            <PlayerDoubleTapRipple ripple={doubleTap.ripple} />

            {showDoubleTapHint && !videoEndedOpen && (
              <div
                dir={ar ? "rtl" : "ltr"}
                role="status"
                data-testid="video-doubletap-hint"
                className="lesson-doubletap-hint"
                onClick={(e) => e.stopPropagation()}
              >
                <span>
                  {ar
                    ? "انقر مرتين على أحد الجانبين للتقديم أو الرجوع 10 ثوانٍ"
                    : en
                      ? "Tap twice on a side to skip 10 s"
                      : "Appuyez deux fois sur un côté pour avancer ou reculer de 10 s"}
                </span>
                <button
                  type="button"
                  data-testid="video-doubletap-hint-dismiss"
                  onClick={dismissDoubleTapHint}
                  className="lesson-doubletap-hint-close"
                  aria-label={ar ? "إغلاق" : en ? "Dismiss" : "Fermer"}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            )}

            {isFullscreen && stageCtx ? (
              !videoEndedOpen && !stageCtx.fsIntroActive ? (
                <div
                  dir="ltr"
                  data-testid="fs-center-controls"
                  className={`lesson-video-center-controls${hudHidden ? " is-hidden" : ""}`}
                  aria-hidden={hudHidden}
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className="lesson-video-center-btn lesson-video-center-seek"
                    data-center-seek-back
                    tabIndex={hudHidden ? -1 : 0}
                    onClick={() => seekBy(-10)}
                    aria-label={ar ? "الرجوع 10 ثوانٍ" : en ? "Rewind 10 seconds" : "Reculer de 10 secondes"}
                  >
                    <RotateCcw size={26} strokeWidth={1.85} aria-hidden="true" />
                    <span className="lesson-video-center-num" dir="ltr">10</span>
                  </button>
                  <button
                    type="button"
                    className="lesson-video-center-btn is-play"
                    data-center-play-toggle
                    tabIndex={hudHidden ? -1 : 0}
                    onClick={togglePlay}
                    aria-label={isPlaying ? (ar ? "إيقاف مؤقت" : "Pause") : ar ? "تشغيل الفيديو" : en ? "Play video" : "Lire la vidéo"}
                  >
                    {isPlaying ? (
                      <Pause size={30} fill="currentColor" aria-hidden="true" />
                    ) : (
                      <Play size={30} className="translate-x-0.5" fill="currentColor" aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    className="lesson-video-center-btn lesson-video-center-seek"
                    data-center-seek-forward
                    tabIndex={hudHidden ? -1 : 0}
                    onClick={() => seekBy(10)}
                    aria-label={ar ? "التقديم 10 ثوانٍ" : en ? "Forward 10 seconds" : "Avancer de 10 secondes"}
                  >
                    <RotateCw size={26} strokeWidth={1.85} aria-hidden="true" />
                    <span className="lesson-video-center-num" dir="ltr">10</span>
                  </button>
                </div>
              ) : null
            ) : !isPlaying && !videoEndedOpen ? (
              <button
                type="button"
                onClick={togglePlay}
                className="absolute inset-0 m-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#082D55]/85 text-[#F6F1E7] shadow-xl backdrop-blur-xs transition hover:scale-105 hover:bg-[#082D55]"
                aria-label={ar ? "تشغيل الفيديو" : en ? "Play video" : "Lire la vidéo"}
              >
                <Play size={28} className="translate-x-0.5" fill="currentColor" />
              </button>
            ) : null}

            {!videoEndedOpen && !(isFullscreen && stageCtx?.fsIntroActive) && (
              <div
                dir={ar ? "rtl" : "ltr"}
                className={`lesson-video-top-overlay absolute top-2.5 inset-x-2.5 flex items-center justify-between gap-2 pointer-events-none transition-opacity duration-200 ${
                  hudHidden && resumedAtSeconds === null ? "opacity-0" : "opacity-100"
                }`}
              >
                <div className="pointer-events-auto flex flex-wrap items-center gap-2">
                  {tapForSoundHint && isMuted && (
                    <button
                      type="button"
                      data-testid="video-tap-for-sound"
                      className="lesson-tap-for-sound-btn"
                      onClick={() => {
                        if (videoRef.current) {
                          videoRef.current.muted = false;
                          setIsMuted(false);
                        }
                        setTapForSoundHint(false);
                      }}
                    >
                      <Volume2 size={14} aria-hidden="true" />
                      <span>
                        {ar ? "انقر لتشغيل الصوت" : en ? "Tap for sound" : "Appuyez pour activer le son"}
                      </span>
                    </button>
                  )}
                  {resumedAtSeconds !== null && (
                    <div className="lesson-resume-pill" data-testid="video-resume-pill" role="status">
                      <span>
                        {ar ? "استئناف من " : en ? "Resume at " : "Reprendre à "}
                        <span dir="ltr">{formatTime(resumedAtSeconds)}</span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <button type="button" onClick={replayVideo} className="lesson-resume-start-over">
                        {ar ? "من البداية" : en ? "From the start" : "Depuis le début"}
                      </button>
                    </div>
                  )}
                </div>
                {controls.holding && <span className="lesson-hold-rate" aria-hidden="true" dir="ltr">1.5×</span>}
                {!isFullscreen && canSkip && (
                  <button
                    type="button"
                    data-player-skip-video
                    className="lesson-video-skip"
                    onClick={() => {
                      videoRef.current?.pause();
                      dismissEndOverlay();
                      onSkipVideo?.();
                      stageCtx?.skipVideoToNextStage();
                    }}
                  >
                    <FastForward size={15} className="rtl:-scale-x-100" aria-hidden="true" />
                    <span>{ar ? "تجاوز الفيديو" : en ? "Skip video" : "Passer la vidéo"}</span>
                  </button>
                )}
              </div>
            )}

            {!videoEndedOpen && !(isFullscreen && stageCtx?.fsIntroActive) && (
              <div
                dir="ltr"
                aria-hidden={hudHidden}
                className={`lesson-video-hud absolute inset-x-0 bottom-0 flex flex-col gap-1.5 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3 pb-2.5 pt-7 transition-opacity duration-200 ${
                  hudHidden ? "pointer-events-none opacity-0" : "opacity-100"
                }`}
              >
                <div
                  className="group relative flex h-5 w-full cursor-pointer items-center"
                  onClick={onSeekBarClick}
                  role="slider"
                  tabIndex={0}
                  data-testid="video-seek-slider"
                  onKeyDown={(event) => {
                    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                      event.preventDefault();
                      event.stopPropagation();
                      seekBy(event.key === "ArrowLeft" ? -10 : 10);
                    }
                  }}
                  aria-valuemin={0}
                  aria-valuemax={duration || 0}
                  aria-valuenow={currentTime}
                  aria-label={ar ? "شريط التقدم" : en ? "Progress bar" : "Barre de progression"}
                >
                  <div className="relative h-1.5 w-full rounded-full bg-white/30 transition-all group-hover:h-2">
                    <div
                      data-testid="video-timeline-fill"
                      className="h-full rounded-full bg-[#C9913F]"
                      style={{ width: duration ? `${Math.min(100, (currentTime / duration) * 100)}%` : "0%" }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1 sm:gap-2 text-white">
                  <div className="flex flex-1 items-center gap-0.5 sm:gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={togglePlay}
                      className="lesson-player-hud-btn is-primary flex-none"
                      aria-label={isPlaying ? (ar ? "إيقاف مؤقت" : "Pause") : ar ? "تشغيل" : en ? "Play" : "Lecture"}
                    >
                      {isPlaying ? <Pause size={17} strokeWidth={2} /> : <Play size={17} strokeWidth={2} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => seekBy(-10)}
                      data-player-seek-back
                      className="lesson-player-hud-btn lesson-player-seek-btn flex-none"
                      title={ar ? "الرجوع 10 ثوانٍ" : en ? "Rewind 10 s" : "Reculer de 10 s"}
                      aria-label={ar ? "الرجوع 10 ثوانٍ" : en ? "Rewind 10 seconds" : "Reculer de 10 secondes"}
                    >
                      <RotateCcw size={15} strokeWidth={2} aria-hidden="true" />
                      <span className="lesson-player-seek-num" dir="ltr">10</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => seekBy(10)}
                      data-player-seek-forward
                      className="lesson-player-hud-btn lesson-player-seek-btn flex-none"
                      title={ar ? "التقديم 10 ثوانٍ" : en ? "Forward 10 s" : "Avancer de 10 s"}
                      aria-label={ar ? "التقديم 10 ثوانٍ" : en ? "Forward 10 seconds" : "Avancer de 10 secondes"}
                    >
                      <RotateCw size={15} strokeWidth={2} aria-hidden="true" />
                      <span className="lesson-player-seek-num" dir="ltr">10</span>
                    </button>
                    <button
                      type="button"
                      onClick={toggleMute}
                      className="lesson-player-hud-btn flex-none"
                      aria-label={isMuted ? (ar ? "تشغيل الصوت" : en ? "Unmute" : "Activer le son") : ar ? "كتم الصوت" : en ? "Mute" : "Couper le son"}
                    >
                      {isMuted ? <VolumeX size={17} /> : <Volume2 size={17} />}
                    </button>
                    <span className="text-[11px] sm:text-xs font-mono text-white/90 whitespace-nowrap flex-none" dir="ltr">
                      {formatTime(currentTime)} / {formatTime(duration)}
                    </span>
                  </div>

                  <div className="flex flex-none items-center gap-0.5 sm:gap-1">
                    {Boolean(transcript?.cues.length) && (
                      <button
                        type="button"
                        data-player-captions-toggle
                        aria-pressed={controls.captionMode}
                        onClick={() => {
                          bumpInteraction();
                          controls.toggleCaptions();
                        }}
                        className={`lesson-player-hud-btn ${controls.captionMode ? "is-primary" : ""}`}
                        title={ar ? "الترجمة النصية" : en ? "Captions" : "Sous-titres"}
                        aria-label={ar ? "الترجمة النصية" : en ? "Captions" : "Sous-titres"}
                      >
                        <Subtitles size={17} strokeWidth={2} aria-hidden="true" />
                      </button>
                    )}

                    <PlayerSettingsMenu
                      locale={locale}
                      rate={controls.rate}
                      onRateChange={(r) => {
                        bumpInteraction();
                        controls.setSpeed(r);
                      }}
                      hasCaptions={Boolean(transcript?.cues.length)}
                      captionsOn={controls.captionMode}
                      onToggleCaptions={() => {
                        bumpInteraction();
                        controls.toggleCaptions();
                      }}
                      onMenuOpenChange={(isOpen) => {
                        if (isOpen) bumpInteraction();
                      }}
                      qualities={qualities}
                      quality={quality}
                      onQualityChange={(level) => {
                        bumpInteraction();
                        if (playerRef.current) playerRef.current.nextLevel = level;
                        setQuality(level);
                      }}
                    />
                    <button
                      type="button"
                      onClick={toggleFullscreen}
                      data-player-fullscreen-toggle
                      className="lesson-player-hud-btn"
                      aria-label={isFullscreen ? (ar ? "الخروج من ملء الشاشة" : en ? "Exit full screen" : "Quitter le plein écran") : ar ? "ملء الشاشة" : en ? "Full screen" : "Plein écran"}
                    >
                      {isFullscreen ? <Minimize size={17} strokeWidth={2} /> : <Maximize size={17} strokeWidth={2} />}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {(() => {
              const canAdvanceTarget = Boolean(
                stageCtx ? stageCtx.nextStageAfterVideo || effectiveNextHref : effectiveNextHref,
              );
              const isVideoStageActive = !stageCtx || stageCtx.activeStage === "video";
              const showUpNext =
                isVideoStageActive &&
                localNearEnd &&
                !upNextDismissed &&
                canAdvanceTarget &&
                (isPlaying || Boolean(stageCtx?.nextStageAfterVideo));
              const videoOverlayMode = videoEndedOpen
                ? ("ended" as const)
                : showUpNext
                  ? ("up-next" as const)
                  : null;
              const interactionTick = stageCtx ? stageCtx.videoInteractionTick : localInteractionTick;

              return (
                <VideoEndOverlay
                  locale={locale}
                  open={Boolean(videoOverlayMode)}
                  mode={videoOverlayMode}
                  upNextTitle={upNextTitle}
                  durationMinutes={showNextLessonPreviewOnEnd ? stageCtx?.nextLessonDurationMinutes : undefined}
                  thumbnailUrl={showNextLessonPreviewOnEnd ? stageCtx?.nextLessonThumbnail : undefined}
                  interactionTick={interactionTick}
                  countdownDisabled={
                    videoOverlayMode === "ended" ||
                    upNextCountdownCancelled ||
                    saveError ||
                    (!stageCtx?.nextStageAfterVideo && !lessonCompleted)
                  }
                  onCountdownCancelled={() => setUpNextCountdownCancelled(true)}
                  onContinue={() => {
                    if (stageCtx) stageCtx.skipVideoToNextStage();
                    else if (effectiveNextHref) router.push(effectiveNextHref);
                  }}
                  onReplay={replayVideo}
                  onCancel={() => {
                    if (videoEndedOpen) {
                      dismissEndOverlay();
                    } else {
                      setUpNextDismissed(true);
                      setUpNextCountdownCancelled(true);
                    }
                  }}
                />
              );
            })()}
          </>
        )}
      </div>

      {saveError && saveErrorInfo && !saveErrorInfo.retryable ? (
        <div
          role="alert"
          data-testid="stream-progress-non-retryable-alert"
          className="mt-2 flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-950 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="space-y-1">
            <p className="font-semibold">
              {saveErrorInfo.status === 401
                ? ar
                  ? "انتهت صلاحية جلستك وتعذّر حفظ التقدّم."
                  : en
                    ? "Your session expired and progress could not be saved."
                    : "Votre session a expiré et la progression de lecture n’a pas pu être enregistrée."
                : ar
                  ? "تعذّر قبول دفعة المشاهدة من الخادم. توقّفت المحاولات التلقائية."
                  : en
                    ? "The server rejected this playback batch. Automatic retries are paused."
                    : "Le serveur a refusé cet envoi de progression. Les nouvelles tentatives automatiques sont en pause."}
            </p>
            <p className="text-xs text-red-800">
              {ar
                ? "يمكنك إعادة المحاولة يدوياً أو تجاهل الدفعة المحظورة لمتابعة المشاهدة."
                : en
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
                {ar ? "تسجيل الدخول" : en ? "Sign in" : "Se reconnecter"}
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => void telemetry.current.retryManual()}
              className="inline-flex min-h-[38px] items-center justify-center rounded-lg bg-red-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-900"
            >
              {ar ? "إعادة المحاولة" : en ? "Retry save" : "Réessayer la sauvegarde"}
            </button>
            <button
              type="button"
              onClick={() => telemetry.current.discardBlockedBatch()}
              className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
            >
              {ar ? "تجاهل والمتابعة" : en ? "Dismiss & resume" : "Ignorer et continuer"}
            </button>
          </div>
        </div>
      ) : saveError ? (
        <p role="status" className="text-sm text-red-800 mt-2">
          {ar ? "تعذّر حفظ تقدّم المشاهدة." : en ? "Watch progress could not be saved." : "La progression de lecture n’a pas pu être enregistrée."}
        </p>
      ) : null}
    </div>
  );
}
