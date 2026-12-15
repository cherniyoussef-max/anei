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
  Clock,
  FileText,
  Focus,
  Layers,
  Maximize2,
  Minimize2,
  PlayCircle,
  Sparkles,
} from "lucide-react";
import type { Locale } from "@/types";
import { LessonStageContext, type LessonStageId } from "./LessonStageContext";
import { useStageFullscreen } from "./useStageFullscreen";
import {
  markCourseFullscreenPersisted,
  useCourseFullscreenHostOptional,
} from "./CourseFullscreenHost";
import {
  clearNextLessonVideoAutoplay,
  isEditableKeyboardTarget,
  requestNextLessonVideoAutoplay,
} from "./useLessonVideoControls";

type StageDefinition = {
  id: LessonStageId;
  tabId: string;
  panelId: string;
  hash: string;
  label: string;
  shortLabel: string;
  count?: number;
};

type SwipeSession = {
  pointerId: number;
  startX: number;
  startY: number;
  startTime: number;
  lock: "pending" | "horizontal" | "vertical";
  lastDx: number;
};

const SWIPE_DEADZONE_PX = 10;
const SWIPE_VELOCITY_THRESHOLD = 0.28; // px / ms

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
  return Boolean(target.closest('[role="slider"], [contenteditable="true"], [data-player-settings-sheet]'));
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
  hasTranscript,
  recallCount = 0,
  quizCount = 0,
  nextLessonHref,
  nextLessonTitle,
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
  hasTranscript: boolean;
  recallCount?: number;
  quizCount?: number;
  nextLessonHref?: string;
  nextLessonTitle?: string;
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
        count: recallCount > 0 ? recallCount : undefined,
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
        count: quizCount > 0 ? quizCount : undefined,
      });
    }
    return list;
  }, [ar, en, hasDocumentStage, hasPractice, hasRecall, hasVideo, quizCount, recallCount]);

  const [activeStage, setActiveStage] = useState<LessonStageId>(() => stages[0]?.id ?? "document");
  const [videoEndedOpen, setVideoEndedOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const shellRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const videoPanelRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Partial<Record<LessonStageId, HTMLButtonElement | null>>>({});
  const swipeRef = useRef<SwipeSession | null>(null);

  const hostCtx = useCourseFullscreenHostOptional();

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
      if (stage !== "video") {
        pauseActiveVideo();
        setVideoEndedOpen(false);
      }
      setActiveStage(stage);
      window.dispatchEvent(new CustomEvent("anei:stage-change", { detail: { stage } }));
      if (options?.scrollIntoView !== false) {
        scrollStageToTop();
      }
      if (options?.focusPanel) {
        focusStageTarget(stage);
      }
    },
    [focusStageTarget, pauseActiveVideo, scrollStageToTop, stages],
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
      prepareExternalNavigation(nextLessonHref);
      router.push(nextLessonHref);
    } else if (assessmentHref) {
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

  // Deep link support (#lesson-video, #lesson-recall, #validation-quiz)
  useEffect(() => {
    const syncFromHash = () => {
      const target = resolveHashToStage(window.location.hash);
      if (target) {
        goToStage(target, { focusPanel: true, scrollIntoView: true });
      }
    };
    syncFromHash();
    window.addEventListener("hashchange", syncFromHash);
    return () => window.removeEventListener("hashchange", syncFromHash);
  }, [goToStage, resolveHashToStage]);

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
      goToStage(target, { focusPanel: true, scrollIntoView: true });
    };
    document.addEventListener("click", onDocumentClick);
    return () => document.removeEventListener("click", onDocumentClick);
  }, [goToStage, resolveHashToStage]);

  // Seeking from transcript/notes/takeaways/quiz returns learner to video stage
  useEffect(() => {
    if (!hasVideo) return;
    const onSeekVideo = () => {
      setActiveStage("video");
      setVideoEndedOpen(false);
      scrollStageToTop();
    };
    window.addEventListener("anei:seek-video", onSeekVideo);
    return () => window.removeEventListener("anei:seek-video", onSeekVideo);
  }, [hasVideo, scrollStageToTop]);

  // Preload next stage resources gently while video plays
  useEffect(() => {
    if (resolvedStage === "video" && (nextLessonHref || assessmentHref)) {
      router.prefetch(nextLessonHref || assessmentHref!);
    } else if (resolvedStage !== "video" && (nextLessonHref || assessmentHref)) {
      router.prefetch(nextLessonHref || assessmentHref!);
    }
  }, [assessmentHref, nextLessonHref, resolvedStage, router]);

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
        ? activeIndex === stages.length - 1 && dx > 0
        : activeIndex === stages.length - 1 && dx < 0;
      const dampedDx = atStartBoundary || atEndBoundary ? dx * 0.28 : dx;
      const basePct = baseTranslatePercent(activeIndex);
      track.style.transform = `translate3d(calc(${basePct}% + ${dampedDx}px), 0, 0)`;
    },
    [activeIndex, ar, baseTranslatePercent, stages.length],
  );

  const resetSwipe = useCallback(() => {
    swipeRef.current = null;
    setIsDragging(false);
    const track = trackRef.current;
    if (track) {
      track.style.transform = `translate3d(${baseTranslatePercent(activeIndex)}%, 0, 0)`;
    }
  }, [activeIndex, baseTranslatePercent]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (stages.length <= 1 || !event.isPrimary) return;
    if (event.pointerType === "mouse") return;
    if (isInteractiveInputTarget(event.target)) return;
    swipeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: performance.now(),
      lock: "pending",
      lastDx: 0,
    };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== event.pointerId) return;
    const dx = event.clientX - swipe.startX;
    const dy = event.clientY - swipe.startY;
    swipe.lastDx = dx;

    if (swipe.lock === "vertical") return;

    if (swipe.lock === "pending") {
      if (Math.hypot(dx, dy) < SWIPE_DEADZONE_PX) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        swipe.lock = "vertical";
        return;
      }
      swipe.lock = "horizontal";
      setIsDragging(true);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported on synthetic test events
      }
    }

    if (swipe.lock === "horizontal" && !prefersReducedMotion()) {
      applyDragTransform(dx);
    }
  };

  const handlePointerUpOrCancel = (event: PointerEvent<HTMLDivElement>) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== event.pointerId) return;
    const wasHorizontal = swipe.lock === "horizontal";
    const dx = event.clientX ? event.clientX - swipe.startX : swipe.lastDx;
    const elapsed = Math.max(1, performance.now() - swipe.startTime);

    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore release failures
    }

    if (!wasHorizontal) {
      swipeRef.current = null;
      return;
    }

    const width = viewportRef.current?.clientWidth || 320;
    const distanceThreshold = Math.min(72, width * 0.22);
    const velocity = Math.abs(dx) / elapsed;
    const passed = Math.abs(dx) >= distanceThreshold || velocity > SWIPE_VELOCITY_THRESHOLD;

    swipeRef.current = null;
    setIsDragging(false);

    if (passed && event.type !== "pointercancel") {
      const wantsNext = ar ? dx > 0 : dx < 0;
      const nextIndex = activeIndex + (wantsNext ? 1 : -1);
      if (nextIndex >= 0 && nextIndex < stages.length) {
        goToStage(stages[nextIndex].id);
        return;
      }
    }

    if (trackRef.current) {
      trackRef.current.style.transform = `translate3d(${baseTranslatePercent(activeIndex)}%, 0, 0)`;
    }
  };

  const contextValue = useMemo(
    () => ({
      activeStage: resolvedStage,
      stages: stages.map((s) => s.id),
      hasRecall,
      hasPractice,
      nextStageAfterVideo,
      nextLessonHref,
      nextLessonTitle,
      assessmentHref,
      goToStage,
      goToNextStep,
      notifyVideoEnded,
      skipVideoToNextStage,
      videoEndedOpen,
      dismissVideoEnded,
      isFullscreen,
      isImmersive,
      enterFullscreen,
      exitFullscreen: (opts?: { restoreFocus?: boolean }) => exitFullscreen(opts),
      toggleFullscreen,
    }),
    [
      assessmentHref,
      dismissVideoEnded,
      enterFullscreen,
      exitFullscreen,
      goToNextStep,
      goToStage,
      hasPractice,
      hasRecall,
      isFullscreen,
      isImmersive,
      nextLessonHref,
      nextLessonTitle,
      nextStageAfterVideo,
      notifyVideoEnded,
      resolvedStage,
      skipVideoToNextStage,
      stages,
      toggleFullscreen,
      videoEndedOpen,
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

  return (
    <LessonStageContext.Provider value={contextValue}>
      <div
        ref={shellRef}
        className={`lesson-stage-shell${isFullscreen ? " is-fullscreen" : ""}${isImmersive ? " is-immersive" : ""}`}
        data-lesson-id={lessonId}
        data-active-stage={resolvedStage}
        data-fullscreen={isFullscreen ? "true" : "false"}
        onKeyDown={handleStageKeyDown}
      >
        {/* Top of Stage: single-line stage tabs + Fullscreen toggle / Exit Fullscreen */}
        {(stages.length > 0 || isFullscreen) && (
          <div className="lesson-stage-topbar">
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
                      {typeof stage.count === "number" && (
                        <span className="course-lesson-tab-count" dir="ltr">
                          {stage.count}
                        </span>
                      )}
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
                onClick={() => void exitFullscreen()}
                aria-label={ar ? "الخروج من ملء الشاشة" : en ? "Exit full screen" : "Quitter le plein écran"}
              >
                <Minimize2 size={16} aria-hidden="true" />
                <span>{ar ? "خروج" : en ? "Exit" : "Quitter"}</span>
              </button>
            ) : resolvedStage === "document" ? (
              <button
                type="button"
                className="lesson-stage-enter-fs"
                data-player-fullscreen-toggle
                onClick={() => void enterFullscreen()}
                aria-label={ar ? "ملء الشاشة" : en ? "Full screen" : "Plein écran"}
              >
                <Maximize2 size={15} aria-hidden="true" />
                <span>{ar ? "ملء الشاشة" : en ? "Full screen" : "Plein écran"}</span>
              </button>
            ) : null}
          </div>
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
              if (!e.currentTarget.contains(e.relatedTarget) && isDragging) {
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
                  }`}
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

        {/* Single Sticky Primary Action Bar */}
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
      </div>

      {/* Lesson metadata, Transcript jump, Focus mode & previous lesson link sit BELOW the stage */}
      <header className="course-lesson-header course-lesson-intro">
        <div className="course-lesson-header-top">
          <span className="course-lesson-module-tag" title={moduleTag}>
            <span className="course-lesson-module-tag-full">{moduleTag}</span>
            <span className="course-lesson-module-tag-compact">{shortModuleTag ?? moduleTag}</span>
          </span>
          {durationMinutes > 0 && (
            <span className="course-lesson-duration-badge">
              <Clock size={13} aria-hidden="true" />
              <span dir="ltr">
                {durationMinutes} {ar ? "د" : "min"}
              </span>
            </span>
          )}
        </div>
        <h1 className="course-lesson-heading">{lessonTitle}</h1>

        {(previousLessonHref || hasTranscript || focusHref || extraLessonActions) && (
          <div className="course-lesson-below-actions">
            <div className="course-lesson-toolbar-actions">
              {previousLessonHref && (
                <Link
                  href={previousLessonHref}
                  className="course-lesson-prev-link"
                  title={previousLessonTitle}
                >
                  <ArrowLeft size={15} className="rtl:-scale-x-100" aria-hidden="true" />
                  <span>{ar ? "الدرس السابق" : en ? "Previous lesson" : "Leçon précédente"}</span>
                </Link>
              )}
              {hasTranscript && (
                <a href="#transcript" className="course-lesson-transcript-jump">
                  <FileText size={14} aria-hidden="true" />
                  <span>{ar ? "النص" : en ? "Transcript" : "Transcription"}</span>
                </a>
              )}
              {focusHref && (
                <Link className="course-focus-toggle" scroll={false} href={focusHref}>
                  <Focus size={15} aria-hidden="true" />
                  <span>
                    {focused
                      ? ar
                        ? "إظهار البرنامج"
                        : en
                          ? "Show course outline"
                          : "Afficher le programme"
                      : ar
                        ? "وضع التركيز"
                        : en
                          ? "Focus mode"
                          : "Mode concentration"}
                  </span>
                </Link>
              )}
            </div>
            {extraLessonActions}
          </div>
        )}
      </header>
    </LessonStageContext.Provider>
  );
}
