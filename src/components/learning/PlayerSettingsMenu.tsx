"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Keyboard, Settings, Subtitles, X } from "lucide-react";
import type { Locale } from "@/types";
import { useAutoplayNextPreference } from "./useLessonVideoControls";
import { useLessonStageOptional } from "./LessonStageContext";

const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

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
  const [autoplayNext, setAutoplayNext] = useAutoplayNextPreference();
  const stageCtx = useLessonStageOptional();
  const setVideoOverlayLock = stageCtx?.setVideoOverlayLock;
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setVideoOverlayLock?.("settings", open);
    return () => {
      setVideoOverlayLock?.("settings", false);
    };
  }, [open, setVideoOverlayLock]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const speedOptions: number[] = [...SPEEDS];
  if (!speedOptions.includes(rate)) speedOptions.push(rate);
  speedOptions.sort((a, b) => a - b);

  return (
    <div ref={rootRef} className="lesson-player-settings-wrap">
      <button
        type="button"
        data-player-settings-toggle
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className={buttonClassName ?? "lesson-player-hud-btn"}
        aria-label={label("Paramètres du lecteur", "إعدادات المشغّل", "Player settings")}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={label("Paramètres", "الإعدادات", "Settings")}
      >
        <Settings size={17} aria-hidden="true" />
      </button>

      {open && (
        <div
          dir={ar ? "rtl" : "ltr"}
          role="dialog"
          aria-label={label("Paramètres du lecteur", "إعدادات المشغّل", "Player settings")}
          data-player-settings-sheet
          className="lesson-player-settings-sheet"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="lesson-player-settings-header">
            <strong>{label("Paramètres", "الإعدادات", "Settings")}</strong>
            <button
              type="button"
              onClick={() => setOpen(false)}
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
            <div className="lesson-player-speed-grid" role="group" aria-label={label("Vitesse de lecture", "سرعة التشغيل", "Playback speed")}>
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
                setOpen(false);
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
      )}
    </div>
  );
}
