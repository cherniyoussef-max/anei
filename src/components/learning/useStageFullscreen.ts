"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import {
  clearCourseFullscreenPersisted,
  emitCourseFullscreenChange,
  hasPersistedCourseFullscreen,
  markCourseFullscreenPersisted,
  subscribeCourseFullscreen,
  useCourseFullscreenHostOptional,
} from "./CourseFullscreenHost";

type FullscreenElementWithWebkit = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type DocumentWithWebkitFullscreen = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  webkitFullscreenEnabled?: boolean;
};

type FullscreenMode = "none" | "native" | "immersive";

// Shared across LessonStageWorkspace remounts within the same course session
// so scroll-lock restore and Escape/back handling remain exact across Lesson 1 -> Lesson 2.
let savedOverflow: { html: string; body: string } | null = null;
let pushedHistoryHref: string | null = null;
let nativeFullscreenActiveFlag = false;

function lockBodyScroll(): void {
  if (typeof document === "undefined") return;
  if (!savedOverflow) {
    savedOverflow = {
      html: document.documentElement.style.overflow,
      body: document.body.style.overflow,
    };
  }
  document.documentElement.style.overflow = "hidden";
  document.body.style.overflow = "hidden";
}

function restoreBodyScroll(): void {
  if (typeof document === "undefined") return;
  if (savedOverflow) {
    document.documentElement.style.overflow = savedOverflow.html;
    document.body.style.overflow = savedOverflow.body;
    savedOverflow = null;
  }
}

/**
 * Manages unified full-screen state on the lesson stage container (and its persistent
 * course wrapper when inside `[slug]/layout.tsx`).
 * Uses native Fullscreen API when supported, falls back to a CSS immersive mode on iOS/mobile,
 * and preserves the full-screen state seamlessly across lesson-to-lesson navigation.
 */
export function useStageFullscreen(
  stageRef: RefObject<HTMLElement | null>,
  options?: {
    onExitReturnFocusTo?: RefObject<HTMLElement | null>;
  },
) {
  const hostCtx = useCourseFullscreenHostOptional();
  const courseSlug = hostCtx?.courseSlug;
  const returnFocusRef = options?.onExitReturnFocusTo;

  const getModeSnapshot = useCallback((): FullscreenMode => {
    if (typeof document === "undefined") return "none";
    const doc = document as DocumentWithWebkitFullscreen;
    const nativeEl = doc.fullscreenElement || doc.webkitFullscreenElement;
    const hostEl = hostCtx ? hostCtx.hostRef.current : null;
    const stageEl = stageRef.current;
    if (nativeEl && (nativeEl === hostEl || nativeEl === stageEl)) {
      return "native";
    }
    if (hasPersistedCourseFullscreen(courseSlug)) {
      return "immersive";
    }
    return "none";
  }, [courseSlug, hostCtx, stageRef]);

  const mode = useSyncExternalStore<FullscreenMode>(
    subscribeCourseFullscreen,
    getModeSnapshot,
    () => "none",
  );

  const isFullscreen = mode !== "none";
  const isImmersive = mode === "immersive";
  const isImmersiveRef = useRef(isImmersive);
  useEffect(() => {
    isImmersiveRef.current = isImmersive;
  }, [isImmersive]);

  const exitFullscreen = useCallback(
    async (opts?: { fromPopState?: boolean; restoreFocus?: boolean }) => {
      const wasImmersive = isImmersiveRef.current;
      nativeFullscreenActiveFlag = false;
      clearCourseFullscreenPersisted();
      restoreBodyScroll();

      const doc = document as DocumentWithWebkitFullscreen;
      const nativeEl = doc.fullscreenElement || doc.webkitFullscreenElement;
      if (nativeEl) {
        try {
          if (doc.exitFullscreen) {
            await doc.exitFullscreen();
          } else if (doc.webkitExitFullscreen) {
            await doc.webkitExitFullscreen();
          }
        } catch {
          // Ignore exit errors and proceed with local state cleanup
        }
      }

      if (wasImmersive && pushedHistoryHref) {
        const canPopCurrentEntry =
          !opts?.fromPopState &&
          typeof window !== "undefined" &&
          pushedHistoryHref === window.location.href &&
          Boolean(
            (window.history.state as { aneiStageFullscreen?: boolean } | null)?.aneiStageFullscreen,
          );
        pushedHistoryHref = null;
        if (canPopCurrentEntry) {
          try {
            window.history.back();
          } catch {
            // Ignore history failures
          }
        }
      } else {
        pushedHistoryHref = null;
      }

      emitCourseFullscreenChange();

      if (opts?.restoreFocus !== false && returnFocusRef?.current) {
        const focusEl = returnFocusRef.current;
        requestAnimationFrame(() => {
          focusEl?.focus({ preventScroll: true });
        });
      }
    },
    [returnFocusRef],
  );

  const enterImmersive = useCallback(() => {
    nativeFullscreenActiveFlag = false;
    lockBodyScroll();

    if (typeof window !== "undefined") {
      const currentState =
        window.history.state && typeof window.history.state === "object"
          ? (window.history.state as Record<string, unknown>)
          : {};
      if (!currentState.aneiStageFullscreen || pushedHistoryHref !== window.location.href) {
        try {
          window.history.pushState(
            { ...currentState, aneiStageFullscreen: true },
            "",
            window.location.href,
          );
          pushedHistoryHref = window.location.href;
        } catch {
          pushedHistoryHref = null;
        }
      }
    }

    markCourseFullscreenPersisted(courseSlug);
  }, [courseSlug]);

  const enterFullscreen = useCallback(async () => {
    const hostEl = hostCtx ? hostCtx.hostRef.current : null;
    const targetEl = (hostEl ?? stageRef.current) as FullscreenElementWithWebkit | null;
    if (!targetEl) return;

    const doc = document as DocumentWithWebkitFullscreen;
    const canStandard = Boolean(
      doc.fullscreenEnabled && typeof targetEl.requestFullscreen === "function",
    );
    const canWebkit = Boolean(
      doc.webkitFullscreenEnabled && typeof targetEl.webkitRequestFullscreen === "function",
    );

    if (canStandard) {
      try {
        await targetEl.requestFullscreen!();
        if (doc.fullscreenElement === targetEl) {
          nativeFullscreenActiveFlag = true;
          restoreBodyScroll();
          markCourseFullscreenPersisted(courseSlug);
          return;
        }
      } catch {
        // Fall through to webkit or CSS immersive mode
      }
    }

    if (canWebkit) {
      try {
        await targetEl.webkitRequestFullscreen!();
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });
        if (doc.webkitFullscreenElement === targetEl || doc.fullscreenElement === targetEl) {
          nativeFullscreenActiveFlag = true;
          restoreBodyScroll();
          markCourseFullscreenPersisted(courseSlug);
          return;
        }
      } catch {
        // Fall through to CSS immersive mode
      }
    }

    enterImmersive();
  }, [courseSlug, enterImmersive, hostCtx, stageRef]);

  const toggleFullscreen = useCallback(async () => {
    if (isFullscreen) {
      await exitFullscreen();
    } else {
      await enterFullscreen();
    }
  }, [enterFullscreen, exitFullscreen, isFullscreen]);

  // Ensure document attributes and scroll lock match restored fullscreen mode on mount / lesson change
  useEffect(() => {
    if (mode === "immersive") {
      document.documentElement.dataset.lessonFullscreen = "true";
      lockBodyScroll();
    } else if (mode === "native") {
      document.documentElement.dataset.lessonFullscreen = "true";
      restoreBodyScroll();
    } else {
      delete document.documentElement.dataset.lessonFullscreen;
      restoreBodyScroll();
    }
  }, [mode]);

  // Keep state synced with browser native fullscreen exit (e.g. pressing native browser Esc)
  useEffect(() => {
    const onFullscreenChange = () => {
      const doc = document as DocumentWithWebkitFullscreen;
      const nativeEl = doc.fullscreenElement || doc.webkitFullscreenElement;
      const hostEl = hostCtx ? hostCtx.hostRef.current : null;
      const stageEl = stageRef.current;
      const isOurs = Boolean(nativeEl && (nativeEl === hostEl || nativeEl === stageEl));

      if (isOurs) {
        nativeFullscreenActiveFlag = true;
        restoreBodyScroll();
        markCourseFullscreenPersisted(courseSlug);
      } else if (nativeFullscreenActiveFlag) {
        nativeFullscreenActiveFlag = false;
        clearCourseFullscreenPersisted();
        restoreBodyScroll();
        pushedHistoryHref = null;
        emitCourseFullscreenChange();
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
    };
  }, [courseSlug, hostCtx, stageRef]);

  // Handle browser / Android back button while in immersive mode
  useEffect(() => {
    const onPopState = () => {
      if (isImmersiveRef.current) {
        void exitFullscreen({ fromPopState: true });
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [exitFullscreen]);

  // Handle Escape key in both native and CSS immersive modes
  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void exitFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [exitFullscreen, isFullscreen]);

  return {
    isFullscreen,
    isImmersive,
    enterFullscreen,
    exitFullscreen,
    toggleFullscreen,
  };
}
