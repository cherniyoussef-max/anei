"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import type { TranscriptCue } from "@/lib/lesson-transcript";

type Transcript = { language: string; cues: TranscriptCue[] };

export const AUTOPLAY_NEXT_STORAGE_KEY = "anei:lesson-autoplay-next";
const AUTOPLAY_PREF_EVENT = "anei:autoplay-pref-change";
const AUTOPLAY_NEXT_START_STORAGE_KEY = "anei:lesson-autoplay-start";

export function isVideoNearEnd(currentTime: number, duration: number): boolean {
  if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0) {
    return false;
  }
  if (duration > 11) {
    return currentTime >= duration - 10;
  }
  // Short demo clips (e.g. 5s): trigger in the final 40% (never at t=0)
  const threshold = Math.max(1, duration - Math.min(10, duration * 0.4));
  return currentTime > 0 && currentTime >= threshold;
}

export function readAutoplayNextPreference(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(AUTOPLAY_NEXT_STORAGE_KEY);
    if (raw === "false" || raw === "0") return false;
    return true;
  } catch {
    return true;
  }
}

export function clearNextLessonVideoAutoplay(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(AUTOPLAY_NEXT_START_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function requestNextLessonVideoAutoplay(): void {
  if (typeof window === "undefined") return;
  if (!readAutoplayNextPreference()) {
    clearNextLessonVideoAutoplay();
    return;
  }
  try {
    window.sessionStorage.setItem(AUTOPLAY_NEXT_START_STORAGE_KEY, String(Date.now()));
  } catch {
    // Ignore storage access errors
  }
}

export function hasPendingNextLessonAutoplay(): boolean {
  if (typeof window === "undefined") return false;
  if (!readAutoplayNextPreference()) return false;
  try {
    const raw = window.sessionStorage.getItem(AUTOPLAY_NEXT_START_STORAGE_KEY);
    if (!raw) return false;
    const ts = Number.parseInt(raw, 10);
    if (!Number.isFinite(ts) || Date.now() - ts > 60_000) {
      window.sessionStorage.removeItem(AUTOPLAY_NEXT_START_STORAGE_KEY);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function writeAutoplayNextPreference(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AUTOPLAY_NEXT_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage quota / privacy mode errors
  }
  if (!enabled) {
    clearNextLessonVideoAutoplay();
  }
  window.dispatchEvent(new CustomEvent(AUTOPLAY_PREF_EVENT, { detail: { enabled } }));
}

function subscribeAutoplayPref(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === AUTOPLAY_NEXT_STORAGE_KEY || event.key === null) callback();
  };
  window.addEventListener(AUTOPLAY_PREF_EVENT, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(AUTOPLAY_PREF_EVENT, callback);
    window.removeEventListener("storage", onStorage);
  };
}

export function useAutoplayNextPreference(): [boolean, (enabled: boolean) => void] {
  const enabled = useSyncExternalStore(
    subscribeAutoplayPref,
    readAutoplayNextPreference,
    () => true,
  );

  const update = useCallback((next: boolean) => {
    writeAutoplayNextPreference(next);
  }, []);

  return [enabled, update];
}

function subscribeReducedMotion(callback: () => void) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", callback);
  return () => mq.removeEventListener("change", callback);
}

function getReducedMotionSnapshot() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, getReducedMotionSnapshot, () => false);
}

export const DOUBLE_TAP_HINT_STORAGE_KEY = "anei:double-tap-hint-seen";

export function isTouchCapableDevice(): boolean {
  if (typeof window === "undefined") return false;
  return (
    "ontouchstart" in window ||
    (typeof navigator !== "undefined" && navigator.maxTouchPoints > 0) ||
    Boolean(window.matchMedia?.("(any-pointer: coarse)").matches)
  );
}

export function hasSeenDoubleTapHint(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(DOUBLE_TAP_HINT_STORAGE_KEY) === "1";
  } catch {
    return true;
  }
}

export function markDoubleTapHintSeen(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DOUBLE_TAP_HINT_STORAGE_KEY, "1");
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

export function triggerHapticTick(): void {
  if (typeof window === "undefined" || typeof navigator === "undefined") return;
  if (typeof navigator.vibrate !== "function") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  try {
    navigator.vibrate(10);
  } catch {
    // Ignore vibrate errors in restricted contexts
  }
}

export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "OPTION") {
    return true;
  }
  return Boolean(target.closest('[contenteditable="true"], [role="textbox"]'));
}

export function isInteractiveControlTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      'button, a[href], summary, [role="tab"], [role="switch"], [role="menuitem"], [role="slider"]',
    ),
  );
}

export type DoubleTapRipple = {
  side: "left" | "right";
  delta: -10 | 10;
  key: number;
};

/**
 * Detects double-tap / double-click on the physical left third (-10s) or
 * physical right third (+10s) of a video surface without conflicting with
 * horizontal stage swipes or center single-tap play/pause.
 */
export function useDoubleTapSeek({
  onSeekDelta,
  onSingleTap,
  onFirstDoubleTap,
  enabled = true,
}: {
  onSeekDelta: (delta: -10 | 10) => void;
  onSingleTap?: (info: { pointerType: string }) => void;
  onFirstDoubleTap?: () => void;
  enabled?: boolean;
}) {
  const [ripple, setRipple] = useState<DoubleTapRipple | null>(null);
  const lastTapRef = useRef<{ time: number; side: "left" | "right" } | null>(null);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rippleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerDownPosRef = useRef<{ x: number; y: number; pointerType: string } | null>(null);
  const lastPointerTypeRef = useRef<string>("mouse");
  const movedTooFarRef = useRef(false);
  const rippleSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
      if (rippleTimerRef.current) clearTimeout(rippleTimerRef.current);
    };
  }, []);

  const showRipple = useCallback((side: "left" | "right", delta: -10 | 10) => {
    rippleSeqRef.current += 1;
    setRipple({ side, delta, key: rippleSeqRef.current });
    if (rippleTimerRef.current) clearTimeout(rippleTimerRef.current);
    rippleTimerRef.current = setTimeout(() => {
      setRipple(null);
    }, 650);
  }, []);

  const onSurfacePointerDown = useCallback((event: PointerEvent<HTMLElement>) => {
    pointerDownPosRef.current = { x: event.clientX, y: event.clientY, pointerType: event.pointerType };
    lastPointerTypeRef.current = event.pointerType;
    movedTooFarRef.current = false;
  }, []);

  const onSurfacePointerMove = useCallback((event: PointerEvent<HTMLElement>) => {
    const start = pointerDownPosRef.current;
    if (!start) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) {
      movedTooFarRef.current = true;
    }
  }, []);

  const onSurfaceClick = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      if (!enabled) return;
      if (movedTooFarRef.current) {
        movedTooFarRef.current = false;
        return;
      }

      const pointerType = lastPointerTypeRef.current;
      const rect = event.currentTarget.getBoundingClientRect();
      const width = rect.width || 1;
      const relX = event.clientX - rect.left;
      const side: "left" | "right" | "center" =
        relX < width / 3 ? "left" : relX > (width * 2) / 3 ? "right" : "center";

      if (side === "center") {
        lastTapRef.current = null;
        if (singleTapTimerRef.current) {
          clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = null;
        }
        onSingleTap?.({ pointerType });
        return;
      }

      const now = performance.now();
      const prev = lastTapRef.current;
      const isDoubleTap = prev && prev.side === side && now - prev.time <= 340;

      if (isDoubleTap) {
        if (singleTapTimerRef.current) {
          clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = null;
        }
        lastTapRef.current = null;
        const delta: -10 | 10 = side === "left" ? -10 : 10;
        onFirstDoubleTap?.();
        onSeekDelta(delta);
        showRipple(side, delta);
        return;
      }

      lastTapRef.current = { time: now, side };
      if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = setTimeout(() => {
        singleTapTimerRef.current = null;
        lastTapRef.current = null;
        onSingleTap?.({ pointerType });
      }, 240);
    },
    [enabled, onFirstDoubleTap, onSeekDelta, onSingleTap, showRipple],
  );

  return {
    ripple,
    showRipple,
    surfaceHandlers: {
      onPointerDown: onSurfacePointerDown,
      onPointerMove: onSurfacePointerMove,
      onClick: onSurfaceClick,
    },
  };
}

function applyRate(media: HTMLVideoElement | null, rate: number) {
  if (media) media.playbackRate = rate;
}

function stepVideo(media: HTMLVideoElement | null, delta: number) {
  if (media && Number.isFinite(media.duration)) {
    media.currentTime = Math.max(0, Math.min(media.duration, media.currentTime + delta));
  }
}

export function useLessonVideoControls(video: RefObject<HTMLVideoElement | null>, transcript?: Transcript | null) {
  const [rate, setRate] = useState(1);
  const [holding, setHolding] = useState(false);
  const [captionMode, setCaptionMode] = useState(false);
  const gesture = useRef<{ pointer: number; x: number; y: number; timer: ReturnType<typeof setTimeout>; previousRate?: number } | null>(null);
  const suppressClick = useRef(false);
  const captionTrack = useRef<{ video: HTMLVideoElement; track: TextTrack; transcript: Transcript } | null>(null);

  useEffect(() => {
    const media = video.current;
    return () => {
      const active = gesture.current;
      if (!active) return;
      clearTimeout(active.timer);
      if (media && active.previousRate !== undefined) media.playbackRate = active.previousRate;
      gesture.current = null;
    };
  }, [video]);

  function setSpeed(value: number) {
    setRate(value);
    applyRate(video.current, value);
  }

  function seekBy(delta: number) {
    stepVideo(video.current, delta);
  }

  function finishHold(pointer: number) {
    const active = gesture.current;
    if (!active || active.pointer !== pointer) return;
    clearTimeout(active.timer);
    if (active.previousRate !== undefined) {
      setSpeed(active.previousRate);
      setHolding(false);
    }
    gesture.current = null;
  }

  function startHold(event: PointerEvent<HTMLVideoElement>) {
    const media = event.currentTarget;
    if (!event.isPrimary || event.pointerType !== "touch") return;
    suppressClick.current = false;
    if (media.paused) return;
    const pointer = event.pointerId;
    const timer = setTimeout(() => {
      const active = gesture.current;
      if (!active || active.pointer !== pointer || media.paused) return;
      active.previousRate = media.playbackRate;
      media.playbackRate = 1.5;
      suppressClick.current = true;
      setHolding(true);
    }, 350);
    gesture.current = { pointer, x: event.clientX, y: event.clientY, timer };
  }

  function prepareCaptions(media: HTMLVideoElement) {
    if (!transcript?.cues.length || typeof VTTCue === "undefined") return;
    const previous = captionTrack.current;
    if (previous?.video === media && previous.transcript.language === transcript.language) return;
    if (previous) previous.track.mode = "disabled";
    const label = transcript.language === "ar" ? "العربية" : transcript.language === "en" ? "English" : "Français";
    const track = media.addTextTrack("captions", label, transcript.language);
    transcript.cues.forEach(({ start, end, text }) => track.addCue(new VTTCue(start, end, text)));
    track.mode = captionMode ? "showing" : "disabled";
    captionTrack.current = { video: media, track, transcript };
  }

  function toggleCaptions() {
    if (!video.current || !transcript?.cues.length) return;
    prepareCaptions(video.current);
    const track = captionTrack.current?.track;
    if (!track) return;
    track.mode = track.mode === "showing" ? "disabled" : "showing";
    setCaptionMode(track.mode === "showing");
  }

  return {
    rate, holding, captionMode, setSpeed, seekBy, prepareCaptions, toggleCaptions,
    bindings: {
      onRateChange: (event: React.SyntheticEvent<HTMLVideoElement>) => setRate(event.currentTarget.playbackRate),
      onPointerDown: startHold,
      onPointerMove: (event: PointerEvent<HTMLVideoElement>) => {
        const active = gesture.current;
        if (active && Math.hypot(event.clientX - active.x, event.clientY - active.y) > 12) finishHold(event.pointerId);
      },
      onPointerUp: (event: PointerEvent<HTMLVideoElement>) => finishHold(event.pointerId),
      onPointerCancel: (event: PointerEvent<HTMLVideoElement>) => finishHold(event.pointerId),
      onPointerLeave: (event: PointerEvent<HTMLVideoElement>) => finishHold(event.pointerId),
    },
    consumeHoldClick() {
      const done = suppressClick.current;
      suppressClick.current = false;
      return done;
    },
  };
}
