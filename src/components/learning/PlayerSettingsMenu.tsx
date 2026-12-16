"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Keyboard, Settings, Subtitles, X } from "lucide-react";
import type { Locale } from "@/types";
import { useAutoplayNextPreference } from "./useLessonVideoControls";
import { useLessonStageOptional } from "./LessonStageContext";

const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;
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

export function PlayerSettingsMenu({
  locale,
  rate,
  onRateChange,
  hasCaptions = false,
  captionsOn = false,
  onToggleCaptions,
  qualities,
  quality,
  onQualityChange,
  onOpenShortcuts,
  onMenuOpenChange,
  buttonClassName,
}: {
  locale: Locale;
  rate: number;
  onRateChange: (rate: number) => void;
  hasCaptions?: boolean;
  captionsOn?: boolean;
  onToggleCaptions?: () => void;
  qualities?: Array<{ label: string; index: number }>;
  quality?: number;
  onQualityChange?: (index: number) => void;
  onOpenShortcuts?: () => void;
  onMenuOpenChange?: (open: boolean) => void;
  buttonClassName?: string;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const label = (fr: string, arabic: string, english: string) =>
    ar ? arabic : en ? english : fr;

  const [open, setOpen] = useState(false);
  const [sheetLayout, setSheetLayout] = useState<SheetLayout>({
    variant: "popover",
    maxHeightPx: 340,
  });
  const [autoplayNext, setAutoplayNext] = useAutoplayNextPreference();
  const stageCtx = useLessonStageOptional();
  const setVideoOverlayLock = stageCtx?.setVideoOverlayLock;
  const stageIsFullscreen = stageCtx?.isFullscreen ?? false;
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  const computeLayout = useCallback((): SheetLayout => {
    if (typeof window === "undefined") {
      return { variant: "popover", maxHeightPx: 340 };
    }
    const { vw, vh } = getViewportSize();
    const isPortrait = vh > vw;
    const isFullscreen =
      stageIsFullscreen ||
      Boolean(document.fullscreenElement) ||
      Boolean(rootRef.current?.closest(".lesson-stage-shell.is-fullscreen, :fullscreen"));
    const stageEl = rootRef.current?.closest(
      ".lesson-video-stage, .lesson-player, .course-player-container",
    ) as HTMLElement | null;
    const stageRect = stageEl?.getBoundingClientRect();
    const triggerRect = triggerRef.current?.getBoundingClientRect();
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
  }, [stageIsFullscreen]);

  const closeMenu = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    onMenuOpenChange?.(false);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        triggerRef.current?.focus();
      });
    }
  }, [onMenuOpenChange]);

  useEffect(() => {
    setVideoOverlayLock?.("settings", open);
    return () => {
      setVideoOverlayLock?.("settings", false);
    };
  }, [open, setVideoOverlayLock]);

  // Measure and clamp rendered sheet inside visual viewport safe bounds
  useLayoutEffect(() => {
    if (!open || !sheetRef.current) return;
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
  }, [open, sheetLayout]);

  useEffect(() => {
    if (!open) return;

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
      if (rootRef.current?.contains(target) || sheetRef.current?.contains(target)) {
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
  }, [closeMenu, computeLayout, open]);

  const speedOptions: number[] = [...SPEEDS];
  if (!speedOptions.includes(rate)) speedOptions.push(rate);
  speedOptions.sort((a, b) => a - b);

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

  const sheetDialog = open ? (
    <div
      ref={sheetRef}
      dir={ar ? "rtl" : "ltr"}
      role="dialog"
      aria-modal={isBottomSheet ? "true" : undefined}
      aria-label={label("Paramètres du lecteur", "إعدادات المشغّل", "Player settings")}
      data-player-settings-sheet
      data-sheet-mode={isBottomSheet ? "bottom-sheet" : isSidePanel ? "side-panel" : "in-player"}
      data-sheet-variant={sheetLayout.variant}
      tabIndex={-1}
      style={sheetStyle}
      className={`lesson-player-settings-sheet${
        isBottomSheet ? " is-bottom-sheet" : ""
      }${isSidePanel ? " is-side-panel" : ""}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="lesson-player-settings-header">
        <strong>{label("Paramètres", "الإعدادات", "Settings")}</strong>
        <button
          type="button"
          onClick={() => closeMenu(true)}
          className="lesson-player-settings-close"
          aria-label={label("Fermer", "إغلاق", "Close")}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="lesson-player-settings-section">
        <span className="lesson-player-settings-label">
          {label("Vitesse de lecture", "سرعة التشغيل", "Playback speed")}
        </span>
        <div
          className="lesson-player-speed-grid"
          role="group"
          aria-label={label("Vitesse de lecture", "سرعة التشغيل", "Playback speed")}
        >
          {speedOptions.map((value) => {
            const active = Math.abs(rate - value) < 0.01;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                onClick={() => onRateChange(value)}
                className={`lesson-player-speed-chip${active ? " is-active" : ""}`}
                dir="ltr"
              >
                {value}×
              </button>
            );
          })}
        </div>
      </div>

      {hasCaptions && onToggleCaptions && (
        <button
          type="button"
          role="switch"
          aria-checked={captionsOn}
          data-settings-captions-toggle
          onClick={() => onToggleCaptions()}
          className="lesson-player-settings-row"
        >
          <span className="lesson-player-settings-row-text">
            <Subtitles size={16} aria-hidden="true" />
            <span>{label("Sous-titres", "الترجمة النصية", "Captions")}</span>
          </span>
          <span className={`lesson-player-switch${captionsOn ? " is-on" : ""}`} aria-hidden="true">
            {captionsOn ? <Check size={12} /> : null}
          </span>
        </button>
      )}

      <button
        type="button"
        role="switch"
        aria-checked={autoplayNext}
        data-settings-autoplay-toggle
        onClick={() => setAutoplayNext(!autoplayNext)}
        className="lesson-player-settings-row"
      >
        <span className="lesson-player-settings-row-text">
          <span>{label("Enchaînement automatique", "الانتقال التلقائي", "Autoplay next")}</span>
        </span>
        <span className={`lesson-player-switch${autoplayNext ? " is-on" : ""}`} aria-hidden="true">
          {autoplayNext ? <Check size={12} /> : null}
        </span>
      </button>

      {qualities && qualities.length > 1 && onQualityChange && (
        <div className="lesson-player-settings-section">
          <label className="lesson-player-settings-label" htmlFor="stream-quality-select">
            {label("Qualité vidéo", "جودة الفيديو", "Video quality")}
          </label>
          <select
            id="stream-quality-select"
            className="lesson-player-quality-select"
            value={quality ?? -1}
            onChange={(e) => onQualityChange(Number(e.currentTarget.value))}
          >
            <option value={-1}>{label("Automatique", "تلقائية", "Auto")}</option>
            {qualities.map((level) => (
              <option key={level.index} value={level.index}>
                {level.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {onOpenShortcuts && (
        <button
          type="button"
          onClick={() => {
            closeMenu(false);
            onOpenShortcuts();
          }}
          className="lesson-player-settings-row hidden sm:flex"
        >
          <span className="lesson-player-settings-row-text">
            <Keyboard size={16} aria-hidden="true" />
            <span>{label("Raccourcis clavier", "اختصارات لوحة المفاتيح", "Keyboard shortcuts")}</span>
          </span>
        </button>
      )}
    </div>
  ) : null;

  const portalTarget =
    typeof document !== "undefined"
      ? ((document.fullscreenElement as HTMLElement | null) ?? document.body)
      : null;

  return (
    <div ref={rootRef} className="lesson-player-settings-wrap">
      <button
        ref={triggerRef}
        type="button"
        data-player-settings-toggle
        onClick={(e) => {
          e.stopPropagation();
          if (open) {
            closeMenu(true);
          } else {
            setSheetLayout(computeLayout());
            setOpen(true);
            onMenuOpenChange?.(true);
          }
        }}
        className={buttonClassName ?? "lesson-player-hud-btn"}
        aria-label={label("Paramètres du lecteur", "إعدادات المشغّل", "Player settings")}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={label("Paramètres", "الإعدادات", "Settings")}
      >
        <Settings size={17} aria-hidden="true" />
      </button>

      {open && portalTarget
        ? createPortal(
            <>
              {(isBottomSheet || isSidePanel) && (
                <div
                  className="lesson-player-settings-backdrop"
                  data-player-settings-backdrop
                  aria-hidden="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeMenu(true);
                  }}
                />
              )}
              {sheetDialog}
            </>,
            portalTarget,
          )
        : null}
    </div>
  );
}
