"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FastForward, Maximize, Minimize, RotateCcw, RotateCw, Volume2 } from "lucide-react";
import type { Locale } from "@/types";
import { YoutubePlayer } from "@/components/learning/YoutubePlayer";
import { useLessonStageOptional } from "./LessonStageContext";
import {
  clearNextLessonVideoAutoplay,
  hasPendingNextLessonAutoplay,
  isEditableKeyboardTarget,
  isInteractiveControlTarget,
  isVideoNearEnd,
  useDoubleTapSeek,
} from "./useLessonVideoControls";
import { PlayerDoubleTapRipple } from "./PlayerDoubleTapRipple";
import { PlayerSettingsMenu } from "./PlayerSettingsMenu";
import { VideoEndOverlay } from "./VideoEndOverlay";

const YOUTUBE_ORIGIN = "https://www.youtube-nocookie.com";

/** Public/preview lessons only. videoId is already validated/canonicalized server-side (canonicalYoutubeId) before it reaches this component. */
export function YoutubeLessonPlayer({
  videoId,
  title,
  locale,
  nextLessonHref,
  nextLessonTitle,
  assessmentHref,
  onVideoEnded,
  onSkipVideo,
}: {
  videoId: string;
  title: string;
  locale: Locale;
  nextLessonHref?: string;
  nextLessonTitle?: string;
  assessmentHref?: string;
  onVideoEnded?: () => void;
  onSkipVideo?: () => void;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";
  const stageCtx = useLessonStageOptional();
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const [rate, setRate] = useState(1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [tapForSoundHint, setTapForSoundHint] = useState(false);
  const [localVideoEnded, setLocalVideoEnded] = useState(false);
  const [localNearEnd, setLocalNearEnd] = useState(false);
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const [upNextCountdownCancelled, setUpNextCountdownCancelled] = useState(false);
  const [localInteractionTick, setLocalInteractionTick] = useState(0);
  const currentTimeRef = useRef(0);
  const durationRef = useRef(0);
  const autoplayAttemptedRef = useRef(false);

  const isFullscreen = stageCtx ? stageCtx.isFullscreen : false;
  const videoEndedOpen = stageCtx ? stageCtx.videoEndedOpen : localVideoEnded;
  const hudHidden = stageCtx ? stageCtx.videoOverlayHidden : false;
  const reportVideoPlaying = stageCtx?.reportVideoPlaying;
  const reportVideoPlayingRef = useRef(reportVideoPlaying);
  useEffect(() => {
    reportVideoPlayingRef.current = reportVideoPlaying;
  }, [reportVideoPlaying]);
  const effectiveNextHref = nextLessonHref || assessmentHref;
  const canSkip = Boolean(stageCtx?.hasRecall || stageCtx?.hasPractice || effectiveNextHref || onSkipVideo);
  const shouldListen = Boolean(stageCtx || onVideoEnded || effectiveNextHref);

  const bumpInteraction = useCallback(() => {
    setLocalInteractionTick((t) => t + 1);
    stageCtx?.notifyVideoInteraction();
  }, [stageCtx]);

  useEffect(() => {
    return () => {
      reportVideoPlayingRef.current?.(false);
    };
  }, []);

  const sendYoutubeCommand = useCallback((func: string, args: unknown[] = []) => {
    try {
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: "command", func, args }),
        YOUTUBE_ORIGIN,
      );
    } catch {
      // Ignore cross-origin postMessage failures
    }
  }, []);

  const dismissEndOverlay = useCallback(() => {
    if (stageCtx) stageCtx.dismissVideoEnded();
    else setLocalVideoEnded(false);
  }, [stageCtx]);

  const seekBy = useCallback(
    (delta: number) => {
      bumpInteraction();
      dismissEndOverlay();
      const maxDuration = durationRef.current > 0 ? durationRef.current : Infinity;
      const target = Math.max(0, Math.min(maxDuration, currentTimeRef.current + delta));
      currentTimeRef.current = target;
      sendYoutubeCommand("seekTo", [target, true]);
      const near = isVideoNearEnd(target, durationRef.current);
      setLocalNearEnd(near);
      stageCtx?.reportVideoProgress(target, durationRef.current);
      if (!near) {
        setUpNextDismissed(false);
        setUpNextCountdownCancelled(false);
      }
      if (!isFullscreen || !stageCtx?.videoOverlayHidden) {
        stageCtx?.wakeVideoOverlay();
      }
    },
    [bumpInteraction, dismissEndOverlay, isFullscreen, sendYoutubeCommand, stageCtx],
  );

  const setSpeed = useCallback(
    (nextRate: number) => {
      bumpInteraction();
      setRate(nextRate);
      sendYoutubeCommand("setPlaybackRate", [nextRate]);
    },
    [bumpInteraction, sendYoutubeCommand],
  );

  const togglePlay = useCallback(() => {
    bumpInteraction();
    dismissEndOverlay();
    if (isPlaying) {
      sendYoutubeCommand("pauseVideo");
    } else {
      sendYoutubeCommand("playVideo");
    }
  }, [bumpInteraction, dismissEndOverlay, isPlaying, sendYoutubeCommand]);

  const doubleTap = useDoubleTapSeek({
    enabled: !videoEndedOpen,
    onSeekDelta: (delta) => seekBy(delta),
    onSingleTap: () => {
      if (isFullscreen && stageCtx) {
        stageCtx.toggleVideoOverlay();
        return;
      }
      togglePlay();
    },
  });

  useEffect(() => {
    if (!shouldListen) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== YOUTUBE_ORIGIN) return;
      let payload: {
        event?: string;
        info?: number | { playerState?: number; currentTime?: number; duration?: number; playbackRate?: number };
      } | null = null;
      if (typeof event.data === "string") {
        try {
          payload = JSON.parse(event.data);
        } catch {
          return;
        }
      } else if (event.data && typeof event.data === "object") {
        payload = event.data as typeof payload;
      }
      if (!payload) return;

      if (payload.event === "infoDelivery" && typeof payload.info === "object" && payload.info !== null) {
        if (typeof payload.info.currentTime === "number" && Number.isFinite(payload.info.currentTime)) {
          currentTimeRef.current = payload.info.currentTime;
        }
        if (typeof payload.info.duration === "number" && Number.isFinite(payload.info.duration)) {
          durationRef.current = payload.info.duration;
        }
        const near = isVideoNearEnd(currentTimeRef.current, durationRef.current);
        setLocalNearEnd(near);
        stageCtx?.reportVideoProgress(currentTimeRef.current, durationRef.current);
        if (!near) {
          setUpNextDismissed(false);
          setUpNextCountdownCancelled(false);
        }
        if (typeof payload.info.playbackRate === "number" && Number.isFinite(payload.info.playbackRate)) {
          setRate(payload.info.playbackRate);
        }
        if (typeof payload.info.playerState === "number") {
          const playing = payload.info.playerState === 1;
          const paused = payload.info.playerState === 2;
          setIsPlaying(playing);
          reportVideoPlaying?.(playing);
          if (playing) {
            dismissEndOverlay();
          } else if (paused) {
            bumpInteraction();
          }
        }
      }

      if (payload.event === "onStateChange" && typeof payload.info === "number") {
        const playing = payload.info === 1;
        setIsPlaying(playing);
        reportVideoPlaying?.(playing);
        if (payload.info === 2) bumpInteraction();
      }

      const ended =
        (payload.event === "onStateChange" && payload.info === 0) ||
        (payload.event === "infoDelivery" &&
          typeof payload.info === "object" &&
          payload.info !== null &&
          payload.info.playerState === 0);
      if (ended) {
        setIsPlaying(false);
        setLocalNearEnd(true);
        reportVideoPlaying?.(false);
        stageCtx?.reportVideoProgress(durationRef.current, durationRef.current);
        onVideoEnded?.();
        if (stageCtx) stageCtx.notifyVideoEnded();
        else if (effectiveNextHref) setLocalVideoEnded(true);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [bumpInteraction, dismissEndOverlay, effectiveNextHref, onVideoEnded, reportVideoPlaying, shouldListen, stageCtx]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (stageCtx && stageCtx.activeStage !== "video") return;
      const activeEl = document.activeElement;
      if (!stageCtx && (!activeEl || !containerRef.current?.contains(activeEl))) return;
      if (isEditableKeyboardTarget(e.target) || isEditableKeyboardTarget(activeEl)) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;

      if (e.key === " " || e.key === "k" || e.key === "K") {
        if (e.key === " " && isInteractiveControlTarget(e.target) && e.target !== containerRef.current) {
          return;
        }
        e.preventDefault();
        togglePlay();
      } else if (e.key === "j" || e.key === "J" || e.key === "ArrowLeft") {
        if (e.key === "ArrowLeft" && activeEl instanceof HTMLElement && activeEl.closest('[role="tab"], [data-player-settings-sheet]')) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        seekBy(-10);
      } else if (e.key === "l" || e.key === "L" || e.key === "ArrowRight") {
        if (e.key === "ArrowRight" && activeEl instanceof HTMLElement && activeEl.closest('[role="tab"], [data-player-settings-sheet]')) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        seekBy(10);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [seekBy, stageCtx, togglePlay]);

  const handleLoad = () => {
    if (!shouldListen) return;
    try {
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: "listening" }),
        YOUTUBE_ORIGIN,
      );
      sendYoutubeCommand("addEventListener", ["onStateChange"]);
      if (!autoplayAttemptedRef.current && hasPendingNextLessonAutoplay()) {
        autoplayAttemptedRef.current = true;
        setTimeout(() => clearNextLessonVideoAutoplay(), 800);
        // YouTube iframes reliably allow muted autoplay after soft transitions; show tap-for-sound hint
        sendYoutubeCommand("mute");
        sendYoutubeCommand("playVideo");
        setTapForSoundHint(true);
      }
    } catch {
      // Ignore cross-origin postMessage readiness failures
    }
  };

  const replayVideo = () => {
    dismissEndOverlay();
    setLocalNearEnd(false);
    setUpNextDismissed(false);
    setUpNextCountdownCancelled(false);
    stageCtx?.reportVideoProgress(0, durationRef.current);
    currentTimeRef.current = 0;
    sendYoutubeCommand("seekTo", [0, true]);
    sendYoutubeCommand("playVideo");
  };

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
        <YoutubePlayer
          videoId={videoId}
          title={title}
          className="course-video lesson-video-media"
          enableJsApi={shouldListen}
          iframeRef={iframeRef}
          onLoad={handleLoad}
        />

        {/* Physical left & right third double-tap overlays (center unobstructed for native play button) */}
        {!videoEndedOpen && (
          <>
            <div
              aria-hidden="true"
              className="lesson-yt-doubletap-zone is-left"
              onPointerDown={doubleTap.surfaceHandlers.onPointerDown}
              onPointerMove={doubleTap.surfaceHandlers.onPointerMove}
              onClick={doubleTap.surfaceHandlers.onClick}
              onDoubleClick={(e) => e.stopPropagation()}
            />
            <div
              aria-hidden="true"
              className="lesson-yt-doubletap-zone is-right"
              onPointerDown={doubleTap.surfaceHandlers.onPointerDown}
              onPointerMove={doubleTap.surfaceHandlers.onPointerMove}
              onClick={doubleTap.surfaceHandlers.onClick}
              onDoubleClick={(e) => e.stopPropagation()}
            />
          </>
        )}

        <PlayerDoubleTapRipple ripple={doubleTap.ripple} />

        {/* Player controls corner: Tap for sound + Seek ±10s + Settings + Stage Fullscreen + Skip */}
        {!videoEndedOpen && !(isFullscreen && stageCtx?.fsIntroActive) && (
          <div
            dir={ar ? "rtl" : "ltr"}
            aria-hidden={hudHidden}
            className={`lesson-video-top-overlay absolute top-2.5 inset-x-2.5 flex items-center justify-between gap-2 pointer-events-none z-20 transition-opacity duration-200 ${
              hudHidden ? "opacity-0" : "opacity-100"
            }`}
          >
            <div className="pointer-events-auto flex flex-wrap items-center gap-2">
              {tapForSoundHint && (
                <button
                  type="button"
                  data-testid="video-tap-for-sound"
                  className="lesson-tap-for-sound-btn"
                  onClick={() => {
                    sendYoutubeCommand("unMute");
                    setTapForSoundHint(false);
                  }}
                >
                  <Volume2 size={14} aria-hidden="true" />
                  <span>
                    {ar ? "انقر لتشغيل الصوت" : en ? "Tap for sound" : "Appuyez pour activer le son"}
                  </span>
                </button>
              )}
            </div>
            <div className="pointer-events-auto flex items-center gap-1" dir="ltr">
              <button
                type="button"
                onClick={() => seekBy(-10)}
                data-player-seek-back
                className="lesson-player-hud-btn lesson-player-seek-btn bg-black/55"
                aria-label={ar ? "الرجوع 10 ثوانٍ" : en ? "Rewind 10 seconds" : "Reculer de 10 secondes"}
              >
                <RotateCcw size={15} strokeWidth={2} aria-hidden="true" />
                <span className="lesson-player-seek-num" dir="ltr">10</span>
              </button>
              <button
                type="button"
                onClick={() => seekBy(10)}
                data-player-seek-forward
                className="lesson-player-hud-btn lesson-player-seek-btn bg-black/55"
                aria-label={ar ? "التقديم 10 ثوانٍ" : en ? "Forward 10 seconds" : "Avancer de 10 secondes"}
              >
                <RotateCw size={15} strokeWidth={2} aria-hidden="true" />
                <span className="lesson-player-seek-num" dir="ltr">10</span>
              </button>
              <PlayerSettingsMenu
                locale={locale}
                rate={rate}
                onRateChange={setSpeed}
                hasCaptions={false}
                onMenuOpenChange={(isOpen) => {
                  if (isOpen) bumpInteraction();
                }}
              />
              {stageCtx && (
                <button
                  type="button"
                  onClick={() => void stageCtx.toggleFullscreen()}
                  data-player-fullscreen-toggle
                  className="lesson-player-hud-btn bg-black/55"
                  aria-label={isFullscreen ? (ar ? "الخروج من ملء الشاشة" : en ? "Exit full screen" : "Quitter le plein écran") : ar ? "ملء الشاشة" : en ? "Full screen" : "Plein écran"}
                >
                  {isFullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
                </button>
              )}
              {!isFullscreen && canSkip && (
                <button
                  type="button"
                  data-player-skip-video
                  className="lesson-video-skip"
                  dir={ar ? "rtl" : "ltr"}
                  onClick={() => {
                    sendYoutubeCommand("pauseVideo");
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
          </div>
        )}

        {(() => {
          const canAdvanceTarget = Boolean(
            stageCtx ? stageCtx.nextStageAfterVideo || effectiveNextHref : effectiveNextHref,
          );
          const isVideoStageActive = !stageCtx || stageCtx.activeStage === "video";
          const videoOverlayMode = videoEndedOpen
            ? ("ended" as const)
            : isVideoStageActive && localNearEnd && !upNextDismissed && canAdvanceTarget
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
              countdownDisabled={videoOverlayMode === "ended" || upNextCountdownCancelled}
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
      </div>

      {!stageCtx && (
        <div className="lesson-player-meta">
          <div>
            <strong>{title}</strong>
            <small>{ar ? "معاينة يوتيوب" : en ? "YouTube preview" : "Aperçu YouTube"}</small>
          </div>
        </div>
      )}
    </div>
  );
}
