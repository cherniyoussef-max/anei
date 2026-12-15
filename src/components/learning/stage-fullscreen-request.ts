export type FullscreenRequestOutcome = "native" | "immersive";

export interface FullscreenCapableElement {
  requestFullscreen?: () => Promise<void> | void;
  webkitRequestFullscreen?: () => Promise<void> | void;
}

export interface FullscreenCapableDocument {
  fullscreenEnabled?: boolean;
  webkitFullscreenEnabled?: boolean;
  fullscreenElement?: unknown;
  webkitFullscreenElement?: unknown;
  exitFullscreen?: () => Promise<void> | void;
  webkitExitFullscreen?: () => Promise<void> | void;
}

export const NATIVE_FULLSCREEN_TIMEOUT_MS = 750;

function isNativeActiveOnTarget(
  doc: FullscreenCapableDocument,
  targetEl: FullscreenCapableElement,
): boolean {
  return doc.fullscreenElement === targetEl || doc.webkitFullscreenElement === targetEl;
}

function exitStaleNativeFullscreen(doc: FullscreenCapableDocument): void {
  try {
    if (typeof doc.exitFullscreen === "function" && doc.fullscreenElement) {
      void Promise.resolve(doc.exitFullscreen()).catch(() => {});
    } else if (typeof doc.webkitExitFullscreen === "function" && doc.webkitFullscreenElement) {
      void Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
    }
  } catch {
    // Ignore cleanup errors
  }
}

/**
 * Races native `requestFullscreen` (or prefixed `webkitRequestFullscreen` when standard is absent)
 * against a short timeout so browsers whose fullscreen promise never settles (e.g. in-app webviews)
 * fall back promptly to CSS immersive mode without hanging or leaving inconsistent lock states.
 */
export function requestNativeFullscreenWithTimeout({
  targetEl,
  doc,
  timeoutMs = NATIVE_FULLSCREEN_TIMEOUT_MS,
  isAttemptCancelled,
  onLateNativeResolve,
}: {
  targetEl: FullscreenCapableElement;
  doc: FullscreenCapableDocument;
  timeoutMs?: number;
  isAttemptCancelled?: () => boolean;
  onLateNativeResolve?: () => void;
}): Promise<FullscreenRequestOutcome> {
  const canStandard = Boolean(
    doc.fullscreenEnabled && typeof targetEl.requestFullscreen === "function",
  );
  const canWebkit = Boolean(
    !canStandard &&
      doc.webkitFullscreenEnabled &&
      typeof targetEl.webkitRequestFullscreen === "function",
  );

  if (!canStandard && !canWebkit) {
    return Promise.resolve("immersive");
  }

  return new Promise<FullscreenRequestOutcome>((resolve) => {
    let settled = false;
    let webkitCheckTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (outcome: FullscreenRequestOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (webkitCheckTimer) clearTimeout(webkitCheckTimer);
      resolve(outcome);
    };

    const timeoutTimer = setTimeout(() => {
      finish("immersive");
    }, timeoutMs);

    let pending: Promise<void>;
    try {
      const result = canStandard
        ? targetEl.requestFullscreen!()
        : targetEl.webkitRequestFullscreen!();
      pending = Promise.resolve(result);
    } catch {
      finish("immersive");
      return;
    }

    pending.then(
      () => {
        if (settled) {
          // Resolved late after timeout or cancellation
          if (isNativeActiveOnTarget(doc, targetEl)) {
            if (isAttemptCancelled?.()) {
              exitStaleNativeFullscreen(doc);
            } else {
              onLateNativeResolve?.();
            }
          }
          return;
        }

        if (isAttemptCancelled?.()) {
          if (isNativeActiveOnTarget(doc, targetEl)) {
            exitStaleNativeFullscreen(doc);
          }
          finish("immersive");
          return;
        }

        if (isNativeActiveOnTarget(doc, targetEl)) {
          finish("native");
          return;
        }

        // WebKit void-returning APIs can set webkitFullscreenElement on the next frame
        if (!canStandard && canWebkit) {
          webkitCheckTimer = setTimeout(() => {
            if (settled) return;
            if (isAttemptCancelled?.()) {
              if (isNativeActiveOnTarget(doc, targetEl)) {
                exitStaleNativeFullscreen(doc);
              }
              finish("immersive");
              return;
            }
            finish(isNativeActiveOnTarget(doc, targetEl) ? "native" : "immersive");
          }, 40);
          return;
        }

        finish("immersive");
      },
      () => {
        finish("immersive");
      },
    );
  });
}
