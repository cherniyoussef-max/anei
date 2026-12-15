"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

type FullscreenElementWithWebkit = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type DocumentWithWebkitFullscreen = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  webkitFullscreenEnabled?: boolean;
};

/**
 * Manages unified full-screen state on the lesson stage container.
 * Uses native Fullscreen API when supported, and falls back to a CSS
 * immersive mode (with scroll lock and history back-button handling) when
 * element fullscreen is unavailable (e.g. iOS Safari).
 */
export function useStageFullscreen(
  stageRef: RefObject<HTMLElement | null>,
  options?: {
    onExitReturnFocusTo?: RefObject<HTMLElement | null>;
  },
) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isImmersive, setIsImmersive] = useState(false);
  const isImmersiveRef = useRef(false);
  const pushedHistoryRef = useRef(false);
  const savedOverflowRef = useRef<{ html: string; body: string } | null>(null);

  const returnFocusRef = options?.onExitReturnFocusTo;

  const restoreScrollLock = useCallback(() => {
    if (savedOverflowRef.current) {
      document.documentElement.style.overflow = savedOverflowRef.current.html;
      document.body.style.overflow = savedOverflowRef.current.body;
      savedOverflowRef.current = null;
    }
  }, []);

  const exitFullscreen = useCallback(
    async (opts?: { fromPopState?: boolean; restoreFocus?: boolean }) => {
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

      const wasImmersive = isImmersiveRef.current;
      isImmersiveRef.current = false;
      setIsImmersive(false);
      setIsFullscreen(false);
      restoreScrollLock();

      if (wasImmersive && pushedHistoryRef.current) {
        pushedHistoryRef.current = false;
        if (!opts?.fromPopState) {
          try {
            window.history.back();
          } catch {
            // Ignore history failures
          }
        }
      }

      if (opts?.restoreFocus !== false && returnFocusRef?.current) {
        const focusEl = returnFocusRef.current;
        requestAnimationFrame(() => {
          focusEl?.focus({ preventScroll: true });
        });
      }
    },
    [restoreScrollLock, returnFocusRef],
  );

  const enterImmersive = useCallback(() => {
    if (!savedOverflowRef.current) {
      savedOverflowRef.current = {
        html: document.documentElement.style.overflow,
        body: document.body.style.overflow,
      };
    }
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";

    if (!pushedHistoryRef.current) {
      try {
        const currentState =
          window.history.state && typeof window.history.state === "object"
            ? window.history.state
            : {};
        window.history.pushState(
          { ...currentState, aneiStageFullscreen: true },
          "",
          window.location.href,
        );
        pushedHistoryRef.current = true;
      } catch {
        pushedHistoryRef.current = false;
      }
    }

    isImmersiveRef.current = true;
    setIsImmersive(true);
    setIsFullscreen(true);
  }, []);

  const enterFullscreen = useCallback(async () => {
    const el = stageRef.current as FullscreenElementWithWebkit | null;
    if (!el) return;

    const doc = document as DocumentWithWebkitFullscreen;
    const canStandard = Boolean(
      doc.fullscreenEnabled && typeof el.requestFullscreen === "function",
    );
    const canWebkit = Boolean(
      doc.webkitFullscreenEnabled && typeof el.webkitRequestFullscreen === "function",
    );

    if (canStandard) {
      try {
        await el.requestFullscreen!();
        if (doc.fullscreenElement === el) {
          isImmersiveRef.current = false;
          setIsImmersive(false);
          setIsFullscreen(true);
          return;
        }
      } catch {
        // Fall through to webkit or CSS immersive mode
      }
    }

    if (canWebkit) {
      try {
        await el.webkitRequestFullscreen!();
        // WebKit/Blink may populate webkitFullscreenElement on the next frame
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });
        if (doc.webkitFullscreenElement === el || doc.fullscreenElement === el) {
          isImmersiveRef.current = false;
          setIsImmersive(false);
          setIsFullscreen(true);
          return;
        }
      } catch {
        // Fall through to CSS immersive mode
      }
    }

    enterImmersive();
  }, [enterImmersive, stageRef]);

  const toggleFullscreen = useCallback(async () => {
    if (isFullscreen) {
      await exitFullscreen();
    } else {
      await enterFullscreen();
    }
  }, [enterFullscreen, exitFullscreen, isFullscreen]);

  // Keep state synced with native fullscreenchange (e.g. user presses Esc in browser)
  useEffect(() => {
    const onFullscreenChange = () => {
      const doc = document as DocumentWithWebkitFullscreen;
      const el = stageRef.current;
      const nativeActive =
        Boolean(el) &&
        (doc.fullscreenElement === el || doc.webkitFullscreenElement === el);
      if (nativeActive) {
        if (isImmersiveRef.current) {
          isImmersiveRef.current = false;
          setIsImmersive(false);
          restoreScrollLock();
        }
        setIsFullscreen(true);
      } else if (!isImmersiveRef.current) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
    };
  }, [restoreScrollLock, stageRef]);

  // Handle browser / Android back button while in immersive mode
  useEffect(() => {
    const onPopState = () => {
      if (isImmersiveRef.current && pushedHistoryRef.current) {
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

  // Clean up scroll lock on unmount
  useEffect(() => {
    return () => {
      restoreScrollLock();
    };
  }, [restoreScrollLock]);

  return {
    isFullscreen,
    isImmersive,
    enterFullscreen,
    exitFullscreen,
    toggleFullscreen,
  };
}
