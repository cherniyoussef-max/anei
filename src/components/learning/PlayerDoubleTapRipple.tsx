"use client";

import type { DoubleTapRipple } from "./useLessonVideoControls";

export function PlayerDoubleTapRipple({ ripple }: { ripple: DoubleTapRipple | null }) {
  if (!ripple) return null;
  const isLeft = ripple.side === "left";
  return (
    <div
      key={ripple.key}
      dir="ltr"
      aria-hidden="true"
      data-testid={isLeft ? "video-ripple-back" : "video-ripple-forward"}
      className={`lesson-doubletap-ripple ${isLeft ? "is-left" : "is-right"}`}
    >
      <span className="lesson-doubletap-badge" dir="ltr">
        {isLeft ? "−10 s" : "+10 s"}
      </span>
    </div>
  );
}
