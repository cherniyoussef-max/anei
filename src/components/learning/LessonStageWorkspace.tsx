"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Check,
  ChevronDown,
  Clock,
  FileText,
  Focus,
  Layers,
  Maximize2,
  Minimize2,
  PlayCircle,
  SkipForward,
  Sparkles,
} from "lucide-react";
import type { Locale } from "@/types";
import { DirectionalIcon } from "@/components/ui/Icon";
import { createLessonClock, LessonStageContext, type LessonStageId } from "./LessonStageContext";
import { useCourseRoomOptional } from "./CourseRoomShell";
import { useStageFullscreen } from "./useStageFullscreen";
import {
  markCourseFullscreenPersisted,
  useCourseFullscreenHostOptional,
} from "./CourseFullscreenHost";
import {
  clearNextLessonVideoAutoplay,
  isEditableKeyboardTarget,
  isVideoNearEnd,
  requestNextLessonVideoAutoplay,
  triggerHapticTick,
} from "./useLessonVideoControls";

type StageDefinition = {
  id: LessonStageId;
  tabId: string;
  panelId: string;
  hash: string;
  label: string;
  shortLabel: string;
};

type SwipeSession = {
  pointerId: number;
  startX: number;
  startY: number;
  startTime: number;
  startedOnVideo: boolean;
  lock: "pending" | "horizontal" | "vertical" | "vertical-dismiss";
  lastDx: number;
  lastDy: number;
};

const SWIPE_DEADZONE_PX = 10;
const SWIPE_HORIZONTAL_MIN_PX = 60;
const SWIPE_DISMISS_MIN_PX = 80;
const SWIPE_VELOCITY_THRESHOLD = 0.28; // px / ms
const OVERLAY_IDLE_MS = 3000;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isInteractiveInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "OPTION") {
    return true;
  }
  return Boolean(
    target.closest(
      '[role="slider"], [data-testid="video-seek-slider"], [contenteditable="true"], [data-player-settings-sheet], [data-player-chapters-menu], [data-stage-compact-menu], [data-recall-swipe-area], [data-testid="video-ended-next-prompt"]',
    ),
  );
}

function isOverlayInteractiveElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      ".lesson-stage-topbar, .lesson-video-fs-top, .lesson-stage-primary-bar, .lesson-video-hud, .lesson-video-center-controls, .lesson-video-top-overlay",
    ),
  );
}

function getStickyHeaderOffset(): number {
  if (typeof document === "undefined") return 0;
  let stickyHeight = 0;
  const stickyCandidates = document.querySelectorAll<HTMLElement>(
    '.student-topbar-shell, .student-app > aside[role="alert"]',
  );
  stickyCandidates.forEach((node) => {
    const style = getComputedStyle(node);
    if (style.display === "none") return;
    if (style.position === "sticky" || style.position === "fixed") {
      stickyHeight += node.getBoundingClientRect().height;
    }
  });
  const desiredOffset = stickyHeight > 0 ? Math.ceil(stickyHeight + 6) : 8;
  const rootScrollPadding = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  return Math.max(0, desiredOffset - rootScrollPadding);
}

export function LessonStageWorkspace({
  lessonId,
  locale,
  moduleTag,
  shortModuleTag,
  durationMinutes,
  lessonTitle,
  focusHref,
  focused = false,
  hasVideo,
  hasRecall,
  hasPractice,
  children,
  initialSeconds,
  completed,
  nextLessonHref,
  nextLessonTitle,
  nextLessonDurationMinutes,
  nextLessonThumbnail,
  previousLessonHref,
  previousLessonTitle,
  assessmentHref,
  extraLessonActions,
  videoPanel,
  recallPanel,
  quizPanel,
  placeholderPanel,
}: {
  lessonId: string;
  locale: Locale;
  moduleTag: string;
  shortModuleTag?: string;
  durationMinutes: number;
  lessonTitle: string;
  focusHref?: string;
  focused?: boolean;
  hasVideo: boolean;
  hasRecall: boolean;
  hasPractice: boolean;
  children: ReactNode;
  initialSeconds: number;
  completed: boolean;
  recallCount?: number;
  quizCount?: number;
  nextLessonHref?: string;
  nextLessonTitle?: string;
  nextLessonDurationMinutes?: number;
  nextLessonThumbnail?: string;
  previousLessonHref?: string;
  previousLessonTitle?: string;
  assessmentHref?: string;
  extraLessonActions?: ReactNode;
  videoPanel: ReactNode;
  recallPanel: ReactNode;
  quizPanel: ReactNode;
  placeholderPanel: ReactNode;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";

  const hasDocumentStage = !hasVideo && Boolean(placeholderPanel);

  const stages = useMemo<StageDefinition[]>(() => {
    const list: StageDefinition[] = [];
    if (hasVideo) {
      list.push({
        id: "video",
        tabId: "tab-lesson-video",
        panelId: "lesson-video",
        hash: "#lesson-video",
        label: ar ? "فيديو" : en ? "Video" : "Vidéo",
        shortLabel: ar ? "فيديو" : en ? "Video" : "Vidéo",
      });
    } else if (hasDocumentStage) {
      list.push({
        id: "document",
        tabId: "tab-lesson-document",
        panelId: "lesson-document",
        hash: "#lesson-video",
        label: ar ? "المحتوى" : en ? "Reading" : "Contenu",
        shortLabel: ar ? "المحتوى" : en ? "Reading" : "Contenu",
      });
    }
    if (hasRecall) {
      list.push({
        id: "recall",
        tabId: "tab-lesson-recall",
        panelId: "stage-panel-recall",
        hash: "#lesson-recall",
        label: ar ? "بطاقات" : en ? "Flashcards" : "Cartes",
        shortLabel: ar ? "بطاقات" : en ? "Flashcards" : "Cartes",
      });
    }
    if (hasPractice) {
      list.push({
        id: "quiz",
        tabId: "tab-validation-quiz",
        panelId: "stage-panel-quiz",
        hash: "#validation-quiz",
        label: ar ? "اختبار" : en ? "Quiz" : "Quiz",
        shortLabel: ar ? "اختبار" : en ? "Quiz" : "Quiz",
      });
    }
    return list;
  }, [ar, en, hasDocumentStage, hasPractice, hasRecall, hasVideo]);

  const [activeStage, setActiveStage] = useState<LessonStageId>(() => stages[0]?.id ?? "document");
  const [videoEndedOpen, setVideoEndedOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isDismissDragging, setIsDismissDragging] = useState(false);
  const [videoIsPlaying, setVideoIsPlaying] = useState(false);
  const videoIsPlayingRef = useRef(false);
  useEffect(() => {
    videoIsPlayingRef.current = videoIsPlaying;
  }, [videoIsPlaying]);
  const [overlayIdleHidden, setOverlayIdleHidden] = useState(false);
  const [overlayLockedCount, setOverlayLockedCount] = useState(0);
  const [keyboardFocusInOverlay, setKeyboardFocusInOverlay] = useState(false);
  const [fsIntroActive, setFsIntroActive] = useState(false);
  const fsIntroActiveRef = useRef(false);
  useEffect(() => {
    fsIntroActiveRef.current = fsIntroActive;
  }, [fsIntroActive]);
  const [fsStageMenuOpen, setFsStageMenuOpen] = useState(false);
  const [currentChapterTitle, setCurrentChapterTitle] = useState<string | null>(null);
  const [videoNearEnd, setVideoNearEnd] = useState(false);
  const [videoHasEnded, setVideoHasEnded] = useState(false);
  const [videoInteractionTick, setVideoInteractionTick] = useState(0);

  const shellRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const videoPanelRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Partial<Record<LessonStageId, HTMLButtonElement | null>>>({});
  const swipeRef = useRef<SwipeSession | null>(null);
  const overlayLocksRef = useRef<Set<string>>(new Set());
  const overlayIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fsIntroTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevFullscreenRef = useRef(false);
  const compactMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const lastInputWasKeyboardRef = useRef(false);
  const lastPointerTypeRef = useRef<string>("mouse");

  const hostCtx = useCourseFullscreenHostOptional();
  const courseRoomCtx = useCourseRoomOptional();

  const {
    isFullscreen,
    isImmersive,
    enterFullscreen,
    exitFullscreen,
    toggleFullscreen,
  } = useStageFullscreen(shellRef);

  const activeIndex = Math.max(
    0,
    stages.findIndex((s) => s.id === activeStage),
  );
  const resolvedStage = stages[activeIndex]?.id ?? stages[0]?.id ?? "document";

  const overlayCanAutoHide =
    isFullscreen &&
    resolvedStage === "video" &&
    videoIsPlaying &&
    !videoEndedOpen &&
    overlayLockedCount === 0 &&
    !keyboardFocusInOverlay;

  const videoOverlayHidden =
    isFullscreen &&
    resolvedStage === "video" &&
    overlayIdleHidden &&
    !videoEndedOpen &&
    overlayLockedCount === 0 &&
    !keyboardFocusInOverlay;

  const clearOverlayIdleTimer = useCallback(() => {
    if (overlayIdleTimerRef.current) {
      clearTimeout(overlayIdleTimerRef.current);
      overlayIdleTimerRef.current = null;
    }
  }, []);

  const clearFsIntroTimer = useCallback(() => {
    if (fsIntroTimerRef.current) {
      clearTimeout(fsIntroTimerRef.current);
      fsIntroTimerRef.current = null;
    }
  }, []);

  const scheduleOverlayIdleHide = useCallback(() => {
    clearOverlayIdleTimer();
    if (!overlayCanAutoHide) return;
    overlayIdleTimerRef.current = setTimeout(() => {
      setOverlayIdleHidden(true);
    }, OVERLAY_IDLE_MS);
  }, [clearOverlayIdleTimer, overlayCanAutoHide]);

  const wakeVideoOverlay = useCallback(() => {
    fsIntroActiveRef.current = false;
    setFsIntroActive(false);
    clearFsIntroTimer();
    setOverlayIdleHidden(false);
    scheduleOverlayIdleHide();
  }, [clearFsIntroTimer, scheduleOverlayIdleHide]);

  const toggleVideoOverlay = useCallback(() => {
    setVideoInteractionTick((t) => t + 1);
    if (fsIntroActiveRef.current || videoOverlayHidden) {
      fsIntroActiveRef.current = false;
      setFsIntroActive(false);
      clearFsIntroTimer();
      setOverlayIdleHidden(false);
      scheduleOverlayIdleHide();
    } else {
      clearOverlayIdleTimer();
      setFsStageMenuOpen(false);
      setOverlayIdleHidden(true);
    }
  }, [clearFsIntroTimer, clearOverlayIdleTimer, scheduleOverlayIdleHide, videoOverlayHidden]);

  const notifyVideoInteraction = useCallback(() => {
    setVideoInteractionTick((t) => t + 1);
    if (isFullscreen && resolvedStage === "video") {
      if (!overlayIdleHidden) {
        scheduleOverlayIdleHide();
      }
    }
  }, [isFullscreen, overlayIdleHidden, resolvedStage, scheduleOverlayIdleHide]);

  const reportVideoPlaying = useCallback(
    (playing: boolean) => {
      videoIsPlayingRef.current = playing;
      setVideoIsPlaying(playing);
      if (playing) {
        setVideoHasEnded(false);
        if (!fsIntroActiveRef.current) {
          scheduleOverlayIdleHide();
        }
      } else {
        fsIntroActiveRef.current = false;
        setFsIntroActive(false);
        clearFsIntroTimer();
        setOverlayIdleHidden(false);
      }
    },
    [clearFsIntroTimer, scheduleOverlayIdleHide],
  );

  const [clock] = useState(() => createLessonClock(initialSeconds));
  const reportVideoProgress = useCallback((currentTime: number, duration: number) => {
    clock.report(currentTime);
    const near = isVideoNearEnd(currentTime, duration);
    setVideoNearEnd(near);
    if (!near) {
      setVideoHasEnded(false);
    }
  }, [clock]);

  const setVideoOverlayLock = useCallback((lockId: string, locked: boolean) => {
    const locks = overlayLocksRef.current;
    const had = locks.has(lockId);
    if (locked && !had) {
      locks.add(lockId);
      setOverlayLockedCount(locks.size);
      setOverlayIdleHidden(false);
    } else if (!locked && had) {
      locks.delete(lockId);
      setOverlayLockedCount(locks.size);
    }
  }, []);

  const startFsIntro = useCallback(() => {
    clearFsIntroTimer();
    clearOverlayIdleTimer();
    setFsStageMenuOpen(false);
    if (resolvedStage === "video") {
      fsIntroActiveRef.current = true;
      setFsIntroActive(true);
      setOverlayIdleHidden(true);
      fsIntroTimerRef.current = setTimeout(() => {
        fsIntroActiveRef.current = false;
        setFsIntroActive(false);
        if (!videoIsPlayingRef.current) {
          setOverlayIdleHidden(false);
        }
      }, OVERLAY_IDLE_MS);
    } else {
      fsIntroActiveRef.current = false;
      setFsIntroActive(false);
      setOverlayIdleHidden(false);
    }
  }, [clearFsIntroTimer, clearOverlayIdleTimer, resolvedStage]);

  // Handle cross-lesson fullscreen persistence or external Escape exits asynchronously
  useEffect(() => {
    const wasFullscreen = prevFullscreenRef.current;
    prevFullscreenRef.current = isFullscreen;
    if (isFullscreen === wasFullscreen) return;

    const rafId = window.requestAnimationFrame(() => {
      if (isFullscreen && !fsIntroTimerRef.current && resolvedStage === "video" && !fsIntroActiveRef.current) {
        startFsIntro();
      } else if (!isFullscreen) {
        clearFsIntroTimer();
        clearOverlayIdleTimer();
        fsIntroActiveRef.current = false;
        setFsIntroActive(false);
        setOverlayIdleHidden(false);
        setFsStageMenuOpen(false);
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [clearFsIntroTimer, clearOverlayIdleTimer, isFullscreen, resolvedStage, startFsIntro]);

  useEffect(() => () => clearFsIntroTimer(), [clearFsIntroTimer]);

  useEffect(() => {
    setVideoOverlayLock("compact-stage-menu", fsStageMenuOpen);
  }, [fsStageMenuOpen, setVideoOverlayLock]);

  useEffect(() => {
    clearOverlayIdleTimer();
    if (!overlayCanAutoHide || overlayIdleHidden) {
      return clearOverlayIdleTimer;
    }
    overlayIdleTimerRef.current = setTimeout(() => {
      setOverlayIdleHidden(true);
    }, OVERLAY_IDLE_MS);
    return clearOverlayIdleTimer;
  }, [clearOverlayIdleTimer, overlayCanAutoHide, overlayIdleHidden]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onGlobalKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.key === "Tab" ||
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight" ||
        event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "Home" ||
        event.key === "End"
      ) {
        lastInputWasKeyboardRef.current = true;
      }
    };
    const onGlobalPointerDown = () => {
      lastInputWasKeyboardRef.current = false;
      setKeyboardFocusInOverlay(false);
    };
    window.addEventListener("keydown", onGlobalKeyDown, true);
    window.addEventListener("pointerdown", onGlobalPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onGlobalKeyDown, true);
      window.removeEventListener("pointerdown", onGlobalPointerDown, true);
    };
  }, [isFullscreen]);

  const baseTranslatePercent = useCallback(
    (idx: number) => (ar ? idx * 100 : -idx * 100),
    [ar],
  );

  const pauseActiveVideo = useCallback(() => {
    const videoEl = viewportRef.current?.querySelector("video");
    if (videoEl && !videoEl.paused) {
      videoEl.pause();
    }
  }, []);

  const focusStageTarget = useCallback((stage: LessonStageId) => {
    requestAnimationFrame(() => {
      const targetId =
        stage === "quiz"
          ? "validation-quiz"
          : stage === "recall"
            ? "lesson-recall"
            : stage === "document"
              ? "lesson-document"
              : "lesson-video";
      const el = document.getElementById(targetId);
      el?.focus({ preventScroll: true });
    });
  }, []);

  const scrollStageToTop = useCallback(() => {
    if (isFullscreen) return;
    const shell = shellRef.current;
    if (!shell) return;
    shell.style.scrollMarginTop = `${getStickyHeaderOffset()}px`;
    requestAnimationFrame(() => {
      shell.scrollIntoView({
        block: "start",
        behavior: prefersReducedMotion() ? "instant" : "smooth",
      });
    });
  }, [isFullscreen]);

  const goToStage = useCallback(
    (stage: LessonStageId, options?: { focusPanel?: boolean; scrollIntoView?: boolean }) => {
      if (!stages.some((s) => s.id === stage)) return;
      if (stage !== activeStage) {
        triggerHapticTick();
      }
      if (stage !== "video") {
        pauseActiveVideo();
        setVideoEndedOpen(false);
        setVideoIsPlaying(false);
      }
      setOverlayIdleHidden(false);
      setKeyboardFocusInOverlay(false);
      setActiveStage(stage);
      window.dispatchEvent(new CustomEvent("anei:stage-change", { detail: { stage } }));
      if (options?.scrollIntoView !== false) {
        scrollStageToTop();
      }
      if (options?.focusPanel) {
        focusStageTarget(stage);
      }
    },
    [activeStage, focusStageTarget, pauseActiveVideo, scrollStageToTop, stages],
  );

  const nextStageAfterVideo = useMemo<LessonStageId | null>(() => {
    if (hasRecall) return "recall";
    if (hasPractice) return "quiz";
    return null;
  }, [hasPractice, hasRecall]);

  const prepareExternalNavigation = useCallback(
    (targetHref: string) => {
      const isNextLesson = Boolean(nextLessonHref && targetHref === nextLessonHref);
      if (isNextLesson) {
        if (isFullscreen) {
          markCourseFullscreenPersisted(hostCtx?.courseSlug);
        }
        requestNextLessonVideoAutoplay();
      } else {
        clearNextLessonVideoAutoplay();
        if (isFullscreen) {
          void exitFullscreen({ restoreFocus: false });
        }
      }
    },
    [exitFullscreen, hostCtx?.courseSlug, isFullscreen, nextLessonHref],
  );

  const notifyVideoEnded = useCallback(() => {
    setVideoHasEnded(true);
    setVideoNearEnd(true);
    if (nextStageAfterVideo || nextLessonHref || assessmentHref) {
      setVideoEndedOpen(true);
    }
  }, [assessmentHref, nextLessonHref, nextStageAfterVideo]);

  const dismissVideoEnded = useCallback(() => {
    setVideoEndedOpen(false);
  }, []);

  const skipVideoToNextStage = useCallback(() => {
    setVideoEndedOpen(false);
    if (nextStageAfterVideo) {
      goToStage(nextStageAfterVideo, { focusPanel: true, scrollIntoView: true });
    } else if (nextLessonHref) {
      triggerHapticTick();
      prepareExternalNavigation(nextLessonHref);
      router.push(nextLessonHref);
    } else if (assessmentHref) {
      triggerHapticTick();
      prepareExternalNavigation(assessmentHref);
      router.push(assessmentHref);
    }
  }, [assessmentHref, goToStage, nextLessonHref, nextStageAfterVideo, prepareExternalNavigation, router]);

  const goToNextStep = useCallback(() => {
    const nextStage = stages[activeIndex + 1];
    if (nextStage) {
      goToStage(nextStage.id, { focusPanel: true, scrollIntoView: true });
      return;
    }
    const targetHref = nextLessonHref || assessmentHref;
    if (targetHref) {
      triggerHapticTick();
      prepareExternalNavigation(targetHref);
      router.push(targetHref);
    }
  }, [activeIndex, assessmentHref, goToStage, nextLessonHref, prepareExternalNavigation, router, stages]);

  const resolveHashToStage = useCallback(
    (hash: string): LessonStageId | null => {
      if (hash === "#lesson-video") {
        if (hasVideo) return "video";
        if (hasDocumentStage) return "document";
      }
      if (hash === "#lesson-recall" && hasRecall) return "recall";
      if (hash === "#validation-quiz" && hasPractice) return "quiz";
      return null;
    },
    [hasDocumentStage, hasPractice, hasRecall, hasVideo],
  );

  // Keep ?lesson=<id> in the URL for router.refresh() without losing #hash deep links
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.get("lesson") && lessonId) {
      url.searchParams.set("lesson", lessonId);
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, [lessonId]);

  const goToStageRef = useRef(goToStage);
  useEffect(() => {
    goToStageRef.current = goToStage;
  }, [goToStage]);

  // Deep link support (#lesson-video, #lesson-recall, #validation-quiz)
  useEffect(() => {
    const syncFromHash = () => {
      const target = resolveHashToStage(window.location.hash);
      if (target) {
        goToStageRef.current(target, { focusPanel: true, scrollIntoView: true });
      }
    };
    syncFromHash();
    window.addEventListener("hashchange", syncFromHash);
    return () => window.removeEventListener("hashchange", syncFromHash);
  }, [resolveHashToStage]);

  // Intercept in-page anchor clicks to #lesson-video, #lesson-recall, #validation-quiz
  useEffect(() => {
    const onDocumentClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const anchor = event.target.closest<HTMLAnchorElement>(
        'a[href="#lesson-video"], a[href="#lesson-recall"], a[href="#validation-quiz"]',
      );
      if (!anchor) return;
      const hash = anchor.getAttribute("href");
      if (!hash) return;
      const target = resolveHashToStage(hash);
      if (!target) return;
      event.preventDefault();
      if (window.location.hash !== hash) {
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${hash}`);
      }
      goToStageRef.current(target, { focusPanel: true, scrollIntoView: true });
    };
    document.addEventListener("click", onDocumentClick);
    return () => document.removeEventListener("click", onDocumentClick);
  }, [resolveHashToStage]);

  // Seeking from transcript/notes/takeaways/quiz returns learner to video stage
  useEffect(() => {
    if (!hasVideo) return;
    const onSeekVideo = (event: Event) => {
      const seconds = (event as CustomEvent).detail?.seconds;
      if (!Number.isFinite(seconds) || seconds < 0) return;
      // Native and Stream players listen for this event. The embedded player uses its JS API.
      const youtube = videoPanelRef.current?.querySelector<HTMLIFrameElement>(
        'iframe[src^="https://www.youtube-nocookie.com/embed/"]',
      );
      youtube?.contentWindow?.postMessage(
        JSON.stringify({ event: "command", func: "seekTo", args: [seconds, true] }),
        "https://www.youtube-nocookie.com",
      );
      setActiveStage("video");
      setVideoEndedOpen(false);
      scrollStageToTop();
    };
    window.addEventListener("anei:seek-video", onSeekVideo);
    return () => window.removeEventListener("anei:seek-video", onSeekVideo);
  }, [hasVideo, scrollStageToTop]);

  // Prefetch even when the next link is outside the viewport.
  useEffect(() => {
    const href = nextLessonHref || assessmentHref;
    if (href) router.prefetch(href);
  }, [assessmentHref, nextLessonHref, router]);

  // Unified global stage keyboard shortcuts (F = fullscreen, Shift+N = next step)
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (isEditableKeyboardTarget(event.target)) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;

      if (event.shiftKey && event.key.toLowerCase() === "n") {
        event.preventDefault();
        goToNextStep();
        return;
      }

      if (!event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        void toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [goToNextStep, toggleFullscreen]);

  // Keep track transform synchronized when activeIndex or locale changes
  useEffect(() => {
    const track = trackRef.current;
    if (!track || isDragging) return;
    track.style.transform = `translate3d(${baseTranslatePercent(activeIndex)}%, 0, 0)`;
  }, [activeIndex, baseTranslatePercent, isDragging]);

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    if (stages.length <= 1) return;
    let nextIdx: number | null = null;
    if (event.key === "ArrowRight") {
      nextIdx = ar ? currentIdx - 1 : currentIdx + 1;
    } else if (event.key === "ArrowLeft") {
      nextIdx = ar ? currentIdx + 1 : currentIdx - 1;
    } else if (event.key === "Home") {
      nextIdx = 0;
    } else if (event.key === "End") {
      nextIdx = stages.length - 1;
    }
    if (nextIdx === null) return;
    event.preventDefault();
    event.stopPropagation();
    const wrapped = (nextIdx + stages.length) % stages.length;
    const nextStage = stages[wrapped];
    if (!nextStage) return;
    goToStage(nextStage.id);
    tabRefs.current[nextStage.id]?.focus();
  };

  const handleStageKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (stages.length <= 1) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (isEditableKeyboardTarget(event.target) || isInteractiveInputTarget(event.target)) return;
    // Video stage uses ArrowLeft / ArrowRight for ±10s seek
    if (resolvedStage === "video") return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;

    const delta = event.key === "ArrowRight" ? (ar ? -1 : 1) : ar ? 1 : -1;
    const targetIdx = activeIndex + delta;
    if (targetIdx < 0 || targetIdx >= stages.length) return;
    event.preventDefault();
    goToStage(stages[targetIdx].id);
  };

  const applyDragTransform = useCallback(
    (dx: number) => {
      const track = trackRef.current;
      if (!track) return;
      const atStartBoundary = ar ? activeIndex === 0 && dx < 0 : activeIndex === 0 && dx > 0;
      const atEndBoundary = ar
        ? activeIndex === stages.length - 1 && dx > 0 && !nextLessonHref && !assessmentHref
        : activeIndex === stages.length - 1 && dx < 0 && !nextLessonHref && !assessmentHref;
      const dampedDx = atStartBoundary || atEndBoundary ? dx * 0.28 : dx;
      const basePct = baseTranslatePercent(activeIndex);
      track.style.transform = `translate3d(calc(${basePct}% + ${dampedDx}px), 0, 0)`;
    },
    [activeIndex, ar, assessmentHref, baseTranslatePercent, nextLessonHref, stages.length],
  );

  const resetSwipe = useCallback(() => {
    swipeRef.current = null;
    setIsDragging(false);
    setIsDismissDragging(false);
    const track = trackRef.current;
    if (track) {
      track.style.transform = `translate3d(${baseTranslatePercent(activeIndex)}%, 0, 0)`;
    }
    if (videoPanelRef.current) {
      videoPanelRef.current.style.transform = "";
    }
  }, [activeIndex, baseTranslatePercent]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const canDismissFullscreen = isFullscreen && resolvedStage === "video";
    if ((stages.length <= 1 && !canDismissFullscreen) || !event.isPrimary) return;
    if (event.pointerType === "mouse") return;
    if (isInteractiveInputTarget(event.target)) return;
    const startedOnVideo = Boolean(
      event.target instanceof HTMLElement && event.target.closest("#lesson-video"),
    );
    swipeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: performance.now(),
      startedOnVideo,
      lock: "pending",
      lastDx: 0,
      lastDy: 0,
    };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== event.pointerId) return;
    const dx = event.clientX - swipe.startX;
    const dy = event.clientY - swipe.startY;
    swipe.lastDx = dx;
    swipe.lastDy = dy;

    if (swipe.lock === "vertical") return;

    if (swipe.lock === "pending") {
      if (Math.hypot(dx, dy) < SWIPE_DEADZONE_PX) return;
      const canDismiss = isFullscreen && resolvedStage === "video" && swipe.startedOnVideo;
      if (canDismiss && dy > 0 && dy > Math.abs(dx) * 1.2) {
        swipe.lock = "vertical-dismiss";
        setIsDismissDragging(true);
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Ignore if pointer capture is unsupported on synthetic test events
        }
      } else if (stages.length > 1 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        swipe.lock = "horizontal";
        setIsDragging(true);
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Ignore if pointer capture is unsupported on synthetic test events
        }
      } else if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        swipe.lock = "vertical";
        return;
      } else {
        return;
      }
    }

    if (swipe.lock === "vertical-dismiss" && !prefersReducedMotion()) {
      const dragY = Math.max(0, dy);
      if (videoPanelRef.current) {
        videoPanelRef.current.style.transform = `translate3d(0, ${dragY}px, 0)`;
      }
      return;
    }

    if (swipe.lock === "horizontal" && !prefersReducedMotion()) {
      applyDragTransform(dx);
    }
  };

  const handlePointerUpOrCancel = (event: PointerEvent<HTMLDivElement>) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== event.pointerId) return;
    const wasHorizontal = swipe.lock === "horizontal";
    const wasVerticalDismiss = swipe.lock === "vertical-dismiss";
    const dx = event.type !== "pointercancel" ? event.clientX - swipe.startX : swipe.lastDx;
    const dy = event.type !== "pointercancel" ? event.clientY - swipe.startY : swipe.lastDy;
    const elapsed = Math.max(1, performance.now() - swipe.startTime);

    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore release failures
    }

    swipeRef.current = null;

    if (wasVerticalDismiss) {
      setIsDismissDragging(false);
      if (videoPanelRef.current) {
        videoPanelRef.current.style.transform = "";
      }
      if (event.type !== "pointercancel" && dy >= SWIPE_DISMISS_MIN_PX && dy > Math.abs(dx) * 1.2) {
        void exitFullscreen({ restoreFocus: true });
      }
      return;
    }

    if (!wasHorizontal) {
      return;
    }

    const clearlyHorizontal = Math.abs(dx) > Math.abs(dy) * 1.2;
    const velocity = Math.abs(dx) / elapsed;
    const passed =
      clearlyHorizontal &&
      (Math.abs(dx) >= SWIPE_HORIZONTAL_MIN_PX || (Math.abs(dx) >= 40 && velocity > SWIPE_VELOCITY_THRESHOLD));

    setIsDragging(false);

    if (passed && event.type !== "pointercancel") {
      const wantsNext = ar ? dx > 0 : dx < 0;
      const nextIndex = activeIndex + (wantsNext ? 1 : -1);
      if (nextIndex >= 0 && nextIndex < stages.length) {
        goToStage(stages[nextIndex].id);
        return;
      }
      if (wantsNext && nextIndex >= stages.length && (nextLessonHref || assessmentHref)) {
        goToNextStep();
        return;
      }
    }

    if (trackRef.current) {
      trackRef.current.style.transform = `translate3d(${baseTranslatePercent(activeIndex)}%, 0, 0)`;
    }
  };

  useEffect(() => {
    if (!fsStageMenuOpen) return;
    const handleOutsidePointerDown = (e: globalThis.PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (compactMenuTriggerRef.current?.contains(target)) return;
      const menuEl = document.querySelector("[data-stage-compact-menu]");
      if (menuEl?.contains(target)) return;
      setFsStageMenuOpen(false);
    };
    const handleKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setFsStageMenuOpen(false);
        compactMenuTriggerRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", handleOutsidePointerDown);
    window.addEventListener("keydown", handleKey, true);
    return () => {
      window.removeEventListener("pointerdown", handleOutsidePointerDown);
      window.removeEventListener("keydown", handleKey, true);
    };
  }, [fsStageMenuOpen]);

  const contextValue = useMemo(
    () => ({
      clock,
      activeStage: resolvedStage,
      stages: stages.map((s) => s.id),
      hasRecall,
      hasPractice,
      lessonTitle,
      currentChapterTitle,
      setCurrentChapterTitle,
      nextStageAfterVideo,
      nextLessonHref,
      nextLessonTitle,
      nextLessonDurationMinutes,
      nextLessonThumbnail,
      assessmentHref,
      goToStage,
      goToNextStep,
      notifyVideoEnded,
      skipVideoToNextStage,
      videoEndedOpen,
      dismissVideoEnded,
      videoNearEnd,
      videoHasEnded,
      reportVideoProgress,
      isFullscreen,
      isImmersive,
      fsIntroActive,
      enterFullscreen: () => {
        setKeyboardFocusInOverlay(false);
        startFsIntro();
        return enterFullscreen();
      },
      exitFullscreen: (opts?: { restoreFocus?: boolean }) => {
        clearFsIntroTimer();
        setFsIntroActive(false);
        setOverlayIdleHidden(false);
        setKeyboardFocusInOverlay(false);
        setFsStageMenuOpen(false);
        return exitFullscreen(opts);
      },
      toggleFullscreen: () => {
        setKeyboardFocusInOverlay(false);
        setFsStageMenuOpen(false);
        if (!isFullscreen) {
          startFsIntro();
        } else {
          clearFsIntroTimer();
          setFsIntroActive(false);
          setOverlayIdleHidden(false);
        }
        return toggleFullscreen();
      },
      videoOverlayHidden,
      reportVideoPlaying,
      wakeVideoOverlay,
      toggleVideoOverlay,
      setVideoOverlayLock,
      videoInteractionTick,
      notifyVideoInteraction,
    }),
    [
      assessmentHref,
      clock,
      clearFsIntroTimer,
      currentChapterTitle,
      dismissVideoEnded,
      enterFullscreen,
      exitFullscreen,
      fsIntroActive,
      goToNextStep,
      goToStage,
      hasPractice,
      hasRecall,
      isFullscreen,
      isImmersive,
      lessonTitle,
      nextLessonDurationMinutes,
      nextLessonHref,
      nextLessonThumbnail,
      nextLessonTitle,
      nextStageAfterVideo,
      notifyVideoEnded,
      notifyVideoInteraction,
      reportVideoPlaying,
      reportVideoProgress,
      resolvedStage,
      setVideoOverlayLock,
      skipVideoToNextStage,
      stages,
      startFsIntro,
      toggleFullscreen,
      toggleVideoOverlay,
      videoEndedOpen,
      videoHasEnded,
      videoInteractionTick,
      videoNearEnd,
      videoOverlayHidden,
      wakeVideoOverlay,
    ],
  );

  const getStageIcon = (id: LessonStageId) => {
    if (id === "video") return <PlayCircle size={15} aria-hidden="true" />;
    if (id === "document") return <FileText size={15} aria-hidden="true" />;
    if (id === "recall") return <Layers size={15} aria-hidden="true" />;
    return <Sparkles size={15} aria-hidden="true" />;
  };

  // Single primary bottom CTA computation
  const nextStage = activeIndex < stages.length - 1 ? stages[activeIndex + 1] : null;
  const primaryAction = useMemo(() => {
    if (nextStage) {
      if (nextStage.id === "recall") {
        return {
          kind: "stage" as const,
          stage: "recall" as const,
          label: ar ? "المتابعة إلى البطاقات" : en ? "Continue to flashcards" : "Continuer vers les cartes",
          ariaLabel: undefined,
        };
      }
      return {
        kind: "stage" as const,
        stage: "quiz" as const,
        label: ar ? "المتابعة إلى الاختبار" : en ? "Continue to quiz" : "Continuer vers le quiz",
        ariaLabel: undefined,
      };
    }
    if (nextLessonHref) {
      return {
        kind: "link" as const,
        href: nextLessonHref,
        label: ar ? "الدرس التالي" : en ? "Next lesson" : "Leçon suivante",
        ariaLabel: nextLessonTitle
          ? `${ar ? "الدرس التالي" : en ? "Next lesson" : "Leçon suivante"} : ${nextLessonTitle}`
          : undefined,
      };
    }
    if (assessmentHref) {
      return {
        kind: "link" as const,
        href: assessmentHref,
        label: ar ? "بدء التقييم النهائي" : en ? "Final assessment" : "Passer à l’évaluation finale",
        ariaLabel: undefined,
      };
    }
    return null;
  }, [ar, assessmentHref, en, nextLessonHref, nextLessonTitle, nextStage]);

  const miniProgressPercent =
    stages.length > 0 ? Math.min(100, Math.round(((activeIndex + 1) / stages.length) * 100)) : 0;

  const activeStageMeta = stages[activeIndex];
  const canSkipVideo = Boolean(nextStageAfterVideo || nextLessonHref || assessmentHref);
  const skipVideoLabel = nextStageAfterVideo
    ? nextStageAfterVideo === "recall"
      ? ar
        ? "الانتقال إلى البطاقات"
        : en
          ? "Skip to flashcards"
          : "Passer aux cartes"
      : ar
        ? "الانتقال إلى الاختبار"
        : en
          ? "Skip to quiz"
          : "Passer au quiz"
    : ar
      ? "تخطي الفيديو"
      : en
        ? "Skip video"
        : "Passer la vidéo";

  const isFullscreenVideo = isFullscreen && resolvedStage === "video";
  const showPrimaryBar =
    resolvedStage === "quiz" ||
    resolvedStage === "document" ||
    (resolvedStage === "recall" && !hasPractice) ||
    (resolvedStage === "video" && !isFullscreen && (videoNearEnd || videoHasEnded));

  return (
    <LessonStageContext.Provider value={contextValue}>
      <article className="course-player-card">
      <div
        ref={shellRef}
        className={`lesson-stage-shell${isFullscreen ? " is-fullscreen" : ""}${isImmersive ? " is-immersive" : ""}${
          videoOverlayHidden ? " is-overlay-hidden" : ""
        }${fsIntroActive ? " is-fs-intro" : ""}`}
        data-lesson-id={lessonId}
        data-active-stage={resolvedStage}
        data-fullscreen={isFullscreen ? "true" : "false"}
        data-overlay-hidden={videoOverlayHidden ? "true" : "false"}
        onKeyDown={handleStageKeyDown}
        onMouseMove={() => {
          if (isFullscreenVideo && lastPointerTypeRef.current !== "touch" && !fsIntroActive) {
            wakeVideoOverlay();
          }
        }}
        onPointerDownCapture={(event) => {
          lastPointerTypeRef.current = event.pointerType || "mouse";
          if (isFullscreenVideo && isOverlayInteractiveElement(event.target)) {
            wakeVideoOverlay();
          }
        }}
        onFocusCapture={(event) => {
          if (!isFullscreenVideo) return;
          if (
            isOverlayInteractiveElement(event.target) &&
            (lastInputWasKeyboardRef.current ||
              (event.target instanceof HTMLElement && event.target.matches(":focus-visible")))
          ) {
            setKeyboardFocusInOverlay(true);
            wakeVideoOverlay();
          }
        }}
        onBlurCapture={(event) => {
          if (!isFullscreenVideo) return;
          if (!isOverlayInteractiveElement(event.relatedTarget)) {
            setKeyboardFocusInOverlay(false);
          }
        }}
      >
        {/* Fullscreen video: 3s intro banner OR compact YouTube-style top row (hidden when controls hidden) */}
        {isFullscreenVideo ? (
          <>
            {fsIntroActive && (
              <div
                className="lesson-video-fs-intro"
                data-testid="fs-intro-banner"
                role="status"
                aria-live="polite"
              >
                <p className="lesson-video-fs-intro-title">{lessonTitle}</p>
                {currentChapterTitle && (
                  <p className="lesson-video-fs-intro-chapter">{currentChapterTitle}</p>
                )}
              </div>
            )}

            {!fsIntroActive && (
              <div
                className="lesson-video-fs-top"
                data-testid="fs-controls-top"
                aria-hidden={videoOverlayHidden}
              >
                <div className="lesson-video-fs-top-start">
                  <button
                    type="button"
                    className="lesson-stage-exit-fs"
                    data-stage-exit-fullscreen
                    tabIndex={videoOverlayHidden ? -1 : 0}
                    onClick={() => {
                      setFsIntroActive(false);
                      setOverlayIdleHidden(false);
                      setKeyboardFocusInOverlay(false);
                      void exitFullscreen();
                    }}
                    aria-label={ar ? "الخروج من ملء الشاشة" : en ? "Exit full screen" : "Quitter le plein écran"}
                  >
                    <Minimize2 size={18} aria-hidden="true" />
                    <span className="lesson-stage-exit-fs-label">{ar ? "خروج" : en ? "Exit" : "Quitter"}</span>
                  </button>

                  <div className="lesson-video-fs-titles">
                    <span className="lesson-video-fs-lesson-title">{lessonTitle}</span>
                    {currentChapterTitle && (
                      <span className="lesson-video-fs-chapter-title">{currentChapterTitle}</span>
                    )}
                  </div>
                </div>

                <div className="lesson-video-fs-top-end">
                  {stages.length > 1 && (
                    <div className="lesson-stage-compact-wrap">
                      <button
                        ref={compactMenuTriggerRef}
                        type="button"
                        className="lesson-stage-compact-btn"
                        data-stage-compact-menu-trigger
                        tabIndex={videoOverlayHidden ? -1 : 0}
                        aria-haspopup="menu"
                        aria-expanded={fsStageMenuOpen}
                        onClick={() => {
                          setFsStageMenuOpen((open) => !open);
                          notifyVideoInteraction();
                        }}
                      >
                        {activeStageMeta && getStageIcon(activeStageMeta.id)}
                        <span>{activeStageMeta?.shortLabel ?? activeStageMeta?.label}</span>
                        <ChevronDown size={15} aria-hidden="true" />
                      </button>

                      {fsStageMenuOpen && (
                        <div
                          className="lesson-stage-compact-menu"
                          data-stage-compact-menu
                          role="menu"
                          aria-label={ar ? "خطوات الدرس" : en ? "Lesson stages" : "Étapes de la leçon"}
                        >
                          {stages.map((stage, idx) => {
                            const selected = stage.id === resolvedStage;
                            return (
                              <button
                                key={stage.id}
                                type="button"
                                role="menuitemradio"
                                aria-checked={selected}
                                data-stage-tab={stage.id}
                                className={`lesson-stage-compact-item${selected ? " is-active" : ""}`}
                                onClick={() => {
                                  setFsStageMenuOpen(false);
                                  goToStage(stage.id, { focusPanel: true });
                                }}
                              >
                                <span className="lesson-stage-compact-step" aria-hidden="true">
                                  {idx + 1}
                                </span>
                                {getStageIcon(stage.id)}
                                <span>{stage.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {canSkipVideo && (
                    <button
                      type="button"
                      className="lesson-video-fs-skip"
                      data-player-skip-video
                      tabIndex={videoOverlayHidden ? -1 : 0}
                      onClick={() => {
                        notifyVideoInteraction();
                        skipVideoToNextStage();
                      }}
                    >
                      <span>{skipVideoLabel}</span>
                      <DirectionalIcon icon={SkipForward} size={15} />
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        ) : (
          /* Non-fullscreen or non-video fullscreen: Top of Stage tabs + Fullscreen / Exit + Mini progress */
          (stages.length > 0 || isFullscreen) && (
            <div className="lesson-stage-topbar">
              <div className="lesson-stage-topbar-row">
                {stages.length > 1 || (stages.length === 1 && stages[0].id !== "document") ? (
                  <div
                    className="course-lesson-flow"
                    role="tablist"
                    aria-label={ar ? "خطوات الدرس" : en ? "Lesson stages" : "Étapes de la leçon"}
                  >
                    {stages.map((stage, idx) => {
                      const selected = stage.id === resolvedStage;
                      return (
                        <button
                          key={stage.id}
                          ref={(el) => {
                            tabRefs.current[stage.id] = el;
                          }}
                          type="button"
                          role="tab"
                          id={stage.tabId}
                          aria-selected={selected}
                          aria-controls={stage.panelId}
                          tabIndex={selected ? 0 : -1}
                          data-stage-tab={stage.id}
                          onClick={() => goToStage(stage.id)}
                          onKeyDown={(e) => handleTabKeyDown(e, idx)}
                          className={`course-lesson-tab ${selected ? "is-active" : ""}`}
                        >
                          <span className="course-lesson-tab-step" aria-hidden="true">
                            {idx + 1}
                          </span>
                          {getStageIcon(stage.id)}
                          <span className="course-lesson-tab-label">{stage.label}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : stages.length === 1 ? (
                  <span className="lesson-doc-topbar-badge">
                    <FileText size={15} aria-hidden="true" />
                    <span>{stages[0].label}</span>
                  </span>
                ) : null}

                {isFullscreen ? (
                  <button
                    type="button"
                    className="lesson-stage-exit-fs"
                    data-stage-exit-fullscreen
                    onClick={() => {
                      setOverlayIdleHidden(false);
                      setKeyboardFocusInOverlay(false);
                      void exitFullscreen();
                    }}
                    aria-label={ar ? "الخروج من ملء الشاشة" : en ? "Exit full screen" : "Quitter le plein écran"}
                  >
                    <Minimize2 size={16} aria-hidden="true" />
                    <span className="lesson-stage-exit-fs-label">{ar ? "خروج" : en ? "Exit" : "Quitter"}</span>
                  </button>
                ) : resolvedStage === "document" ? (
                  <button
                    type="button"
                    className="lesson-stage-enter-fs"
                    data-player-fullscreen-toggle
                    onClick={() => {
                      setOverlayIdleHidden(false);
                      void enterFullscreen();
                    }}
                    aria-label={ar ? "ملء الشاشة" : en ? "Full screen" : "Plein écran"}
                  >
                    <Maximize2 size={15} aria-hidden="true" />
                    <span className="lesson-stage-exit-fs-label">{ar ? "ملء الشاشة" : en ? "Full screen" : "Plein écran"}</span>
                  </button>
                ) : null}
              </div>

              {stages.length > 1 && (
                <div
                  className="lesson-stage-mini-progress"
                  data-testid="lesson-stage-mini-progress"
                  aria-hidden="true"
                >
                  <div
                    className="lesson-stage-mini-progress-fill"
                    style={{ width: `${miniProgressPercent}%` }}
                  />
                </div>
              )}
            </div>
          )
        )}

        {/* Stage Viewport */}
        {stages.length === 0 ? (
          <div id="lesson-video" className="course-player-container">
            {placeholderPanel}
          </div>
        ) : (
          <div
            ref={viewportRef}
            className="lesson-stage-viewport"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUpOrCancel}
            onPointerCancel={handlePointerUpOrCancel}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget) && (isDragging || isDismissDragging)) {
                resetSwipe();
              }
            }}
          >
            <div
              ref={trackRef}
              className={`lesson-stage-track${isDragging ? " is-dragging" : ""}`}
              style={{
                transform: `translate3d(${baseTranslatePercent(activeIndex)}%, 0, 0)`,
              }}
            >
              {hasVideo && (
                <div
                  ref={videoPanelRef}
                  id="lesson-video"
                  role="tabpanel"
                  aria-labelledby="tab-lesson-video"
                  tabIndex={-1}
                  inert={resolvedStage !== "video" ? true : undefined}
                  aria-hidden={resolvedStage !== "video"}
                  data-stage-panel="video"
                  className={`lesson-stage-panel lesson-stage-panel-video${
                    resolvedStage === "video" ? " is-active" : ""
                  }${isDismissDragging ? " is-dismiss-dragging" : ""}`}
                >
                  <div className="lesson-stage-video-inner">
                    <div className="course-player-container">{videoPanel}</div>
                  </div>
                </div>
              )}

              {hasDocumentStage && (
                <div
                  id="lesson-document"
                  role={stages.length > 1 ? "tabpanel" : undefined}
                  aria-labelledby={stages.length > 1 ? "tab-lesson-document" : undefined}
                  tabIndex={-1}
                  inert={resolvedStage !== "document" ? true : undefined}
                  aria-hidden={resolvedStage !== "document"}
                  data-stage-panel="document"
                  className={`lesson-stage-panel lesson-stage-panel-document${
                    resolvedStage === "document" ? " is-active" : ""
                  }`}
                >
                  {placeholderPanel}
                </div>
              )}

              {hasRecall && (
                <div
                  id="stage-panel-recall"
                  role="tabpanel"
                  aria-labelledby="tab-lesson-recall"
                  tabIndex={-1}
                  inert={resolvedStage !== "recall" ? true : undefined}
                  aria-hidden={resolvedStage !== "recall"}
                  data-stage-panel="recall"
                  className={`lesson-stage-panel lesson-stage-panel-recall${
                    resolvedStage === "recall" ? " is-active" : ""
                  }`}
                >
                  {recallPanel}
                </div>
              )}

              {hasPractice && (
                <div
                  id="stage-panel-quiz"
                  role="tabpanel"
                  aria-labelledby="tab-validation-quiz"
                  tabIndex={-1}
                  inert={resolvedStage !== "quiz" ? true : undefined}
                  aria-hidden={resolvedStage !== "quiz"}
                  data-stage-panel="quiz"
                  className={`lesson-stage-panel lesson-stage-panel-quiz${
                    resolvedStage === "quiz" ? " is-active" : ""
                  }`}
                >
                  {quizPanel}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Single Sticky Primary Action Bar (on video stage outside fullscreen: shown only in last 10s or after end) */}
        {showPrimaryBar && (
          <div className="lesson-stage-primary-bar">
            {primaryAction ? (
              primaryAction.kind === "stage" ? (
                <button
                  type="button"
                  data-stage-primary-cta
                  className="lesson-stage-primary-cta"
                  onClick={() => goToStage(primaryAction.stage, { focusPanel: true })}
                >
                  <span>{primaryAction.label}</span>
                  <ArrowRight size={16} className="rtl:-scale-x-100 flex-none" aria-hidden="true" />
                </button>
              ) : (
                <Link
                  prefetch
                  href={primaryAction.href}
                  data-stage-primary-cta
                  aria-label={primaryAction.ariaLabel}
                  title={nextLessonTitle}
                  onClick={() => {
                    prepareExternalNavigation(primaryAction.href);
                  }}
                  className="lesson-stage-primary-cta"
                >
                  <span>{primaryAction.label}</span>
                  <ArrowRight size={16} className="rtl:-scale-x-100 flex-none" aria-hidden="true" />
                </Link>
              )
            ) : (
              <span className="lesson-stage-primary-end" data-stage-primary-cta>
                <Award size={16} aria-hidden="true" />
                <span>{ar ? "نهاية الدورة" : en ? "End of course" : "Fin du parcours"}</span>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Lesson identity and navigation stay outside the fullscreen stage. */}
      <header className="course-lesson-header course-lesson-intro">
        <div className="course-lesson-header-top">
          <span className="course-lesson-module-tag" title={moduleTag}>
            <span className="course-lesson-module-tag-full">{moduleTag}</span>
            <span className="course-lesson-module-tag-compact">{shortModuleTag ?? moduleTag}</span>
          </span>
          {durationMinutes > 0 && (
            <span className="course-lesson-duration-badge">
              <Clock size={13} aria-hidden="true" />
              <span>
                <span dir="ltr">{durationMinutes}</span> {ar ? "د" : "min"}
              </span>
            </span>
          )}
        </div>
        <h1 className="course-lesson-heading">{lessonTitle}</h1>

        {(previousLessonHref || nextLessonHref || focusHref || courseRoomCtx || extraLessonActions) && (
          <div className="course-lesson-below-actions">
            <div className="course-lesson-toolbar-actions">
              {previousLessonHref && (
                <Link
                  prefetch
                  href={previousLessonHref}
                  className="course-lesson-prev-link"
                  title={previousLessonTitle}
                >
                  <ArrowLeft size={15} className="rtl:-scale-x-100" aria-hidden="true" />
                  <span>{ar ? "الدرس السابق" : en ? "Previous lesson" : "Leçon précédente"}</span>
                </Link>
              )}
              {(courseRoomCtx || focusHref) && (() => {
                const focusActive = courseRoomCtx ? courseRoomCtx.isFocusMode : focused;
                const focusLabel = focusActive
                  ? ar
                    ? "إظهار البرنامج"
                    : en
                      ? "Show course outline"
                      : "Afficher le programme"
                  : ar
                    ? "وضع التركيز"
                    : en
                      ? "Focus mode"
                      : "Mode concentration";

                if (courseRoomCtx) {
                  return (
                    <button
                      type="button"
                      className="course-focus-toggle"
                      data-focus-toggle
                      aria-pressed={focusActive}
                      onClick={() => courseRoomCtx.toggleFocusMode()}
                    >
                      <Focus size={15} aria-hidden="true" />
                      <span>{focusLabel}</span>
                    </button>
                  );
                }

                return (
                  <Link className="course-focus-toggle" scroll={false} href={focusHref!}>
                    <Focus size={15} aria-hidden="true" />
                    <span>{focusLabel}</span>
                  </Link>
                );
              })()}
            </div>
            <div className="course-lesson-toolbar-actions">
              {extraLessonActions}
              {hasVideo && completed && !extraLessonActions && (
                <span role="status" className="course-lesson-complete">
                  <Check size={16} aria-hidden="true" /> {ar ? "اكتمل الدرس" : en ? "Lesson complete" : "Leçon terminée"}
                </span>
              )}
              {nextLessonHref && (!showPrimaryBar || nextStage) && (
                <Link className="course-next-link" prefetch href={nextLessonHref} title={nextLessonTitle}>
                  {ar ? "الدرس التالي" : en ? "Next lesson" : "Leçon suivante"}
                  <ArrowRight size={16} aria-hidden="true" className="rtl:-scale-x-100" />
                </Link>
              )}
            </div>
          </div>
        )}
      </header>
      </article>
      {children}
    </LessonStageContext.Provider>
  );
}
