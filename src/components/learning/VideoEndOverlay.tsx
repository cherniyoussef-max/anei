"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, RotateCcw, X } from "lucide-react";
import type { Locale } from "@/types";
import { useAutoplayNextPreference, usePrefersReducedMotion } from "./useLessonVideoControls";

const COUNTDOWN_SECONDS = 5;
const RING_RADIUS = 20;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export type VideoOverlayMode = "up-next" | "ended" | null;

export function VideoEndOverlay({
  locale,
  open,
  mode,
  upNextTitle,
  completed = false,
  durationMinutes,
  thumbnailUrl,
  interactionTick = 0,
  countdownDisabled = false,
  onContinue,
  onReplay,
  onCancel,
  onCountdownCancelled,
}: {
  locale: Locale;
  open?: boolean;
  mode?: VideoOverlayMode;
  upNextTitle: string;
  completed?: boolean;
  durationMinutes?: number;
  thumbnailUrl?: string;
  interactionTick?: number;
  countdownDisabled?: boolean;
  onContinue: () => void;
  onReplay: () => void;
  onCancel: () => void;
  onCountdownCancelled?: () => void;
}) {
  const resolvedMode: VideoOverlayMode = mode !== undefined ? mode : open ? "ended" : null;
  if (!resolvedMode) return null;
  return (
    <VideoEndOverlayCard
      key={resolvedMode}
      locale={locale}
      mode={resolvedMode}
      upNextTitle={upNextTitle}
      completed={completed}
      durationMinutes={durationMinutes}
      thumbnailUrl={thumbnailUrl}
      interactionTick={interactionTick}
      countdownDisabled={countdownDisabled}
      onContinue={onContinue}
      onReplay={onReplay}
      onCancel={onCancel}
      onCountdownCancelled={onCountdownCancelled}
    />
  );
}

function VideoEndOverlayCard({
  locale,
  mode,
  upNextTitle,
  completed,
  durationMinutes,
  thumbnailUrl,
  interactionTick,
  countdownDisabled,
  onContinue,
  onReplay,
  onCancel,
  onCountdownCancelled,
}: {
  locale: Locale;
  mode: "up-next" | "ended";
  upNextTitle: string;
  completed: boolean;
  durationMinutes?: number;
  thumbnailUrl?: string;
  interactionTick: number;
  countdownDisabled: boolean;
  onContinue: () => void;
  onReplay: () => void;
  onCancel: () => void;
  onCountdownCancelled?: () => void;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const [autoplayNext] = useAutoplayNextPreference();
  const reducedMotion = usePrefersReducedMotion();
  const [secondsLeft, setSecondsLeft] = useState(COUNTDOWN_SECONDS);
  const [countdownCancelled, setCountdownCancelled] = useState(countdownDisabled);
  const initialInteractionTickRef = useRef(interactionTick);

  const onContinueRef = useRef(onContinue);
  useEffect(() => {
    onContinueRef.current = onContinue;
  }, [onContinue]);

  const onCancelledRef = useRef(onCountdownCancelled);
  useEffect(() => {
    onCancelledRef.current = onCountdownCancelled;
  }, [onCountdownCancelled]);

  // Any player interaction cancels the countdown automatically
  useEffect(() => {
    if (interactionTick !== initialInteractionTickRef.current) {
      setCountdownCancelled(true);
      onCancelledRef.current?.();
    }
  }, [interactionTick]);

  const counting = autoplayNext && !countdownDisabled && !countdownCancelled;

  useEffect(() => {
    if (!counting) return;
    if (secondsLeft <= 0) {
      onContinueRef.current();
      return;
    }
    const timer = setTimeout(() => {
      setSecondsLeft((prev) => prev - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [counting, secondsLeft]);

  const progress = Math.max(0, Math.min(1, secondsLeft / COUNTDOWN_SECONDS));
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progress);

  const upNextPrefix = ar ? "التالي:" : en ? "Up next:" : "Ensuite :";
  const continueLabel = ar ? "المتابعة الآن" : en ? "Continue now" : "Continuer maintenant";
  const replayLabel = ar ? "إعادة" : en ? "Replay" : "Revoir";
  const cancelLabel = ar ? "إلغاء" : en ? "Cancel" : "Annuler";

  const isUpNextToast = mode === "up-next";

  // Announced once via aria-live="polite" when overlay appears; never updated per second.
  const liveAnnouncement = counting
    ? ar
      ? `${upNextPrefix} ${upNextTitle}. الانتقال تلقائياً خلال 5 ثوانٍ.`
      : en
        ? `${upNextPrefix} ${upNextTitle}. Advancing in 5 seconds.`
        : `${upNextPrefix} ${upNextTitle}. Passage automatique dans 5 secondes.`
    : `${upNextPrefix} ${upNextTitle}.`;

  return (
    <div
      dir={ar ? "rtl" : "ltr"}
      className={isUpNextToast ? "lesson-player-upnext-toast" : "lesson-player-end-overlay"}
      data-testid={isUpNextToast ? "video-upnext-card" : "video-ended-next-prompt"}
      data-overlay-mode={mode}
      role="region"
      aria-label={`${upNextPrefix} ${upNextTitle}`}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <p className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </p>

      <div className={isUpNextToast ? "lesson-player-upnext-card" : "lesson-player-end-card"}>
        <div className="lesson-player-end-top">
          {counting && (
            <div className="lesson-countdown-ring-wrap" aria-hidden="true">
              {!reducedMotion && (
                <svg className="lesson-countdown-svg" viewBox="0 0 48 48" width="48" height="48">
                  <circle
                    className="lesson-countdown-track"
                    cx="24"
                    cy="24"
                    r={RING_RADIUS}
                    fill="none"
                    strokeWidth="3.5"
                  />
                  <circle
                    className="lesson-countdown-fill"
                    cx="24"
                    cy="24"
                    r={RING_RADIUS}
                    fill="none"
                    strokeWidth="3.5"
                    strokeDasharray={RING_CIRCUMFERENCE}
                    strokeDashoffset={strokeDashoffset}
                  />
                </svg>
              )}
              <span className="lesson-countdown-num" dir="ltr">
                {secondsLeft}
              </span>
            </div>
          )}

          {!isUpNextToast && thumbnailUrl && (
            <Image
              unoptimized
              src={thumbnailUrl}
              alt=""
              width={64}
              height={40}
              className="h-10 w-16 flex-none rounded-lg border border-white/15 object-cover"
            />
          )}

          <div className="lesson-player-end-copy">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="lesson-player-end-eyebrow">
                {upNextPrefix} {upNextTitle}
              </span>
              {!isUpNextToast && completed && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                  <CheckCircle2 size={12} aria-hidden="true" />
                  <span>{ar ? "تم إكمال الدرس" : en ? "Completed" : "Leçon terminée"}</span>
                </span>
              )}
            </div>
            {!isUpNextToast && (
              <strong className="lesson-player-end-title">{upNextTitle}</strong>
            )}
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
              {typeof durationMinutes === "number" && durationMinutes > 0 && (
                <span>
                  <span dir="ltr">{durationMinutes}</span> {ar ? "د" : "min"}
                </span>
              )}
              {counting && (
                <span className="lesson-player-end-sub" aria-hidden="true">
                  {ar
                    ? `خلال ${secondsLeft} ثوانٍ`
                    : en
                      ? `Starting in ${secondsLeft}s`
                      : `Dans ${secondsLeft} s`}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="lesson-player-end-actions">
          <button
            type="button"
            onClick={onContinue}
            className="lesson-player-end-cta"
            data-video-end-continue
          >
            <span>{continueLabel}</span>
            <ArrowRight size={15} className="rtl:-scale-x-100" aria-hidden="true" />
          </button>

          {!isUpNextToast && (
            <button
              type="button"
              onClick={onReplay}
              className="lesson-player-end-secondary"
              data-video-end-replay
            >
              <RotateCcw size={15} aria-hidden="true" />
              <span>{replayLabel}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setCountdownCancelled(true);
              onCancelledRef.current?.();
              onCancel();
            }}
            className="lesson-player-end-secondary"
            data-video-end-cancel
          >
            <X size={15} aria-hidden="true" />
            <span>{cancelLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
