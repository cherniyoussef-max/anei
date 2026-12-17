"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import confetti from "canvas-confetti";
import {
  Play,
  Pause,
  Maximize,
  Minimize,
  ArrowRight,
  Award,
  X,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  FastForward,
  CheckCircle2,
  BookOpen,
  Keyboard,
  ListOrdered,
  Subtitles,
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
  triggerHapticTick,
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
import type { Locale } from "@/types";
import type { LearnerCheckpoint } from "@/server/services/video-checkpoints";

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export type PlayerChapter = {
  id: string;
  titleFr: string;
  titleAr: string;
  startSeconds: number;
  position: number;
};

type Props = {
  lessonId: string;
  videoUrl: string;
  title: string;
  initialSeconds: number;
  initialWatchedSeconds?: number;
  initiallyCompleted: boolean;
  locale: Locale;
  checkpoints?: LearnerCheckpoint[];
  chapters?: PlayerChapter[];
  nextLessonHref?: string;
  nextLessonTitle?: string;
  previousLessonHref?: string;
  assessmentHref?: string;
  hideMetaBar?: boolean;
  transcript?: { language: string; cues: TranscriptCue[] } | null;
  practiceHref?: string;
  onVideoEnded?: () => void;
  onSkipVideo?: () => void;
};

export function VideoLessonPlayer({
  lessonId,
  videoUrl,
  title,
  initialSeconds,
  initialWatchedSeconds,
  initiallyCompleted,
  locale,
  checkpoints = [],
  chapters = [],
  nextLessonHref,
  nextLessonTitle,
  previousLessonHref,
  assessmentHref,
  hideMetaBar = false,
  transcript,
  practiceHref,
  onVideoEnded,
  onSkipVideo,
}: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const controls = useLessonVideoControls(video, transcript);
  const stageCtx = useLessonStageOptional();
  const telemetry = useRef(new LessonPlaybackTelemetry(lessonId));
  const container = useRef<HTMLDivElement>(null);
  const hudTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";

  const [completed, setCompleted] = useState(initiallyCompleted);
  const completedRef = useRef(initiallyCompleted);
  const courseCelebratedRef = useRef(false);
  const [acceptedWatchedSeconds, setAcceptedWatchedSeconds] = useState(initialWatchedSeconds ?? 0);
  const [saving, setSaving] = useState(false);
  const [showChaptersMenu, setShowChaptersMenu] = useState(false);
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [localFullscreen, setLocalFullscreen] = useState(false);
  const [localVideoEnded, setLocalVideoEnded] = useState(false);
  const [resumedAtSeconds, setResumedAtSeconds] = useState<number | null>(null);
  const [localNearEnd, setLocalNearEnd] = useState(false);
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const [upNextCountdownCancelled, setUpNextCountdownCancelled] = useState(false);
  const [localInteractionTick, setLocalInteractionTick] = useState(0);
  const [hudVisible, setHudVisible] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [tapForSoundHint, setTapForSoundHint] = useState(false);
  const [showDoubleTapHint, setShowDoubleTapHint] = useState(false);
  const [activeTimelineMark, setActiveTimelineMark] = useState<{
    id: string;
    title: string;
    time: number;
    pct: number;
  } | null>(null);
  const autoplayAttemptedRef = useRef(false);
  const doubleTapHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasOverlayHiddenOnDownRef = useRef(false);
  const [playbackError, setPlaybackError] = useState(false);
  const [progressError, setProgressError] = useState(false);
  const [progressErrorInfo, setProgressErrorInfo] = useState<TelemetryErrorInfo | null>(null);
  const [checkpointError, setCheckpointError] = useState(false);
  const [checkpointState, setCheckpointState] = useState(checkpoints);
  const [quizSelected, setQuizSelected] = useState<string | null>(null);
  const [reflectionText, setReflectionText] = useState("");
  const [responding, setResponding] = useState(false);
  const [postVideo, setPostVideo] = useState<{
    started: boolean;
    queue: LearnerCheckpoint[];
    index: number;
    score: number;
    total: number;
    done: boolean;
  }>({ started: false, queue: [], index: 0, score: 0, total: 0, done: false });
  const [courseComplete, setCourseComplete] = useState<{ certificateCode: string | null } | null>(null);

  const currentRate = controls.rate;
  const isFullscreen = stageCtx ? stageCtx.isFullscreen : localFullscreen;
  const videoEndedOpen = stageCtx ? stageCtx.videoEndedOpen : localVideoEnded;
  const reportVideoPlaying = stageCtx?.reportVideoPlaying;
  const reportVideoPlayingRef = useRef(reportVideoPlaying);
  useEffect(() => {
    reportVideoPlayingRef.current = reportVideoPlaying;
  }, [reportVideoPlaying]);
  const setVideoOverlayLock = stageCtx?.setVideoOverlayLock;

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
    setVideoOverlayLock?.("chapters", showChaptersMenu);
    return () => setVideoOverlayLock?.("chapters", false);
  }, [setVideoOverlayLock, showChaptersMenu]);

  useEffect(() => {
    setVideoOverlayLock?.("shortcuts", showShortcutsHelp);
    return () => setVideoOverlayLock?.("shortcuts", false);
  }, [setVideoOverlayLock, showShortcutsHelp]);

  useEffect(() => {
    setVideoOverlayLock?.("post-video", postVideo.started);
    return () => setVideoOverlayLock?.("post-video", false);
  }, [postVideo.started, setVideoOverlayLock]);

  useEffect(() => {
    setVideoOverlayLock?.("timeline-mark", Boolean(activeTimelineMark));
    return () => setVideoOverlayLock?.("timeline-mark", false);
  }, [activeTimelineMark, setVideoOverlayLock]);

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

  const applyServerSnapshot = useCallback(
    (result: ServerProgressSnapshot) => {
      setAcceptedWatchedSeconds(Math.floor(result.acceptedBudgetMs / 1000));
      if (result.lessonCompleted && !completedRef.current) {
        completedRef.current = true;
        setCompleted(true);
        router.refresh();
      }
      if (result.courseCompleted && !courseCelebratedRef.current) {
        courseCelebratedRef.current = true;
        setCourseComplete({ certificateCode: result.certificateCode ?? null });
        confetti({ particleCount: 200, spread: 100, origin: { y: 0.5 } });
      }
    },
    [router]
  );

  useEffect(() => {
    const sync = telemetry.current;
    sync.revive();
    sync.setUpdateListener((state) => {
      setSaving(state.saving);
      setProgressError(state.error);
      setProgressErrorInfo(state.errorInfo);
      if (state.snapshot) {
        applyServerSnapshot(state.snapshot);
      }
    });
    return () => {
      sync.setUpdateListener(undefined);
      sync.dispose();
    };
  }, [applyServerSnapshot]);

  // Apply server-confirmed progress state (retaining failed saves for automatic retry)
  const applyProgressRequest = useCallback(
    async (request: Promise<ServerProgressSnapshot | null> | null): Promise<ServerProgressSnapshot | null> => {
      if (!request) return null;
      try {
        const result = await request;
        if (result) {
          applyServerSnapshot(result);
        }
        return result;
      } catch {
        return null;
      }
    },
    [applyServerSnapshot]
  );

  const togglePlay = useCallback(() => {
    if (!video.current) return;
    bumpInteraction();
    if (video.current.paused) {
      dismissEndOverlay();
      void video.current.play().catch(() => setPlaybackError(true));
    } else {
      video.current.pause();
    }
  }, [bumpInteraction, dismissEndOverlay]);

  const toggleFullscreen = useCallback(() => {
    bumpInteraction();
    if (stageCtx) {
      void stageCtx.toggleFullscreen();
      return;
    }
    if (!container.current?.requestFullscreen) {
      (video.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null)?.webkitEnterFullscreen?.();
      return;
    }
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void container.current.requestFullscreen();
    }
  }, [bumpInteraction, stageCtx]);

  const toggleMute = useCallback(() => {
    if (!video.current) return;
    bumpInteraction();
    video.current.muted = !video.current.muted;
    setIsMuted(video.current.muted);
    if (!video.current.muted) {
      setTapForSoundHint(false);
    }
  }, [bumpInteraction]);

  const skipTime = useCallback(
    (deltaSeconds: number) => {
      if (!video.current) return;
      bumpInteraction();
      dismissEndOverlay();
      setResumedAtSeconds(null);
      if (!completed) void applyProgressRequest(telemetry.current.beginSeek());
      const target = Math.max(0, Math.min(duration || Infinity, video.current.currentTime + deltaSeconds));
      video.current.currentTime = target;
      setCurrentTime(target);
      if (!isFullscreen || !stageCtx?.videoOverlayHidden) {
        stageCtx?.wakeVideoOverlay();
      }
    },
    [applyProgressRequest, bumpInteraction, completed, dismissEndOverlay, duration, isFullscreen, stageCtx]
  );

  const doubleTap = useDoubleTapSeek({
    enabled: !postVideo.started && !videoEndedOpen,
    onSeekDelta: (delta) => skipTime(delta),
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

  const currentChapter = chapters.length
    ? [...chapters]
        .sort((a, b) => b.startSeconds - a.startSeconds)
        .find((ch) => currentTime >= ch.startSeconds) || chapters[0]
    : null;

  const currentChapterLabel = currentChapter ? (ar ? currentChapter.titleAr : currentChapter.titleFr) : null;
  const setStageChapterTitle = stageCtx?.setCurrentChapterTitle;

  useEffect(() => {
    setStageChapterTitle?.(currentChapterLabel);
  }, [currentChapterLabel, setStageChapterTitle]);

  useEffect(() => {
    const handleSeekEvent = (event: Event) => {
      const customEvent = event as CustomEvent<{ seconds: number }>;
      if (typeof customEvent.detail?.seconds === "number" && video.current) {
        dismissEndOverlay();
        setResumedAtSeconds(null);
        if (!completed) void applyProgressRequest(telemetry.current.beginSeek());
        const target = Math.max(0, Math.min(duration || Infinity, customEvent.detail.seconds));
        video.current.currentTime = target;
        setCurrentTime(target);
        if (video.current.paused) {
          void video.current.play().catch(() => {});
        }
      }
    };
    window.addEventListener("anei:seek-video", handleSeekEvent);
    return () => window.removeEventListener("anei:seek-video", handleSeekEvent);
  }, [applyProgressRequest, completed, dismissEndOverlay, duration]);

  const restoredInitial = useRef(false);
  const suppressInitialNearEndRef = useRef(false);

  const toggleCaptionsRef = useRef(controls.toggleCaptions);
  useEffect(() => { toggleCaptionsRef.current = controls.toggleCaptions; }, [controls.toggleCaptions]);

  const prepareCaptionsRef = useRef(controls.prepareCaptions);
  useEffect(() => { prepareCaptionsRef.current = controls.prepareCaptions; }, [controls.prepareCaptions]);

  useEffect(() => {
    const media = video.current;
    if (!media) return;
    let clearTimer: ReturnType<typeof setTimeout> | null = null;
    const applyInitialRestore = () => {
      const mediaDuration = Number.isFinite(media.duration) ? media.duration : 0;
      if (mediaDuration <= 0 || media.readyState < 1) return;
      setDuration(mediaDuration);
      prepareCaptionsRef.current(media);
      if (!restoredInitial.current) {
        restoredInitial.current = true;
        if (initialSeconds > 0 && initialSeconds < mediaDuration - 0.5) {
          telemetry.current.suppressInitialRestoreSeek();
          suppressInitialNearEndRef.current = true;
          media.currentTime = initialSeconds;
          setCurrentTime(initialSeconds);
          setResumedAtSeconds(Math.floor(initialSeconds));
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
    applyInitialRestore();
    media.addEventListener("loadedmetadata", applyInitialRestore);
    return () => {
      media.removeEventListener("loadedmetadata", applyInitialRestore);
      if (clearTimer) clearTimeout(clearTimer);
    };
  }, [initialSeconds]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (stageCtx && stageCtx.activeStage !== "video") return;
      const activeEl = document.activeElement;
      if (!stageCtx && (!activeEl || !container.current?.contains(activeEl))) return;
      if (isEditableKeyboardTarget(e.target) || isEditableKeyboardTarget(activeEl)) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;

      if (!stageCtx && e.shiftKey && (e.key.toLowerCase() === "n" || e.key.toLowerCase() === "p")) {
        const href = e.key.toLowerCase() === "n" ? nextLessonHref : previousLessonHref;
        if (href) { e.preventDefault(); router.push(href); }
        return;
      }

      if (e.key === " " || e.key === "k" || e.key === "K") {
        if (e.key === " " && isInteractiveControlTarget(e.target) && e.target !== container.current && e.target !== video.current) {
          return;
        }
        e.preventDefault();
        togglePlay();
      } else if (e.key === "j" || e.key === "J" || e.key === "ArrowLeft") {
        if (
          e.key === "ArrowLeft" &&
          activeEl instanceof HTMLElement &&
          activeEl.closest('[role="tab"], [role="slider"], [data-player-settings-sheet]')
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        skipTime(-10);
      } else if (e.key === "l" || e.key === "L" || e.key === "ArrowRight") {
        if (
          e.key === "ArrowRight" &&
          activeEl instanceof HTMLElement &&
          activeEl.closest('[role="tab"], [role="slider"], [data-player-settings-sheet]')
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        skipTime(10);
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        toggleMute();
      } else if (!stageCtx && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        toggleCaptionsRef.current();
      } else if (!e.shiftKey && (e.key === "n" || e.key === "N")) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("anei:add-note-shortcut"));
      } else if (e.key === "?" || (e.shiftKey && e.key === "/")) {
        e.preventDefault();
        setShowShortcutsHelp((prev) => !prev);
      } else if (e.key === "Escape") {
        setShowShortcutsHelp(false);
        setShowChaptersMenu(false);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [nextLessonHref, previousLessonHref, router, skipTime, stageCtx, toggleFullscreen, toggleMute, togglePlay]);

  function onSeekBarClick(event: React.MouseEvent<HTMLDivElement>) {
    if (!video.current || !duration) return;
    bumpInteraction();
    dismissEndOverlay();
    setResumedAtSeconds(null);
    if (!completed) void applyProgressRequest(telemetry.current.beginSeek());
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const target = fraction * duration;
    video.current.currentTime = target;
    setCurrentTime(target);
    const near = isVideoNearEnd(target, duration);
    setLocalNearEnd(near);
    stageCtx?.reportVideoProgress(target, duration);
    if (!near) {
      setUpNextDismissed(false);
      setUpNextCountdownCancelled(false);
    }
  }

  function onTimeUpdate() {
    if (!video.current) return;
    const now = video.current.currentTime;
    const total = Number.isFinite(video.current.duration) && video.current.duration > 0 ? video.current.duration : duration;
    setCurrentTime(now);
    const rawNear = isVideoNearEnd(now, total);
    if (!video.current.paused || !rawNear || Math.abs(now - initialSeconds) > 0.35) {
      suppressInitialNearEndRef.current = false;
    }
    const near = rawNear && !suppressInitialNearEndRef.current;
    setLocalNearEnd(near);
    stageCtx?.reportVideoProgress(now, total);
    if (!near) {
      setUpNextDismissed(false);
      setUpNextCountdownCancelled(false);
    }
    window.dispatchEvent(new CustomEvent("anei:video-time-update", { detail: { currentTime: now, time: now } }));
    if (!completed) {
      const req = telemetry.current.onTimeUpdate(now, video.current.seeking, 15);
      if (req) void applyProgressRequest(req);
    }
  }

  function skipVideo() {
    video.current?.pause();
    dismissEndOverlay();
    onSkipVideo?.();
    if (stageCtx && (stageCtx.hasRecall || stageCtx.hasPractice)) {
      stageCtx.skipVideoToNextStage();
      return;
    }
    if (practiceHref) {
      const practice = document.getElementById(practiceHref.slice(1));
      practice?.focus();
      practice?.scrollIntoView({ block: "start" });
    } else if (effectiveNextHref) {
      router.push(effectiveNextHref);
    }
  }

  function replayVideo() {
    dismissEndOverlay();
    setResumedAtSeconds(null);
    setLocalNearEnd(false);
    setUpNextDismissed(false);
    setUpNextCountdownCancelled(false);
    stageCtx?.reportVideoProgress(0, duration);
    setPostVideo((prev) => ({ ...prev, started: false }));
    if (video.current) {
      if (!completed) void applyProgressRequest(telemetry.current.beginSeek());
      video.current.currentTime = 0;
      setCurrentTime(0);
      void video.current.play().catch(() => setPlaybackError(true));
    }
  }

  // When video reaches end naturally: save telemetry, preserve post-video quiz, celebrate ONLY on server confirmation
  async function onEnded() {
    setIsPlaying(false);
    setLocalNearEnd(true);
    stageCtx?.reportVideoPlaying(false);
    stageCtx?.reportVideoProgress(duration, duration);
    setResumedAtSeconds(null);
    onVideoEnded?.();
    if (checkpointState.length > 0) {
      setPostVideo({
        started: true,
        queue: checkpointState,
        index: 0,
        score: 0,
        total: checkpointState.filter((cp) => cp.kind === "QUIZ").length,
        done: false,
      });
    } else if (stageCtx) {
      stageCtx.notifyVideoEnded();
    } else if (effectiveNextHref) {
      setLocalVideoEnded(true);
    }
    const saved = !completed
      ? await applyProgressRequest(telemetry.current.onEnded(video.current?.currentTime ?? duration ?? 0))
      : null;
    if (checkpointState.length === 0 && saved?.lessonCompleted) {
      confetti({ particleCount: 140, spread: 75, origin: { y: 0.6 } });
    }
  }

  // Post-video quiz response
  async function respondToPostVideo(payload: { selectedOptionId?: string; responseText?: string }) {
    const current = postVideo.queue[postVideo.index];
    if (!current || responding) return;
    setResponding(true);
    setCheckpointError(false);
    const response = await fetch(`/api/lessons/${lessonId}/checkpoints/${current.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => null);
    const body = response?.ok
      ? ((await response.json().catch(() => null)) as { correct?: boolean | null } | null)
      : null;
    setResponding(false);
    if (!response?.ok || !body) { setCheckpointError(true); return; }

    triggerHapticTick();
    const delta = current.kind === "QUIZ" && body?.correct ? 1 : 0;
    const nextIndex = postVideo.index + 1;

    setCheckpointState((prev) =>
      prev.map((cp) => (cp.id === current.id ? { ...cp, answered: true, correct: body?.correct ?? null } : cp))
    );

    if (nextIndex >= postVideo.queue.length) {
      setPostVideo((state) => ({ ...state, score: state.score + delta, done: true }));
      const saved = !completed
        ? await applyProgressRequest(telemetry.current.onCompleteAction(video.current?.currentTime ?? duration ?? 0))
        : null;
      if (saved?.lessonCompleted) {
        confetti({ particleCount: 160, spread: 85, origin: { y: 0.55 } });
      }
    } else {
      setPostVideo((state) => ({ ...state, index: nextIndex, score: state.score + delta }));
    }
    setQuizSelected(null);
    setReflectionText("");
  }

  useEffect(() => {
    if (stageCtx) return;
    function onFullscreenChange() {
      setLocalFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, [stageCtx]);

  function onContainerMouseMove() {
    if (stageCtx) {
      if (stageCtx.fsIntroActive) return;
      stageCtx.wakeVideoOverlay();
      return;
    }
    setHudVisible(true);
    if (hudTimer.current) clearTimeout(hudTimer.current);
    hudTimer.current = setTimeout(() => {
      if (isPlaying) setHudVisible(false);
    }, 3000);
  }

  const hudHidden = stageCtx
    ? stageCtx.videoOverlayHidden
    : isFullscreen && !hudVisible && isPlaying && !videoEndedOpen;
  const effectiveNextHref = nextLessonHref || assessmentHref;
  const canSkip = Boolean(stageCtx?.hasRecall || stageCtx?.hasPractice || practiceHref || nextLessonHref || assessmentHref);

  const upNextTitle = stageCtx?.nextStageAfterVideo === "recall"
    ? ar
      ? "البطاقات"
      : en
        ? "Flashcards"
        : "Cartes"
    : stageCtx?.nextStageAfterVideo === "quiz"
      ? ar
        ? "الاختبار"
        : en
          ? "Quiz"
          : "Quiz"
      : nextLessonTitle
        ? `${ar ? "الدرس التالي:" : en ? "Next lesson:" : "Leçon suivante :"} ${nextLessonTitle}`
        : ar
          ? "التقييم النهائي"
          : en
            ? "Final assessment"
            : "Évaluation finale";

  const showNextLessonPreviewOnEnd = !stageCtx?.nextStageAfterVideo && Boolean(nextLessonHref);

  return (
    <div className="lesson-player">
      <div
        ref={container}
        tabIndex={0}
        role="group"
        aria-label={title}
        dir="ltr"
        onMouseMove={onContainerMouseMove}
        onMouseLeave={() => {
          if (!stageCtx && isPlaying) setHudVisible(false);
          setActiveTimelineMark(null);
        }}
        className="lesson-video-stage relative overflow-hidden bg-black"
      >
        <video
          ref={video}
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
          className="lesson-video-media aspect-video w-full cursor-pointer touch-pan-y"
          aria-label={title}
          playsInline
          preload="metadata"
          onError={() => setPlaybackError(true)}
          onLoadedMetadata={() => {
            if (!video.current) return;
            const mediaDuration = Number.isFinite(video.current.duration) ? video.current.duration : 0;
            if (mediaDuration > 0) setDuration(mediaDuration);
            controls.prepareCaptions(video.current);
          }}
          onTimeUpdate={onTimeUpdate}
          onPlay={() => {
            setIsPlaying(true);
            suppressInitialNearEndRef.current = false;
            stageCtx?.reportVideoPlaying(true);
            maybeShowDoubleTapHint();
            setPlaybackError(false);
            dismissEndOverlay();
            if (!completed && video.current) {
              void applyProgressRequest(telemetry.current.onPlay(video.current.currentTime));
            }
          }}
          onSeeking={() => {
            dismissEndOverlay();
            if (!completed) {
              void applyProgressRequest(telemetry.current.onSeeking());
            }
          }}
          onSeeked={() => {
            if (!video.current || completed) return;
            void applyProgressRequest(telemetry.current.onSeeked(video.current.currentTime, video.current.paused));
          }}
          onPause={() => {
            setIsPlaying(false);
            stageCtx?.reportVideoPlaying(false);
            if (video.current && !video.current.ended) {
              setUpNextCountdownCancelled(true);
              bumpInteraction();
              dismissEndOverlay();
              if (!completed) {
                void applyProgressRequest(telemetry.current.onPause(video.current.currentTime, video.current.ended));
              }
            }
          }}
          onEnded={() => void onEnded()}
        >
          <source src={videoUrl} />
          {ar
            ? "المتصفح لا يدعم تشغيل الفيديو."
            : en
            ? "Your browser does not support video playback."
            : "Votre navigateur ne prend pas en charge la vidéo."}
        </video>

        {/* Double-tap ±10 s ripple (unmirrored physical sides) */}
        <PlayerDoubleTapRipple ripple={doubleTap.ripple} />

        {/* One-time touch double-tap onboarding hint */}
        {showDoubleTapHint && !postVideo.started && !videoEndedOpen ? (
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
        ) : null}

        {/* Fullscreen center controls: -10s / play-pause / +10s (hidden when controls hidden) */}
        {isFullscreen && stageCtx ? (
          !postVideo.started && !videoEndedOpen && !stageCtx.fsIntroActive ? (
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
                onClick={() => skipTime(-10)}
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
                onClick={() => skipTime(10)}
                aria-label={ar ? "التقديم 10 ثوانٍ" : en ? "Forward 10 seconds" : "Avancer de 10 secondes"}
              >
                <RotateCw size={26} strokeWidth={1.85} aria-hidden="true" />
                <span className="lesson-video-center-num" dir="ltr">10</span>
              </button>
            </div>
          ) : null
        ) : !isPlaying && !postVideo.started && !videoEndedOpen ? (
          /* Normal view: big play button when paused (do not mirror Play icon) */
          <button
            type="button"
            onClick={togglePlay}
            className="absolute inset-0 m-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#082D55]/85 text-[#F6F1E7] shadow-xl backdrop-blur-xs transition hover:scale-105 hover:bg-[#082D55]"
            aria-label={ar ? "تشغيل الفيديو" : en ? "Play video" : "Lire la vidéo"}
          >
            <Play size={28} className="translate-x-0.5" fill="currentColor" />
          </button>
        ) : null}

        {/* Top Control Bar (4s Resume Toast outside/inside; Skip & Completed badge outside fullscreen only) */}
        {!postVideo.started && !videoEndedOpen && !(isFullscreen && stageCtx?.fsIntroActive) ? (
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
                    if (video.current) {
                      video.current.muted = false;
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
              {resumedAtSeconds !== null ? (
                <div className="lesson-resume-pill" data-testid="video-resume-pill" role="status">
                  <span>
                    {ar
                      ? "استئناف من "
                      : en
                        ? "Resume at "
                        : "Reprendre à "}
                    <span dir="ltr">{formatTime(resumedAtSeconds)}</span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={replayVideo}
                    className="lesson-resume-start-over"
                  >
                    {ar ? "من البداية" : en ? "From the start" : "Depuis le début"}
                  </button>
                </div>
              ) : !isFullscreen && completed ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-950/80 px-3 py-1 text-xs font-semibold text-emerald-300 backdrop-blur-md">
                  <CheckCircle2 size={13} />
                  <span>{ar ? "تم إكمال الدرس" : en ? "Completed" : "Leçon terminée"}</span>
                </span>
              ) : null}
            </div>

            {controls.holding && <span className="lesson-hold-rate" aria-hidden="true" dir="ltr">1.5×</span>}
            {!isFullscreen && canSkip && (
              <button
                type="button"
                data-player-skip-video
                onClick={skipVideo}
                className="lesson-video-skip"
              >
                <FastForward size={15} className="rtl:-scale-x-100" aria-hidden="true" />
                <span>{ar ? "تجاوز الفيديو" : en ? "Skip video" : "Passer la vidéo"}</span>
              </button>
            )}
          </div>
        ) : null}

        {/* HUD Video Controls Bar (timeline stays LTR even in Arabic) */}
        {!postVideo.started && !videoEndedOpen && !(isFullscreen && stageCtx?.fsIntroActive) ? (
          <div
            dir="ltr"
            aria-hidden={hudHidden}
            className={`lesson-video-hud absolute inset-x-0 bottom-0 flex flex-col gap-1.5 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3 pb-2.5 pt-7 transition-opacity duration-200 ${
              hudHidden ? "pointer-events-none opacity-0" : "opacity-100"
            }`}
          >
            {/* Seek Bar (Unrestricted, always LTR) */}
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
                  skipTime(event.key === "ArrowLeft" ? -10 : 10);
                }
              }}
              aria-valuemin={0}
              aria-valuemax={duration || 0}
              aria-valuenow={currentTime}
              aria-label={ar ? "شريط التقدم" : en ? "Progress bar" : "Barre de progression"}
            >
              {activeTimelineMark && (
                <div
                  dir={ar ? "rtl" : "ltr"}
                  className="lesson-timeline-tooltip"
                  data-testid="video-timeline-tooltip"
                  style={{ left: `${Math.max(10, Math.min(90, activeTimelineMark.pct))}%` }}
                >
                  <span className="lesson-timeline-tooltip-title">{activeTimelineMark.title}</span>
                  <span className="lesson-timeline-tooltip-time" dir="ltr">
                    {formatTime(activeTimelineMark.time)}
                  </span>
                </div>
              )}

              <div className="relative h-1.5 w-full rounded-full bg-white/30 transition-all group-hover:h-2">
                <div
                  data-testid="video-timeline-fill"
                  className="h-full rounded-full bg-[#C9913F]"
                  style={{ width: duration ? `${Math.min(100, (currentTime / duration) * 100)}%` : "0%" }}
                />
                {/* Timeline Question / Checkpoint Markers */}
                {duration
                  ? checkpointState.map((cp) => {
                      const pct = Math.min(100, (Math.min(cp.triggerSeconds, duration) / duration) * 100);
                      const cpTitle = ar ? cp.promptAr : cp.promptFr;
                      return (
                        <button
                          key={cp.id}
                          type="button"
                          data-testid="video-timeline-checkpoint"
                          aria-label={`${cpTitle} (${formatTime(cp.triggerSeconds)})`}
                          title={cpTitle}
                          onMouseEnter={() =>
                            setActiveTimelineMark({ id: cp.id, title: cpTitle, time: cp.triggerSeconds, pct })
                          }
                          onMouseLeave={() => setActiveTimelineMark((curr) => (curr?.id === cp.id ? null : curr))}
                          onFocus={() =>
                            setActiveTimelineMark({ id: cp.id, title: cpTitle, time: cp.triggerSeconds, pct })
                          }
                          onBlur={() => setActiveTimelineMark((curr) => (curr?.id === cp.id ? null : curr))}
                          onClick={(event) => {
                            event.stopPropagation();
                            setActiveTimelineMark({ id: cp.id, title: cpTitle, time: cp.triggerSeconds, pct });
                            if (video.current) {
                              if (!completed) void applyProgressRequest(telemetry.current.beginSeek());
                              video.current.currentTime = Math.min(duration, cp.triggerSeconds);
                              setCurrentTime(Math.min(duration, cp.triggerSeconds));
                            }
                          }}
                          className={`lesson-timeline-marker lesson-timeline-checkpoint ${
                            cp.answered ? "is-answered" : ""
                          }`}
                          style={{ left: `${pct}%` }}
                        />
                      );
                    })
                  : null}

                {/* Timeline Chapter Ticks */}
                {duration && chapters.length
                  ? chapters.map((ch, idx) => {
                      const pct = Math.min(100, (Math.min(ch.startSeconds, duration) / duration) * 100);
                      const chTitle = ar ? ch.titleAr : ch.titleFr;
                      const formattedTime = formatTime(ch.startSeconds);
                      const chapterMarkAriaLabel = ar
                        ? `الانتقال إلى الفصل ${idx + 1} · ${formattedTime}`
                        : en
                          ? `Jump to chapter ${idx + 1} · ${formattedTime}`
                          : `Aller au chapitre ${idx + 1} · ${formattedTime}`;
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          data-testid="video-timeline-chapter"
                          aria-label={chapterMarkAriaLabel}
                          title={`${chTitle} (${formattedTime})`}
                          onMouseEnter={() =>
                            setActiveTimelineMark({ id: ch.id, title: chTitle, time: ch.startSeconds, pct })
                          }
                          onMouseLeave={() => setActiveTimelineMark((curr) => (curr?.id === ch.id ? null : curr))}
                          onFocus={() =>
                            setActiveTimelineMark({ id: ch.id, title: chTitle, time: ch.startSeconds, pct })
                          }
                          onBlur={() => setActiveTimelineMark((curr) => (curr?.id === ch.id ? null : curr))}
                          onClick={(event) => {
                            event.stopPropagation();
                            setActiveTimelineMark({ id: ch.id, title: chTitle, time: ch.startSeconds, pct });
                            if (video.current) {
                              if (!completed) void applyProgressRequest(telemetry.current.beginSeek());
                              const target = Math.min(duration, ch.startSeconds);
                              video.current.currentTime = target;
                              setCurrentTime(target);
                            }
                          }}
                          className="lesson-timeline-marker lesson-timeline-chapter"
                          style={{ left: `${pct}%` }}
                        />
                      );
                    })
                  : null}
              </div>
            </div>

            {/* Bottom Row Controls */}
            <div className="flex items-center justify-between gap-1 sm:gap-2 text-white">
              {/* Left group (play, -10s, +10s, mute, time, chapters) */}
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
                  onClick={() => skipTime(-10)}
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
                  onClick={() => skipTime(10)}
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
                  title={isMuted ? (ar ? "تشغيل الصوت" : en ? "Unmute" : "Activer le son") : ar ? "كتم الصوت" : en ? "Mute" : "Couper le son"}
                  aria-label={isMuted ? (ar ? "تشغيل الصوت" : en ? "Unmute" : "Activer le son") : ar ? "كتم الصوت" : en ? "Mute" : "Couper le son"}
                >
                  {isMuted ? <VolumeX size={17} /> : <Volume2 size={17} />}
                </button>

                <span className="text-[11px] sm:text-xs font-mono text-white/90 whitespace-nowrap flex-none" dir="ltr">
                  {formatTime(currentTime)} / {formatTime(duration)}
                </span>

                {chapters.length > 0 ? (
                  <div className="relative min-w-0 shrink" dir={ar ? "rtl" : "ltr"}>
                    <button
                      type="button"
                      onClick={() => {
                        bumpInteraction();
                        setShowChaptersMenu((prev) => !prev);
                      }}
                      className={`${
                        isFullscreen ? "inline-flex" : "hidden md:inline-flex"
                      } min-h-11 max-w-full items-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1 text-xs font-semibold text-white/90 hover:bg-white/20 transition-colors`}
                      title={ar ? "فصول الدرس" : en ? "Lesson chapters" : "Chapitres de la leçon"}
                      aria-label={ar ? "فصول الدرس" : en ? "Lesson chapters" : "Chapitres de la leçon"}
                      aria-expanded={showChaptersMenu}
                    >
                      <ListOrdered size={13} className="text-[#C9913F] flex-none" />
                      <span className="max-w-[120px] truncate">
                        {currentChapter ? (ar ? currentChapter.titleAr : currentChapter.titleFr) : (ar ? "الفصول" : en ? "Chapters" : "Chapitres")}
                      </span>
                    </button>

                    {showChaptersMenu && (
                      <div
                        data-player-chapters-menu
                        className="absolute bottom-full start-0 mb-2 w-64 rounded-xl border border-white/20 bg-[#082D55]/95 p-2 text-white shadow-xl backdrop-blur-md z-30 space-y-1"
                      >
                        <div className="flex items-center justify-between border-b border-white/10 px-2 pb-1.5 text-[11px] font-bold text-white/70">
                          <span>{ar ? "فصول الدرس" : en ? "Chapters" : "Chapitres"}</span>
                          <button
                            type="button"
                            onClick={() => setShowChaptersMenu(false)}
                            className="hover:text-white"
                            aria-label={ar ? "إغلاق" : en ? "Close" : "Fermer"}
                          >
                            <X size={12} />
                          </button>
                        </div>
                        <div className="max-h-48 overflow-y-auto space-y-0.5 scrollbar-thin">
                          {chapters.map((ch) => {
                            const isChActive = currentChapter?.id === ch.id;
                            return (
                              <button
                                key={ch.id}
                                type="button"
                                onClick={() => {
                                  bumpInteraction();
                                  if (video.current) {
                                    video.current.currentTime = ch.startSeconds;
                                    setCurrentTime(ch.startSeconds);
                                  }
                                  setShowChaptersMenu(false);
                                }}
                                className={`w-full flex items-center justify-between gap-2 p-1.5 rounded-lg text-start text-xs transition-colors ${
                                  isChActive ? "bg-[#C9913F] text-white font-bold" : "hover:bg-white/10 text-white/80"
                                }`}
                              >
                                <span className="truncate">{ar ? ch.titleAr : ch.titleFr}</span>
                                <span className="font-mono text-[10px] opacity-80" dir="ltr">
                                  {formatTime(ch.startSeconds)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>

              {/* Right group: Captions + Settings (speed, captions, autoplay next, shortcuts) + Fullscreen */}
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
                  rate={currentRate}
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
                  onOpenShortcuts={() => {
                    bumpInteraction();
                    setShowShortcutsHelp(true);
                  }}
                />

                <button
                  type="button"
                  onClick={toggleFullscreen}
                  data-player-fullscreen-toggle
                  className="lesson-player-hud-btn"
                  aria-label={
                    isFullscreen
                      ? ar
                        ? "الخروج من ملء الشاشة"
                        : en
                          ? "Exit full screen"
                          : "Quitter le plein écran"
                      : ar
                        ? "ملء الشاشة"
                        : en
                          ? "Full screen"
                          : "Plein écran"
                  }
                >
                  {isFullscreen ? <Minimize size={17} strokeWidth={2} /> : <Maximize size={17} strokeWidth={2} />}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* In-player auto-advance Up-Next (T-10s) and End Screen */}
        {!postVideo.started && (() => {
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
              completed={completed}
              durationMinutes={showNextLessonPreviewOnEnd ? stageCtx?.nextLessonDurationMinutes : undefined}
              thumbnailUrl={showNextLessonPreviewOnEnd ? stageCtx?.nextLessonThumbnail : undefined}
              interactionTick={interactionTick}
              countdownDisabled={
                videoOverlayMode === "ended" ||
                upNextCountdownCancelled ||
                progressError ||
                (!stageCtx?.nextStageAfterVideo && !completed)
              }
              onCountdownCancelled={() => setUpNextCountdownCancelled(true)}
              onContinue={() => {
                if (stageCtx) {
                  stageCtx.skipVideoToNextStage();
                } else if (effectiveNextHref) {
                  router.push(effectiveNextHref);
                }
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

        {/* Keyboard Shortcuts Modal */}
        {showShortcutsHelp && (
          <div
            dir={ar ? "rtl" : "ltr"}
            className="absolute inset-0 z-40 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-dialog-title"
            onClick={() => setShowShortcutsHelp(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl border border-white/20 bg-[#082D55] p-5 text-white shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-white/15 pb-2.5">
                <div className="flex items-center gap-2">
                  <Keyboard size={18} className="text-[#C9913F]" />
                  <h3 id="shortcuts-dialog-title" className="text-sm font-bold">
                    {ar ? "اختصارات لوحة المفاتيح" : en ? "Keyboard shortcuts" : "Raccourcis clavier"}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowShortcutsHelp(false)}
                  className="text-white/60 hover:text-white"
                  aria-label={ar ? "إغلاق" : en ? "Close" : "Fermer"}
                >
                  <X size={16} />
                </button>
              </div>

              <div className="mt-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between py-1 border-b border-white/10">
                  <span className="text-white/75">{ar ? "تشغيل / إيقاف مؤقت" : en ? "Play / Pause" : "Lecture / Pause"}</span>
                  <kbd className="px-2 py-0.5 bg-white/15 rounded font-mono font-bold text-white" dir="ltr">Space / K</kbd>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-white/10">
                  <span className="text-white/75">{ar ? "تقديم / تأخير 10 ثوانٍ" : en ? "Seek ±10s" : "Avancer / Reculer 10 s"}</span>
                  <kbd className="px-2 py-0.5 bg-white/15 rounded font-mono font-bold text-white" dir="ltr">J / L / ← →</kbd>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-white/10">
                  <span className="text-white/75">{ar ? "الترجمة النصية" : en ? "Captions" : "Sous-titres"}</span>
                  <kbd className="px-2 py-0.5 bg-white/15 rounded font-mono font-bold text-white" dir="ltr">C</kbd>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-white/10">
                  <span className="text-white/75">{ar ? "ملء الشاشة" : en ? "Full screen" : "Plein écran"}</span>
                  <kbd className="px-2 py-0.5 bg-white/15 rounded font-mono font-bold text-white" dir="ltr">F</kbd>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-white/10">
                  <span className="text-white/75">{ar ? "الخطوة التالية" : en ? "Next step" : "Étape suivante"}</span>
                  <kbd className="px-2 py-0.5 bg-white/15 rounded font-mono font-bold text-white" dir="ltr">Shift+N</kbd>
                </div>
                <div className="flex items-center justify-between py-1">
                  <span className="text-white/75">{ar ? "إضافة ملاحظة" : en ? "Add note" : "Ajouter une note"}</span>
                  <kbd className="px-2 py-0.5 bg-white/15 rounded font-mono font-bold text-[#C9913F]" dir="ltr">N</kbd>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

        {/* Post-Video Quiz Panel (Quizzes appear after the video completes) */}
        {postVideo.started ? (
          <PostVideoQuizPanel
            locale={locale}
            lessonCompleted={completed}
            queue={postVideo.queue}
            index={postVideo.index}
            score={postVideo.score}
            total={postVideo.total}
            done={postVideo.done}
            responding={responding}
            quizSelected={quizSelected}
            onQuizSelect={setQuizSelected}
            reflectionText={reflectionText}
            onReflectionChange={setReflectionText}
            onSubmit={(current) =>
              respondToPostVideo(
                current.kind === "QUIZ"
                  ? { selectedOptionId: quizSelected ?? undefined }
                  : { responseText: reflectionText }
              )
            }
            onReplayVideo={replayVideo}
            nextHref={practiceHref || effectiveNextHref}
            hasNextLesson={Boolean(nextLessonHref)}
            practiceHref={practiceHref}
            saveError={checkpointError}
            nextStageLabel={
              stageCtx?.hasRecall
                ? ar
                  ? "الانتقال إلى البطاقات"
                  : en
                    ? "Continue to flashcards"
                    : "Continuer vers les cartes"
                : stageCtx?.hasPractice
                  ? ar
                    ? "الانتقال إلى الاختبار"
                    : en
                      ? "Continue to quiz"
                      : "Passer au quiz"
                  : undefined
            }
            onNextStage={
              stageCtx && (stageCtx.hasRecall || stageCtx.hasPractice)
                ? () => {
                    setPostVideo((prev) => ({ ...prev, started: false }));
                    stageCtx.skipVideoToNextStage();
                  }
                : undefined
            }
          />
        ) : null}

      {playbackError && <p role="alert" className="lesson-playback-message">{ar ? "تعذّر تشغيل الفيديو. أعد تحميل الصفحة للمحاولة." : en ? "The video could not play. Reload the page to retry." : "La vidéo n’a pas pu être lue. Rechargez la page pour réessayer."}</p>}
      {progressError && progressErrorInfo && !progressErrorInfo.retryable ? (
        <div
          role="alert"
          data-testid="progress-non-retryable-alert"
          className="mt-3 flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-950 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="space-y-1">
            <p className="font-semibold">
              {progressErrorInfo.status === 401
                ? ar
                  ? "انتهت صلاحية جلستك وتعذّر حفظ التقدّم."
                  : en
                    ? "Your session expired and progress could not be saved."
                    : "Votre session a expiré et la progression n’a pas pu être enregistrée."
                : ar
                  ? "تعذّر قبول دفعة التقدّم الحالية من الخادم. توقّفت المحاولات التلقائية."
                  : en
                    ? "The server rejected this progress batch. Automatic retries are paused."
                    : "Le serveur a refusé cet envoi de progression. Les nouvelles tentatives automatiques sont en pause."}
            </p>
            <p className="text-xs text-red-800">
              {progressErrorInfo.status === 401
                ? ar
                  ? "أعد تسجيل الدخول ثم اضغط على إعادة المحاولة، أو تجاهل الدفعة المحظورة للمتابعة."
                  : en
                    ? "Sign in again then retry saving, or dismiss the blocked batch to continue."
                    : "Reconnectez-vous puis réessayez la sauvegarde, ou ignorez le lot bloqué pour continuer."
                : ar
                  ? "يمكنك إعادة المحاولة يدوياً أو تجاهل الدفعة المحظورة لمتابعة تسجيل المشاهدة."
                  : en
                    ? "You can retry manually or dismiss this blocked batch to resume progress tracking."
                    : "Vous pouvez réessayer manuellement ou ignorer ce lot bloqué pour reprendre le suivi."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {progressErrorInfo.status === 401 ? (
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
      ) : progressError ? (
        <p role="status" className="lesson-playback-message">
          {ar ? "تعذّر حفظ تقدّمك." : en ? "Progress could not be saved." : "La progression n’a pas pu être enregistrée."}
        </p>
      ) : null}

      {/* Completion Modal */}
      {courseComplete ? (
        <CourseCompletionModal
          locale={locale}
          certificateCode={courseComplete.certificateCode}
          onClose={() => setCourseComplete(null)}
        />
      ) : null}

      {/* Meta Bar below player */}
      {!hideMetaBar ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E7E0D3] bg-[#FCFBF8] p-4">
          <div>
            <h2 className="font-semibold text-[#082D55] text-base">{title}</h2>
            <p className="text-xs text-[#7A7261] mt-0.5">
              {saving
                ? ar
                  ? "جارٍ حفظ التقدم..."
                  : en
                  ? "Saving progress..."
                  : "Enregistrement du parcours..."
                : completed
                ? ar
                  ? "تم إكمال الدرس بنجاح"
                  : en
                  ? "Lesson completed"
                  : "Leçon validée"
                : acceptedWatchedSeconds > 0
                ? ar
                  ? `الوقت المحتسب · ${formatTime(acceptedWatchedSeconds)}`
                  : en
                  ? `Saved watch time · ${formatTime(acceptedWatchedSeconds)}`
                  : `Temps validé · ${formatTime(acceptedWatchedSeconds)}`
                : ar
                ? "يُحفظ التقدم تلقائيًا عند المشاهدة"
                : en
                ? "Progress saves automatically as you watch"
                : "La progression est enregistrée automatiquement"}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {completed ? (
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-800">
                  <CheckCircle2 size={14} className="text-emerald-600" />
                  <span>{ar ? "مكتمل" : "Terminé"}</span>
                </span>

                {checkpointState.length > 0 && !postVideo.started ? (
                  <button
                    type="button"
                    onClick={() =>
                      setPostVideo({
                        started: true,
                        queue: checkpointState,
                        index: 0,
                        score: 0,
                        total: checkpointState.filter((cp) => cp.kind === "QUIZ").length,
                        done: false,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E7E0D3] bg-white px-3 py-1.5 text-xs font-semibold text-[#082D55] shadow-xs hover:border-[#C9913F]"
                  >
                    <BookOpen size={14} className="text-[#C9913F]" />
                    <span>{ar ? "إعادة الاختبار" : "Revoir le quiz"}</span>
                  </button>
                ) : null}

                {effectiveNextHref ? (
                  <Link
                    href={effectiveNextHref}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#C9913F] bg-[#C9913F] px-4 py-1.5 text-xs font-semibold text-[#082D55] shadow-xs hover:bg-[#e2bd7d]"
                  >
                    <span>
                      {nextLessonHref
                        ? ar
                          ? "الدرس التالي"
                          : "Leçon suivante"
                        : ar
                        ? "بدء التقييم النهائي"
                        : "Passer à l'évaluation"}
                    </span>
                    <ArrowRight size={14} className="rtl:-scale-x-100" />
                  </Link>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// Course completion modal
function CourseCompletionModal({
  locale,
  certificateCode,
  onClose,
}: {
  locale: Locale;
  certificateCode: string | null;
  onClose: () => void;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-[#050b18]/90 p-4 text-center backdrop-blur-md"
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={ar ? "إغلاق" : en ? "Close" : "Fermer"}
        className="absolute top-6 end-6 grid h-10 w-10 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
      >
        <X size={18} strokeWidth={1.75} />
      </button>
      <div className="max-w-md">
        <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[#F6F1E7]">
          <Award size={30} strokeWidth={1.75} className="text-[#a9752f]" />
        </span>
        <p className="mt-6 text-3xl font-semibold text-white">
          {ar
            ? "تهانينا! لقد أتممت الدورة بنجاح"
            : en
            ? "Congratulations! Course completed"
            : "Félicitations, formation terminée !"}
        </p>
        <p className="mt-3 text-sm text-white/70">
          {ar
            ? "لقد أكملت جميع دروس هذه الدورة. شهادتك متاحة الآن."
            : en
            ? "You have completed every lesson in this course. Your certificate is now available."
            : "Vous avez terminé toutes les leçons de cette formation. Votre certificat officiel est désormais disponible."}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href={
              certificateCode
                ? `/${locale}/certificats/${certificateCode}`
                : `/${locale}/dashboard/certificats`
            }
            className="inline-flex items-center gap-2 rounded-full border border-white bg-white px-5 py-2.5 text-sm font-semibold text-[#082D55]"
          >
            <Award size={16} strokeWidth={1.75} />
            {ar ? "عرض شهادتي" : en ? "View my certificate" : "Voir mon certificat"}
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-2 rounded-full border border-white/30 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/20"
          >
            {ar ? "متابعة التصفح" : en ? "Keep browsing" : "Continuer"}
          </button>
        </div>
      </div>
    </div>
  );
}

// Post-Video Quiz Panel (Appears after the video completes)
function PostVideoQuizPanel({
  locale,
  lessonCompleted,
  queue,
  index,
  score,
  total,
  done,
  responding,
  quizSelected,
  onQuizSelect,
  reflectionText,
  onReflectionChange,
  onSubmit,
  onReplayVideo,
  nextHref,
  hasNextLesson,
  practiceHref,
  saveError,
  nextStageLabel,
  onNextStage,
}: {
  locale: Locale;
  lessonCompleted: boolean;
  queue: LearnerCheckpoint[];
  index: number;
  score: number;
  total: number;
  done: boolean;
  responding: boolean;
  quizSelected: string | null;
  onQuizSelect: (id: string) => void;
  reflectionText: string;
  onReflectionChange: (value: string) => void;
  onSubmit: (current: LearnerCheckpoint) => void;
  onReplayVideo: () => void;
  nextHref?: string;
  hasNextLesson?: boolean;
  practiceHref?: string;
  saveError: boolean;
  nextStageLabel?: string;
  onNextStage?: () => void;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const current = queue[index];
  const percent = total > 0 ? Math.round((score / total) * 100) : 100;

  if (done) {
    return (
      <div className="lesson-checkpoint-panel grid place-items-center bg-[#0b172a] p-4 text-center sm:p-6">
        <div className="max-w-md rounded-3xl border border-white/10 bg-[#082D55]/90 p-8 text-white shadow-2xl">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#C9913F]/20 text-[#C9913F]">
            <CheckCircle2 size={32} />
          </span>
          <h3 className="mt-4 text-2xl font-bold">
            {lessonCompleted
              ? ar
                ? "أحسنت! أكملت الدرس والاختبار"
                : en
                ? "Well done! Lesson & Quiz complete"
                : "Bravo, leçon et quiz validés !"
              : ar
              ? "انتهى الاختبار — أكمل مشاهدة الفيديو لتأكيد الدرس"
              : en
              ? "Quiz finished — finish watching the video to complete this lesson"
              : "Quiz terminé — terminez le visionnage pour valider la leçon"}
          </h3>
          {total > 0 ? (
            <p className="mt-2 text-base font-semibold text-[#e2bd7d]" dir="ltr">
              {ar ? `النتيجة: ${score}/${total} (${percent}%)` : `Score : ${score}/${total} (${percent}%)`}
            </p>
          ) : null}
          <p className="mt-2 text-xs text-white/70">
            {lessonCompleted
              ? ar
                ? "تم تسجيل إنجازك بنجاح. يمكنك الآن الانتقال للخطوة التالية أو إعادة مشاهدة الفيديو."
                : en
                ? "Your completion is saved. Continue to the next step or replay the video."
                : "Vos acquis sont validés. Vous pouvez passer à l'étape suivante ou revoir la vidéo."
              : ar
              ? "يُعتمد إكمال الدرس بعد بلوغ الحد المطلوب للمشاهدة الفعلية للفيديو."
              : en
              ? "Lesson completion unlocks once required active watch time is verified."
              : "La validation de la leçon nécessite d’avoir visionné la durée requise de la vidéo."}
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            {onNextStage && nextStageLabel ? (
              <button
                type="button"
                onClick={onNextStage}
                className="inline-flex items-center gap-2 rounded-xl border border-[#C9913F] bg-[#C9913F] px-5 py-2.5 text-sm font-semibold text-[#082D55] shadow-lg transition hover:bg-[#e2bd7d]"
              >
                <span>{nextStageLabel}</span>
                <ArrowRight size={16} className="rtl:-scale-x-100" />
              </button>
            ) : nextHref ? (
              <a
                href={nextHref}
                className="inline-flex items-center gap-2 rounded-xl border border-[#C9913F] bg-[#C9913F] px-5 py-2.5 text-sm font-semibold text-[#082D55] shadow-lg transition hover:bg-[#e2bd7d]"
              >
                <span>
                  {practiceHref ? (ar ? "إلى التدريب" : en ? "Go to practice" : "Passer à l’exercice") : hasNextLesson
                    ? ar
                      ? "الدرس التالي"
                      : "Leçon suivante"
                    : ar
                    ? "بدء التقييم النهائي"
                    : "Passer à l'évaluation"}
                </span>
                <ArrowRight size={16} className="rtl:-scale-x-100" />
              </a>
            ) : null}

            <button
              type="button"
              onClick={onReplayVideo}
              className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/20"
            >
              <RotateCcw size={15} />
              <span>{ar ? "إعادة مشاهدة الفيديو" : "Revoir la vidéo"}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!current) return null;

  return (
    <div className="lesson-checkpoint-panel grid place-items-center bg-[#0b172a] p-4">
      <div className="w-full max-w-lg rounded-2xl border border-[#E7E0D3] bg-[#FCFBF8] p-6 text-start shadow-2xl my-auto">
        <div className="flex items-center justify-between border-b border-[#E7E0D3] pb-3">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F6F1E7] px-3 py-1 text-xs font-semibold text-[#a9752f]">
            {ar
              ? `اختبار تثبيت المعارف — سؤال ${index + 1}/${queue.length}`
              : en
              ? `Comprehension check — Question ${index + 1}/${queue.length}`
              : `Quiz de compréhension — Question ${index + 1}/${queue.length}`}
          </span>
          <button
            type="button"
            onClick={onReplayVideo}
            className="text-xs text-[#7A7261] hover:text-[#082D55] underline"
          >
            {ar ? "العودة للفيديو" : "Retour à la vidéo"}
          </button>
        </div>

        <p className="mt-4 text-base font-semibold text-[#082D55] leading-snug">
          {ar ? current.promptAr : current.promptFr}
        </p>

        {saveError && <p role="alert" className="text-sm text-red-800">{ar ? "تعذّر حفظ الإجابة. حاول مجددًا." : "La réponse n’a pas été enregistrée. Réessayez."}</p>}
        {current.kind === "QUIZ" ? (
          <div className="mt-4 flex flex-col gap-2">
            {(current.options ?? []).map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => onQuizSelect(option.id)}
                className={`rounded-xl border px-4 py-2.5 text-start text-sm font-medium transition-all ${
                  quizSelected === option.id
                    ? "border-[#082D55] bg-[#082D55]/5 text-[#082D55] ring-2 ring-[#082D55]/20 font-semibold"
                    : "border-[#E7E0D3] bg-white text-[#3d3a33] hover:border-[#C9913F]"
                }`}
              >
                {ar ? option.textAr : option.textFr}
              </button>
            ))}
            <button
              type="button"
              disabled={!quizSelected || responding}
              onClick={() => onSubmit(current)}
              className="mt-3 inline-flex items-center justify-center gap-2 rounded-xl border border-[#082D55] bg-[#082D55] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#061F3D] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {responding
                ? ar
                  ? "جارٍ الإرسال..."
                  : "Validation..."
                : index + 1 >= queue.length
                ? ar
                  ? "إنهاء الاختبار"
                  : "Terminer le quiz"
                : ar
                ? "السؤال التالي"
                : "Question suivante"}
            </button>
          </div>
        ) : (
          <div className="mt-4">
            <textarea
              value={reflectionText}
              onChange={(event) => onReflectionChange(event.target.value)}
              rows={4}
              placeholder={
                ar
                  ? "اكتب إجابتك أو ملاحظاتك البيداغوجية هنا..."
                  : "Notez vos réflexions ou réponses ici..."
              }
              className="w-full rounded-xl border border-[#E7E0D3] bg-white p-3 text-sm text-[#082D55] focus:border-[#C9913F] focus:outline-none"
            />
            <button
              type="button"
              disabled={!reflectionText.trim() || responding}
              onClick={() => onSubmit(current)}
              className="mt-3 inline-flex items-center justify-center gap-2 rounded-xl border border-[#082D55] bg-[#082D55] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#061F3D] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {responding
                ? ar
                  ? "جارٍ الحفظ..."
                  : "Enregistrement..."
                : index + 1 >= queue.length
                ? ar
                  ? "إنهاء"
                  : "Terminer"
                : ar
                ? "التالي"
                : "Suivant"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
