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
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Focus,
  Layers,
  PlayCircle,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import type { Locale } from "@/types";
import { LessonStageContext, type LessonStageId } from "./LessonStageContext";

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
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "OPTION" || tag === "VIDEO") {
    return true;
  }
  return Boolean(target.closest('[role="slider"], [contenteditable="true"]'));
}

function getStickyHeaderOffset(): number {
  if (typeof document === "undefined") return 0;
  let stickyHeight = 0;
  const stickyCandidates = document.querySelectorAll<HTMLElement>(
    '.student-topbar-shell, .student-app > aside[role="alert"]',
  );
  stickyCandidates.forEach((node) => {
    const pos = getComputedStyle(node).position;
    if (pos === "sticky" || pos === "fixed") {
      stickyHeight += node.getBoundingClientRect().height;
    }
  });
  const desiredOffset = stickyHeight > 0 ? Math.ceil(stickyHeight + 6) : 70;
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
  videoPanel: ReactNode;
  recallPanel: ReactNode;
  quizPanel: ReactNode;
  placeholderPanel: ReactNode;
}) {
  const ar = locale === "ar";
  const en = locale === "en";

  const stages = useMemo<StageDefinition[]>(() => {
    const list: StageDefinition[] = [];
    if (hasVideo) {
      list.push({
        id: "video",
        tabId: "tab-lesson-video",
        panelId: "lesson-video",
        hash: "#lesson-video",
        label: ar ? "شاهد الفيديو" : en ? "Watch the video" : "Regarder la vidéo",
        shortLabel: ar ? "الفيديو" : en ? "Video" : "Vidéo",
      });
    }
    if (hasRecall) {
      list.push({
        id: "recall",
        tabId: "tab-lesson-recall",
        panelId: "stage-panel-recall",
        hash: "#lesson-recall",
        label: ar ? "استرجع" : en ? "Recall" : "Se rappeler",
        shortLabel: ar ? "البطاقات" : en ? "Flashcards" : "Se rappeler",
        count: recallCount > 0 ? recallCount : undefined,
      });
    }
    if (hasPractice) {
      list.push({
        id: "quiz",
        tabId: "tab-validation-quiz",
        panelId: "stage-panel-quiz",
        hash: "#validation-quiz",
        label: ar ? "تدرّب" : en ? "Practice" : "S’exercer",
        shortLabel: ar ? "الاختبار" : en ? "Quiz" : "S’exercer",
        count: quizCount > 0 ? quizCount : undefined,
      });
    }
    return list;
  }, [ar, en, hasPractice, hasRecall, hasVideo, quizCount, recallCount]);

  const [activeStage, setActiveStage] = useState<LessonStageId>(() => stages[0]?.id ?? "video");
  const [videoEndedPrompt, setVideoEndedPrompt] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const shellRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const videoPanelRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Partial<Record<LessonStageId, HTMLButtonElement | null>>>({});
  const swipeRef = useRef<SwipeSession | null>(null);

  useEffect(() => {
    if (!videoEndedPrompt) return;
    const panel = videoPanelRef.current;
    if (!panel) return;
    requestAnimationFrame(() => {
      panel.scrollTo({
        top: panel.scrollHeight,
        behavior: prefersReducedMotion() ? "instant" : "smooth",
      });
    });
  }, [videoEndedPrompt]);

  const activeIndex = Math.max(
    0,
    stages.findIndex((s) => s.id === activeStage),
  );
  const resolvedStage = stages[activeIndex]?.id ?? stages[0]?.id ?? "video";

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
            : "lesson-video";
      const el = document.getElementById(targetId);
      el?.focus({ preventScroll: true });
    });
  }, []);

  const scrollStageToTop = useCallback(() => {
    const shell = shellRef.current;
    if (!shell) return;
    shell.style.scrollMarginTop = `${getStickyHeaderOffset()}px`;
    requestAnimationFrame(() => {
      shell.scrollIntoView({
        block: "start",
        behavior: prefersReducedMotion() ? "instant" : "smooth",
      });
    });
  }, []);

  const goToStage = useCallback(
    (stage: LessonStageId, options?: { focusPanel?: boolean; scrollIntoView?: boolean }) => {
      if (!stages.some((s) => s.id === stage)) return;
      if (stage !== "video") {
        pauseActiveVideo();
      }
      if (stage !== "video") {
        setVideoEndedPrompt(false);
      }
      setActiveStage(stage);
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

  const notifyVideoEnded = useCallback(() => {
    if (nextStageAfterVideo) {
      setVideoEndedPrompt(true);
    }
  }, [nextStageAfterVideo]);

  const skipVideoToNextStage = useCallback(() => {
    if (nextStageAfterVideo) {
      goToStage(nextStageAfterVideo, { focusPanel: true, scrollIntoView: true });
    }
  }, [goToStage, nextStageAfterVideo]);

  const resolveHashToStage = useCallback(
    (hash: string): LessonStageId | null => {
      if (hash === "#lesson-video" && hasVideo) return "video";
      if (hash === "#lesson-recall" && hasRecall) return "recall";
      if (hash === "#validation-quiz" && hasPractice) return "quiz";
      return null;
    },
    [hasPractice, hasRecall, hasVideo],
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
      setVideoEndedPrompt(false);
      scrollStageToTop();
    };
    window.addEventListener("anei:seek-video", onSeekVideo);
    return () => window.removeEventListener("anei:seek-video", onSeekVideo);
  }, [hasVideo, scrollStageToTop]);

  // Keep track transform synchronized when activeIndex or locale changes
  useEffect(() => {
    const track = trackRef.current;
    if (!track || isDragging) return;
    track.style.transform = `translate3d(${baseTranslatePercent(activeIndex)}%, 0, 0)`;
  }, [activeIndex, baseTranslatePercent, isDragging]);

  const handleReplayVideo = useCallback(() => {
    setVideoEndedPrompt(false);
    const videoEl = viewportRef.current?.querySelector("video");
    if (videoEl) {
      videoEl.currentTime = 0;
      void videoEl.play().catch(() => undefined);
    }
  }, []);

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
    const wrapped = (nextIdx + stages.length) % stages.length;
    const nextStage = stages[wrapped];
    if (!nextStage) return;
    goToStage(nextStage.id);
    tabRefs.current[nextStage.id]?.focus();
  };

  const handleStageKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (stages.length <= 1) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (isInteractiveInputTarget(event.target)) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;

    const delta =
      event.key === "ArrowRight" ? (ar ? -1 : 1) : ar ? 1 : -1;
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
      goToStage,
      notifyVideoEnded,
      skipVideoToNextStage,
    }),
    [goToStage, hasPractice, hasRecall, notifyVideoEnded, resolvedStage, skipVideoToNextStage, stages],
  );

  const prevStage = activeIndex > 0 ? stages[activeIndex - 1] : null;
  const nextStage = activeIndex < stages.length - 1 ? stages[activeIndex + 1] : null;

  const getStageIcon = (id: LessonStageId) => {
    if (id === "video") return <PlayCircle size={15} aria-hidden="true" />;
    if (id === "recall") return <Layers size={15} aria-hidden="true" />;
    return <Sparkles size={15} aria-hidden="true" />;
  };

  return (
    <LessonStageContext.Provider value={contextValue}>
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
                {durationMinutes} {ar ? "د" : "min"}
              </span>
            </span>
          )}
        </div>
        <h1 className="course-lesson-heading">{lessonTitle}</h1>

        {(stages.length > 0 || hasTranscript || focusHref) && (
          <div className="course-lesson-flow-bar">
            {stages.length > 0 && (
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
                      <span>{stage.label}</span>
                      {typeof stage.count === "number" && (
                        <span className="course-lesson-tab-count" dir="ltr">
                          {stage.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {(hasTranscript || focusHref) && (
              <div className="course-lesson-toolbar-actions">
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
            )}
          </div>
        )}
      </header>

      {stages.length === 0 ? (
        <div id="lesson-video" className="course-player-container">
          {placeholderPanel}
        </div>
      ) : (
        <div
          ref={shellRef}
          className="lesson-stage-shell"
          data-lesson-id={lessonId}
          data-active-stage={resolvedStage}
          onKeyDown={handleStageKeyDown}
        >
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

                    {videoEndedPrompt && nextStageAfterVideo && (
                      <div
                        className="lesson-video-ended-prompt"
                        role="status"
                        aria-live="polite"
                        data-testid="video-ended-next-prompt"
                      >
                        <div className="lesson-video-ended-copy">
                          <strong>
                            {ar
                              ? "انتهى الفيديو"
                              : en
                                ? "Video complete"
                                : "Vidéo terminée"}
                          </strong>
                          <span>
                            {nextStageAfterVideo === "recall"
                              ? ar
                                ? "ثبّت المفاهيم الأساسية عبر بطاقات المراجعة."
                                : en
                                  ? "Lock in the key concepts with active recall flashcards."
                                  : "Ancrez les notions clés avec les cartes mémo."
                              : ar
                                ? "اختبر فهمك في التمرين التطبيقي."
                                : en
                                  ? "Check your understanding with the practice quiz."
                                  : "Vérifiez vos acquis avec le quiz d’entraînement."}
                          </span>
                        </div>
                        <div className="lesson-video-ended-actions">
                          <button
                            type="button"
                            className="lesson-video-ended-replay"
                            onClick={handleReplayVideo}
                          >
                            <RotateCcw size={14} aria-hidden="true" />
                            <span>{ar ? "إعادة" : en ? "Replay" : "Revoir"}</span>
                          </button>
                          <button
                            type="button"
                            className="lesson-video-ended-cta"
                            onClick={skipVideoToNextStage}
                          >
                            <span>
                              {nextStageAfterVideo === "recall"
                                ? ar
                                  ? "الانتقال إلى البطاقات"
                                  : en
                                    ? "Continue to flashcards"
                                    : "Continuer vers les cartes"
                                : ar
                                  ? "الانتقال إلى الاختبار"
                                  : en
                                    ? "Continue to quiz"
                                    : "Passer au quiz"}
                            </span>
                            <ArrowRight size={15} className="rtl:rotate-180" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="lesson-video-ended-dismiss"
                            aria-label={ar ? "إغلاق التنبيه" : en ? "Dismiss prompt" : "Fermer"}
                            onClick={() => setVideoEndedPrompt(false)}
                          >
                            <X size={15} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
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

          {stages.length > 1 && (
            <div
              className="lesson-stage-nav"
              aria-label={
                ar ? "التنقل بين مراحل الدرس" : en ? "Lesson stage navigation" : "Navigation des étapes de la leçon"
              }
            >
              <button
                type="button"
                className="lesson-stage-nav-btn"
                disabled={!prevStage}
                data-stage-nav="prev"
                onClick={() => prevStage && goToStage(prevStage.id, { focusPanel: true })}
              >
                <ChevronLeft size={16} className="rtl:rotate-180" aria-hidden="true" />
                {prevStage ? (
                  <>
                    <span className="lg:hidden">{prevStage.shortLabel}</span>
                    <span className="hidden lg:inline">
                      {`${ar ? "السابق:" : en ? "Previous:" : "Précédent :"} ${prevStage.shortLabel}`}
                    </span>
                  </>
                ) : (
                  <span>{ar ? "السابق" : en ? "Previous" : "Précédent"}</span>
                )}
              </button>

              <div className="lesson-stage-nav-status">
                <span className="lesson-stage-nav-step" dir="ltr">
                  {activeIndex + 1} / {stages.length}
                </span>
                <span className="lesson-stage-nav-hint">
                  {ar
                    ? "اسحب أفقياً أو استخدم الأسهم للتنقل"
                    : en
                      ? "Swipe or use arrow keys to switch"
                      : "Glissez ou utilisez ← → pour changer d’étape"}
                </span>
              </div>

              <button
                type="button"
                className="lesson-stage-nav-btn is-primary"
                disabled={!nextStage}
                data-stage-nav="next"
                onClick={() => nextStage && goToStage(nextStage.id, { focusPanel: true })}
              >
                {nextStage ? (
                  <>
                    <span className="lg:hidden">{nextStage.shortLabel}</span>
                    <span className="hidden lg:inline">
                      {`${ar ? "التالي:" : en ? "Next:" : "Suivant :"} ${nextStage.shortLabel}`}
                    </span>
                  </>
                ) : (
                  <span>{ar ? "التالي" : en ? "Next" : "Suivant"}</span>
                )}
                <ChevronRight size={16} className="rtl:rotate-180" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}
    </LessonStageContext.Provider>
  );
}
