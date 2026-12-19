"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { Locale } from "@/types";
import styles from "./player/player.module.css";
import { useLessonStageOptional } from "./LessonStageContext";

const EDGE_MARGIN_PX = 10;

type SheetVariant = "bottom-sheet" | "side-panel" | "popover";

type SheetLayout = {
  variant: SheetVariant;
  maxHeightPx: number;
  fixedStyle?: {
    top?: number;
    bottom?: number;
    left?: number;
    right?: number;
    width?: number;
  };
};

function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => {
    const st = getComputedStyle(el);
    return st.display !== "none" && st.visibility !== "hidden";
  });
}

function getViewportSize() {
  const vv = window.visualViewport;
  return {
    vw: Math.floor(vv?.width ?? window.innerWidth),
    vh: Math.floor(vv?.height ?? window.innerHeight),
  };
}

function computeSheetLayout(trigger: HTMLElement | null, stageIsFullscreen: boolean): SheetLayout {
  if (typeof window === "undefined") {
    return { variant: "popover", maxHeightPx: 340 };
  }
  const { vw, vh } = getViewportSize();
  const isPortrait = vh > vw;
  const isFullscreen =
    stageIsFullscreen ||
    Boolean(document.fullscreenElement) ||
    Boolean(trigger?.closest(".lesson-stage-shell.is-fullscreen, :fullscreen"));
  const stageEl = trigger?.closest(
    ".lesson-video-stage, .lesson-player, .course-player-container",
  ) as HTMLElement | null;
  const stageRect = stageEl?.getBoundingClientRect();
  const triggerRect = trigger?.getBoundingClientRect();
  const videoHeight = stageRect?.height ?? 0;
  const isCompactPhone = vw <= 767;

  // Portrait mobile (normal or fullscreen) or compact inline video: bottom sheet
  if ((isPortrait && isCompactPhone) || (!isFullscreen && (vw <= 640 || (videoHeight > 0 && videoHeight < 360)))) {
    return {
      variant: "bottom-sheet",
      maxHeightPx: Math.max(180, Math.floor(vh * 0.78)),
    };
  }

  // Landscape phone or Fullscreen: side panel inside safe area, scrollable if short
  if (isFullscreen || (!isPortrait && vh <= 560)) {
    const width = Math.min(308, Math.max(220, vw - EDGE_MARGIN_PX * 2));
    const maxHeightPx = Math.max(160, vh - EDGE_MARGIN_PX * 2);
    const anchorRight = triggerRect ? triggerRect.left > vw * 0.4 : true;
    const left = anchorRight
      ? Math.max(EDGE_MARGIN_PX, vw - EDGE_MARGIN_PX - width)
      : EDGE_MARGIN_PX;
    return {
      variant: "side-panel",
      maxHeightPx,
      fixedStyle: {
        top: EDGE_MARGIN_PX,
        left,
        width,
      },
    };
  }

  // Laptop/Desktop non-fullscreen: anchored popover clamped strictly within viewport
  const width = Math.min(296, vw - EDGE_MARGIN_PX * 2);
  if (triggerRect) {
    const spaceAbove = Math.floor(triggerRect.top - EDGE_MARGIN_PX - 8);
    const spaceBelow = Math.floor(vh - triggerRect.bottom - EDGE_MARGIN_PX - 8);
    const openDownward = spaceAbove < 210 && spaceBelow > spaceAbove;
    const maxHeightPx = Math.max(150, Math.min(400, openDownward ? spaceBelow : spaceAbove));
    const idealLeft = triggerRect.right - width;
    const left = Math.max(EDGE_MARGIN_PX, Math.min(vw - EDGE_MARGIN_PX - width, idealLeft));
    if (openDownward) {
      return {
        variant: "popover",
        maxHeightPx,
        fixedStyle: {
          top: Math.max(EDGE_MARGIN_PX, Math.round(triggerRect.bottom + 8)),
          left: Math.round(left),
          width,
        },
      };
    }
    return {
      variant: "popover",
      maxHeightPx,
      fixedStyle: {
        bottom: Math.max(EDGE_MARGIN_PX, Math.round(vh - triggerRect.top + 8)),
        left: Math.round(left),
        width,
      },
    };
  }

  return { variant: "popover", maxHeightPx: Math.min(340, vh - EDGE_MARGIN_PX * 2) };
}

export function PlayerSettingsMenu({
  locale, title, trigger, onClose, children,
}: {
  locale: Locale;
  title: string;
  trigger: HTMLElement | null;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const label = (fr: string, arabic: string, english: string) =>
    ar ? arabic : en ? english : fr;

  const stageCtx = useLessonStageOptional();
  const setVideoOverlayLock = stageCtx?.setVideoOverlayLock;
  const stageIsFullscreen = stageCtx?.isFullscreen ?? false;

  const sheetRef = useRef<HTMLDivElement>(null);

  // The sheet only mounts after a click, so the first layout can be measured right away.
  const computeLayout = useCallback(() => computeSheetLayout(trigger, stageIsFullscreen), [stageIsFullscreen, trigger]);
  const [sheetLayout, setSheetLayout] = useState<SheetLayout>(computeLayout);

  const closeMenu = useCallback((restoreFocus: boolean) => {
    onClose();
    if (restoreFocus) {
      requestAnimationFrame(() => {
        trigger?.focus();
      });
    }
  }, [onClose, trigger]);

  useEffect(() => {
    setVideoOverlayLock?.("settings", true);
    return () => {
      setVideoOverlayLock?.("settings", false);
    };
  }, [setVideoOverlayLock]);

  // Measure and clamp rendered sheet inside visual viewport safe bounds
  useLayoutEffect(() => {
    if (!sheetRef.current) return;
    const sheet = sheetRef.current;
    if (sheetLayout.variant === "bottom-sheet") return;
    const { vw, vh } = getViewportSize();
    const rect = sheet.getBoundingClientRect();

    if (rect.right > vw - EDGE_MARGIN_PX) {
      const nextLeft = Math.max(EDGE_MARGIN_PX, vw - EDGE_MARGIN_PX - rect.width);
      sheet.style.left = `${Math.round(nextLeft)}px`;
      sheet.style.right = "auto";
    } else if (rect.left < EDGE_MARGIN_PX) {
      sheet.style.left = `${EDGE_MARGIN_PX}px`;
      sheet.style.right = "auto";
    }

    const updated = sheet.getBoundingClientRect();
    if (updated.bottom > vh - EDGE_MARGIN_PX) {
      if (sheetLayout.variant === "side-panel") {
        sheet.style.top = `${EDGE_MARGIN_PX}px`;
        sheet.style.maxHeight = `${Math.max(150, vh - EDGE_MARGIN_PX * 2)}px`;
      } else {
        const overflow = updated.bottom - (vh - EDGE_MARGIN_PX);
        const nextTop = Math.max(EDGE_MARGIN_PX, updated.top - overflow);
        sheet.style.top = `${Math.round(nextTop)}px`;
        sheet.style.bottom = "auto";
        sheet.style.maxHeight = `${Math.max(150, vh - EDGE_MARGIN_PX - nextTop)}px`;
      }
    } else if (updated.top < EDGE_MARGIN_PX) {
      sheet.style.top = `${EDGE_MARGIN_PX}px`;
      sheet.style.bottom = "auto";
      sheet.style.maxHeight = `${Math.max(150, vh - EDGE_MARGIN_PX * 2)}px`;
    }
  }, [sheetLayout]);

  useEffect(() => {

    const focusFirstItem = requestAnimationFrame(() => {
      const focusables = getFocusableElements(sheetRef.current);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        sheetRef.current?.focus();
      }
    });

    const onResize = () => {
      setSheetLayout(computeLayout());
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      // The trigger toggles the menu itself on click.
      if (sheetRef.current?.contains(target) || trigger?.contains(target)) {
        return;
      }
      closeMenu(true);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
        return;
      }
      if (event.key === "Tab" && sheetRef.current) {
        const focusables = getFocusableElements(sheetRef.current);
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (!active || !sheetRef.current.contains(active)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        } else if (event.shiftKey && active === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("resize", onResize);
    window.visualViewport?.addEventListener("resize", onResize);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelAnimationFrame(focusFirstItem);
      window.removeEventListener("resize", onResize);
      window.visualViewport?.removeEventListener("resize", onResize);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [closeMenu, computeLayout, trigger]);

  const isBottomSheet = sheetLayout.variant === "bottom-sheet";
  const isSidePanel = sheetLayout.variant === "side-panel";

  const sheetStyle: React.CSSProperties = {
    maxHeight: `${sheetLayout.maxHeightPx}px`,
    ...(isBottomSheet
      ? undefined
      : {
          position: "fixed",
          top: sheetLayout.fixedStyle?.top !== undefined ? `${sheetLayout.fixedStyle.top}px` : "auto",
          bottom: sheetLayout.fixedStyle?.bottom !== undefined ? `${sheetLayout.fixedStyle.bottom}px` : "auto",
          left: sheetLayout.fixedStyle?.left !== undefined ? `${sheetLayout.fixedStyle.left}px` : "auto",
          right: sheetLayout.fixedStyle?.right !== undefined ? `${sheetLayout.fixedStyle.right}px` : "auto",
          width: sheetLayout.fixedStyle?.width ? `${sheetLayout.fixedStyle.width}px` : undefined,
          zIndex: 155,
        }),
  };

  const sheetDialog = (
    <div
      ref={sheetRef}
      dir={ar ? "rtl" : "ltr"}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-player-settings-sheet
      data-sheet-mode={isBottomSheet ? "bottom-sheet" : isSidePanel ? "side-panel" : "in-player"}
      data-sheet-variant={sheetLayout.variant}
      tabIndex={-1}
      style={sheetStyle}
      className={`${styles.sheet} lesson-player-settings-sheet${
        isBottomSheet ? " is-bottom-sheet" : ""
      }${isSidePanel ? " is-side-panel" : ""}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="lesson-player-settings-header">
        <strong>{title}</strong>
        <button
          type="button"
          onClick={() => closeMenu(true)}
          className="lesson-player-settings-close"
          aria-label={label("Fermer", "إغلاق", "Close")}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      {children}
    </div>
  );

  return createPortal(
    <>
      {(isBottomSheet || isSidePanel) && <div className={`${styles.backdrop} lesson-player-settings-backdrop`}
        data-player-settings-backdrop aria-hidden="true"
        onClick={(event) => { event.stopPropagation(); closeMenu(true); }} />}
      {sheetDialog}
    </>,
    document.fullscreenElement ?? document.body,
  );
}
