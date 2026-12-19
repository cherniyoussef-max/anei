import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { triggerHapticTick, useDoubleTapSeek } from "../useLessonVideoControls";
import { clamp, gestureAction, speedFor } from "./playback";
import type { MediaActions, PlaybackState } from "./usePlayback";

type Drag = {
  id: number;
  x: number;
  y: number;
  fraction: number;
  start: number;
  volume: number;
  rate: number;
  timer?: ReturnType<typeof setTimeout>;
  action: ReturnType<typeof gestureAction> | "hold";
};

/**
 * Pointer gestures on the video surface: tap / double-tap (±10 s), press and
 * hold for temporary 2x, and in full screen vertical swipes for brightness
 * (left half) and volume (right half). `vertical` is false inline so a vertical
 * swipe keeps scrolling the page.
 */
export function useGestures(state: PlaybackState, media: MediaActions, disabled: boolean,
  seekBy: (delta: number) => void, single: (touch: boolean) => void, dismissHint: () => void, vertical: boolean) {
  const [brightness, setBrightness] = useState(1);
  const [feedback, setFeedback] = useState<"brightness" | "volume" | "hold" | null>(null);
  const drag = useRef<Drag | null>(null);
  const suppress = useRef(false);
  const doubleTap = useDoubleTapSeek({
    enabled: !disabled,
    onSingleTap: ({ pointerType }) => single(pointerType === "touch"),
    onSeekDelta: seekBy,
    onFirstDoubleTap: dismissHint,
  });

  const end = useCallback(() => {
    const active = drag.current;
    if (!active) return;
    clearTimeout(active.timer);
    if (active.action === "hold") media.setRate(speedFor(active.rate));
    drag.current = null;
    setFeedback(null);
  }, [media]);

  useEffect(() => {
    if (disabled) end();
    window.addEventListener("blur", end);
    document.addEventListener("visibilitychange", end);
    return () => {
      window.removeEventListener("blur", end);
      document.removeEventListener("visibilitychange", end);
      end();
    };
  }, [disabled, end]);

  function down(event: PointerEvent<HTMLElement>) {
    if (disabled || !event.isPrimary || event.button !== 0) return;
    doubleTap.surfaceHandlers.onPointerDown(event);
    suppress.current = false;
    const rect = event.currentTarget.getBoundingClientRect();
    const active: Drag = {
      id: event.pointerId, x: event.clientX, y: event.clientY, start: brightness,
      fraction: (event.clientX - rect.left) / rect.width, volume: state.muted ? 0 : state.volume,
      action: "pending", rate: state.rate,
    };
    drag.current = active;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (state.playing) {
      active.timer = setTimeout(() => {
        if (drag.current !== active || active.action !== "pending") return;
        active.action = "hold";
        suppress.current = true;
        media.setRate(speedFor(active.rate, true));
        setFeedback("hold");
        triggerHapticTick();
      }, 380);
    }
  }

  function move(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    doubleTap.surfaceHandlers.onPointerMove(event);
    const dy = event.clientY - active.y;
    if (active.action === "pending") {
      active.action = gestureAction(active.fraction, event.clientX - active.x, dy, vertical);
      if (active.action === "pending") return;
      if (event.pointerType === "mouse") active.action = "ignore";
      clearTimeout(active.timer);
      suppress.current = true;
    }
    if (active.action === "ignore") return; // keep horizontal swipes for the lesson stage
    event.stopPropagation();
    if (active.action === "hold") return;
    const delta = -dy / Math.max(120, event.currentTarget.clientHeight * 0.65);
    if (active.action === "brightness") setBrightness(clamp(active.start + delta));
    else media.setVolume(clamp(active.volume + delta));
    setFeedback(active.action);
  }

  return {
    brightness, setBrightness, feedback, ripple: doubleTap.ripple,
    bindings: {
      onPointerDown: down, onPointerMove: move,
      onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end,
      onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
      onDoubleClick: (event: React.MouseEvent) => event.stopPropagation(),
      onClick(event: React.MouseEvent<HTMLElement>) {
        if (!disabled && !suppress.current) doubleTap.surfaceHandlers.onClick(event);
      },
    },
  };
}
