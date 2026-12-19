import { useCallback, useEffect, useRef, useState } from "react";
import { useLessonStageOptional } from "../LessonStageContext";
import { isVideoNearEnd } from "../useLessonVideoControls";
import {
  createClock, readNumber, resumePosition, saveNumber, speedFor, storageKeys, type EpisodeModule,
} from "./playback";

/**
 * Optional data the course page may pass to every lesson player. All of it is
 * already rendered elsewhere on the page; the player never fetches it.
 */
export type PlayerOptions = {
  /** Opaque, non-sensitive learner identifier, used only to scope localStorage keys. */
  learnerId?: string;
  /** Shown above the lesson title in the player header. */
  courseTitle?: string;
  /** Course outline for the episodes panel (current lesson highlighted, completed ticked, locked locked). */
  modules?: EpisodeModule[];
};

export type CaptionSource = { language: string; label: string; src: string };
export type Choice = { label: string; index: number };
export type Selection = { options: Choice[]; selected: number; select: (index: number) => void };

export type MediaActions = {
  play: () => void;
  pause: () => void;
  seek: (seconds: number) => void;
  setRate: (rate: number) => void;
  setMuted: (muted: boolean) => void;
  setVolume: (volume: number) => void;
  retry: () => void;
};

// Keep high-frequency samples outside React. Only transitions, such as entering
// the last chapter or the last ten seconds, affect the surrounding lesson.
export function usePlayback(lessonId: string, learnerId?: string) {
  const stage = useLessonStageOptional();
  const keys = storageKeys(learnerId, lessonId);
  const [clock] = useState(createClock);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [error, setError] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [rate, setRate] = useState(1);
  const [resumed, setResumed] = useState<number | null>(null);
  const [near, setNear] = useState(false);
  const [ended, setEnded] = useState(false);
  // Up-next toast: `cancelled` stops the auto-advance countdown (pause, any
  // interaction), `dismissed` hides the toast (its Cancel button). Both reset
  // once playback leaves the last seconds again.
  const [cancelled, setCancelled] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  // True once playback has started at least once (iframe players hand taps to
  // the provider until then, so the first play is a real gesture inside it).
  const [started, setStarted] = useState(false);
  // True when next-lesson autoplay had to fall back to muted playback.
  const [autoMuted, setAutoMuted] = useState(false);
  const restored = useRef(false);
  const lastWrite = useRef(0);
  const lastNear = useRef(false);
  // Resuming close to the end must not start the up-next countdown (and
  // auto-advance) before the learner presses play.
  const suppressNear = useRef<number | null>(null);
  const lastRawNear = useRef(false);
  const reportPlaying = stage?.reportVideoPlaying;
  const reportProgress = stage?.reportVideoProgress;
  const dismiss = stage?.dismissVideoEnded;
  const notifyEnded = stage?.notifyVideoEnded;
  const active = !stage || stage.activeStage === "video";

  useEffect(() => {
    if (resumed === null) return;
    const timer = setTimeout(() => setResumed(null), 4000);
    return () => clearTimeout(timer);
  }, [resumed]);

  const savePosition = useCallback(() => {
    const now = clock.read();
    if (restored.current && duration > 0) {
      saveNumber(keys.position, resumePosition(0, now, duration));
    }
  }, [clock, duration, keys.position]);

  useEffect(() => {
    window.addEventListener("pagehide", savePosition);
    return () => {
      window.removeEventListener("pagehide", savePosition);
      savePosition();
    };
  }, [savePosition]);

  const ready = useCallback((total: number, initial: number, actions: MediaActions) => {
    if (!Number.isFinite(total) || total <= 0) return;
    setDuration(total);
    if (restored.current) return;
    restored.current = true;
    const preferred = speedFor(readNumber(keys.speed));
    setRate(preferred);
    actions.setRate(preferred);
    const target = resumePosition(initial, readNumber(keys.position), total);
    if (target > 0) {
      suppressNear.current = target;
      clock.update(target);
      setResumed(target);
      actions.seek(target);
    }
  }, [clock, keys.position, keys.speed]);

  const progress = useCallback((now: number, total: number, paused: boolean) => {
    if (!Number.isFinite(now) || !Number.isFinite(total) || total <= 0) return;
    clock.update(now);
    const raw = isVideoNearEnd(now, total);
    // Same rule as before the redesign: the restore seek stays "not near"
    // until playback starts, leaves the end zone or moves away from it.
    if (!paused || !raw || (suppressNear.current !== null && Math.abs(now - suppressNear.current) > 0.35)) {
      suppressNear.current = null;
    }
    const upcoming = raw && suppressNear.current === null;
    if (raw !== lastRawNear.current) {
      lastRawNear.current = raw;
      reportProgress?.(now, total);
    }
    if (upcoming !== lastNear.current) {
      lastNear.current = upcoming;
      setNear(upcoming);
      if (!upcoming) { setCancelled(false); setDismissed(false); }
    }
    if (!paused && Date.now() - lastWrite.current >= 5000) {
      lastWrite.current = Date.now();
      saveNumber(keys.position, resumePosition(0, now, total));
    }
    window.dispatchEvent(new CustomEvent("anei:video-time-update", { detail: { currentTime: now, time: now } }));
  }, [clock, keys.position, reportProgress]);

  const start = useCallback(() => {
    suppressNear.current = null;
    setPlaying(true);
    setStarted(true);
    setEnded(false);
    setError(false);
    reportPlaying?.(true);
    dismiss?.();
  }, [dismiss, reportPlaying]);

  const pause = useCallback(() => {
    // Pausing during the up-next toast stops its countdown (the learner is busy).
    if (lastNear.current) setCancelled(true);
    setPlaying(false);
    setBuffering(false);
    reportPlaying?.(false);
    savePosition();
  }, [reportPlaying, savePosition]);

  const finish = useCallback((withOverlay = true) => {
    setPlaying(false);
    setBuffering(false);
    setResumed(null);
    reportPlaying?.(false);
    reportProgress?.(duration, duration);
    // The stage now considers the video ended; the next timeupdate away from
    // the end must be reported so it can reset.
    lastNear.current = true;
    lastRawNear.current = true;
    setNear(true);
    clock.update(duration);
    saveNumber(keys.position, 0);
    if (withOverlay) {
      setEnded(true);
      notifyEnded?.();
    }
  }, [clock, duration, keys.position, notifyEnded, reportPlaying, reportProgress]);

  const dismissEnd = useCallback(() => {
    setEnded(false);
    setResumed(null);
    dismiss?.();
  }, [dismiss]);

  return {
    clock, duration, playing, muted, volume, rate, resumed, buffering, error, active, near, cancelled, dismissed, started,
    autoMuted, ended: stage ? stage.videoEndedOpen : ended, stage, keys, ready, start, progress, pause, finish,
    dismissEnd, setRate, setVolume, setMuted, setBuffering, setError, setCancelled, setDismissed, setAutoMuted,
  };
}
export type PlaybackState = ReturnType<typeof usePlayback>;
