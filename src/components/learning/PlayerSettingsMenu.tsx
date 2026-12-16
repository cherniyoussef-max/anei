"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Keyboard, Settings, Subtitles, X } from "lucide-react";
import type { Locale } from "@/types";
import { useAutoplayNextPreference } from "./useLessonVideoControls";
import { useLessonStageOptional } from "./LessonStageContext";

const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

type SheetLayout = {
  bottomSheet: boolean;
  openDownward: boolean;
  maxHeightPx: number | null;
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
  buttonClassName?: string;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const label = (fr: string, arabic: string, english: string) =>
    ar ? arabic : en ? english : fr;

  const [open, setOpen] = useState(false);
  const [sheetLayout, setSheetLayout] = useState<SheetLayout>({
    bottomSheet: false,
    openDownward: false,
    maxHeightPx: null,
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
      return { bottomSheet: false, openDownward: false, maxHeightPx: null };
    }
    const isFullscreen =
      stageIsFullscreen ||
      Boolean(document.fullscreenElement) ||
      Boolean(rootRef.current?.closest(".lesson-stage-shell.is-fullscreen, :fullscreen"));
    const stageEl = rootRef.current?.closest(
      ".lesson-video-stage, .lesson-player, .course-player-container",
    ) as HTMLElement | null;
    const stageRect = stageEl?.getBoundingClientRect();
    const triggerRect = triggerRef.current?.getBoundingClientRect();
    const isSmallViewport = window.matchMedia("(max-width: 640px)").matches;
    const videoHeight = stageRect?.height ?? 0;

    // On non-fullscreen small screens or compact video frames shorter than the sheet, open viewport bottom sheet
    if (!isFullscreen && (isSmallViewport || (videoHeight > 0 && videoHeight < 360))) {
      return { bottomSheet: true, openDownward: false, maxHeightPx: null };
    }

    // In-player panel (fullscreen or laptop): keep strictly inside video container & scroll internally
    if (stageRect && triggerRect) {
      const topReserve = isFullscreen ? 68 : 12;
      const spaceAbove = Math.floor(triggerRect.top - stageRect.top - topReserve);
      const spaceBelow = Math.floor(stageRect.bottom - triggerRect.bottom - 12);
      const openDownward = spaceAbove < 210 && spaceBelow > spaceAbove;
      const available = openDownward ? spaceBelow : spaceAbove;
      const maxHeightPx = Math.max(150, Math.min(420, available));
      return { bottomSheet: false, openDownward, maxHeightPx };
    }

    return { bottomSheet: false, openDownward: false, maxHeightPx: 340 };
  }, [stageIsFullscreen]);

  const closeMenu = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        triggerRef.current?.focus();
      });
    }
  }, []);

  useEffect(() => {
    setVideoOverlayLock?.("settings", open);
    return () => {
      setVideoOverlayLock?.("settings", false);
    };
  }, [open, setVideoOverlayLock]);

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
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelAnimationFrame(focusFirstItem);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [closeMenu, computeLayout, open]);

  const speedOptions: number[] = [...SPEEDS];
  if (!speedOptions.includes(rate)) speedOptions.push(rate);
  speedOptions.sort((a, b) => a - b);

  const sheetDialog = open ? (
    <div
      ref={sheetRef}
      dir={ar ? "rtl" : "ltr"}
      role="dialog"
      aria-modal={sheetLayout.bottomSheet ? "true" : undefined}
      aria-label={label("Paramètres du lecteur", "إعدادات المشغّل", "Player settings")}
      data-player-settings-sheet
      data-sheet-mode={sheetLayout.bottomSheet ? "bottom-sheet" : "in-player"}
      tabIndex={-1}
      style={
        !sheetLayout.bottomSheet && sheetLayout.maxHeightPx
          ? { maxHeight: `${sheetLayout.maxHeightPx}px` }
          : undefined
      }
      className={`lesson-player-settings-sheet${
        sheetLayout.bottomSheet ? " is-bottom-sheet" : ""
      }${sheetLayout.openDownward ? " is-open-downward" : ""}`}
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

      {open && sheetLayout.bottomSheet && typeof document !== "undefined"
        ? createPortal(
            <>
              <div
                className="lesson-player-settings-backdrop"
                data-player-settings-backdrop
                aria-hidden="true"
                onClick={(e) => {
                  e.stopPropagation();
                  closeMenu(true);
                }}
              />
              {sheetDialog}
            </>,
            document.body,
          )
        : sheetDialog}
    </div>
  );
}
