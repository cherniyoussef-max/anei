export const MAX_TELEMETRY_BATCH_SIZE = 50;

export type PlaybackTelemetryEvent = "play" | "heartbeat" | "pause" | "seek" | "ended" | "complete";

export type ServerProgressSnapshot = {
  percent: number;
  lessonCompleted: boolean;
  courseCompleted: boolean;
  certificateCode: string | null;
  watchedSeconds: number;
  resumeSeconds: number;
  acceptedBudgetMs: number;
  playbackActive: boolean;
  idempotentReplay?: boolean;
};

export type TelemetryErrorInfo = {
  retryable: boolean;
  status?: number;
  code?: string;
};

export type TelemetrySyncState = {
  snapshot?: ServerProgressSnapshot;
  saving: boolean;
  error: boolean;
  errorInfo: TelemetryErrorInfo | null;
  pendingCount: number;
};

type TelemetryQueueItem = {
  eventId: string;
  positionSeconds: number;
  playbackDeltaSeconds: number;
  event: PlaybackTelemetryEvent;
  completed?: boolean;
};

function createClientEventId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `evt-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function roundDeltaSeconds(value: number) {
  return Math.max(0, Math.round(value * 1000) / 1000);
}

function isNonRetryableClientError(status: number) {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

class NonRetryableTelemetryError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, code?: string) {
    super(`PROGRESS_HTTP_${status}`);
    this.status = status;
    this.code = code;
  }
}

/**
 * Tracks continuous, un-seeked HTML5 media playback, assigns an idempotent
 * `eventId` to each transition, retains unacknowledged events across transient
 * failures, drains them in FIFO batches within `MAX_TELEMETRY_BATCH_SIZE` (50),
 * and halts background retries on non-retryable 4xx responses with explicit
 * manual recovery actions.
 */
export class LessonPlaybackTelemetry {
  private readonly lessonId: string;
  private pendingEvents: TelemetryQueueItem[] = [];
  private inFlightFlush: Promise<ServerProgressSnapshot | null> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private failureCount = 0;
  private blockedError: TelemetryErrorInfo | null = null;
  private lastFailedBatchCount = 0;
  private disposed = false;
  private lastMediaTime: number | null = null;
  private bufferedDeltaSeconds = 0;
  private seeking = false;
  private suppressNextSeek = false;
  private onUpdate?: (state: TelemetrySyncState) => void;

  constructor(lessonId: string, onUpdate?: (state: TelemetrySyncState) => void) {
    this.lessonId = lessonId;
    this.onUpdate = onUpdate;
  }

  setUpdateListener(listener?: (state: TelemetrySyncState) => void) {
    this.onUpdate = listener;
  }

  dispose() {
    this.disposed = true;
    this.clearRetryTimer();
  }

  revive() {
    this.disposed = false;
  }

  getPendingCount() {
    return this.pendingEvents.length;
  }

  private clearRetryTimer() {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private scheduleRetry() {
    if (this.disposed || this.blockedError || this.pendingEvents.length === 0 || this.retryTimer) return;
    const delayMs = Math.min(5000, 400 * Math.pow(2, Math.max(0, this.failureCount - 1)));
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.disposed && !this.blockedError && this.pendingEvents.length > 0) {
        void this.flush().catch(() => {});
      }
    }, delayMs);
  }

  retryManual(): Promise<ServerProgressSnapshot | null> {
    this.blockedError = null;
    this.lastFailedBatchCount = 0;
    this.failureCount = 0;
    this.clearRetryTimer();
    return this.flush();
  }

  discardBlockedBatch() {
    const removeCount =
      this.lastFailedBatchCount > 0 ? this.lastFailedBatchCount : this.pendingEvents.length;
    if (removeCount > 0) {
      this.pendingEvents.splice(0, removeCount);
    }
    this.lastFailedBatchCount = 0;
    this.blockedError = null;
    this.failureCount = 0;
    this.clearRetryTimer();
    this.onUpdate?.({
      saving: this.pendingEvents.length > 0,
      error: false,
      errorInfo: null,
      pendingCount: this.pendingEvents.length,
    });
    if (!this.disposed && this.pendingEvents.length > 0) {
      void this.flush().catch(() => {});
    }
  }

  private enqueue(item: Omit<TelemetryQueueItem, "eventId">): Promise<ServerProgressSnapshot | null> {
    this.pendingEvents.push({
      ...item,
      eventId: createClientEventId(),
    });
    if (this.blockedError) {
      this.onUpdate?.({
        saving: false,
        error: true,
        errorInfo: this.blockedError,
        pendingCount: this.pendingEvents.length,
      });
      return Promise.resolve(null);
    }
    this.clearRetryTimer();
    return this.flush();
  }

  flush(): Promise<ServerProgressSnapshot | null> {
    if (this.inFlightFlush) {
      return this.inFlightFlush.then(() => {
        if (!this.disposed && !this.blockedError && this.pendingEvents.length > 0) {
          return this.flush();
        }
        return null;
      });
    }

    if (this.pendingEvents.length === 0 || this.disposed || this.blockedError) {
      return Promise.resolve(null);
    }

    this.onUpdate?.({
      saving: true,
      error: false,
      errorInfo: null,
      pendingCount: this.pendingEvents.length,
    });

    const run = (async (): Promise<ServerProgressSnapshot | null> => {
      let lastSnapshot: ServerProgressSnapshot | null = null;
      try {
        while (!this.disposed && !this.blockedError && this.pendingEvents.length > 0) {
          const batch = this.pendingEvents.slice(0, MAX_TELEMETRY_BATCH_SIZE);
          const sentCount = batch.length;
          const body =
            sentCount === 1
              ? {
                  lessonId: this.lessonId,
                  ...batch[0],
                }
              : {
                  lessonId: this.lessonId,
                  events: batch,
                };

          const response = await fetch("/api/progress", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });

          if (!response.ok) {
            if (isNonRetryableClientError(response.status)) {
              const errJson = (await response.json().catch(() => null)) as { error?: string } | null;
              this.lastFailedBatchCount = sentCount;
              throw new NonRetryableTelemetryError(response.status, errJson?.error);
            }
            throw new Error(`PROGRESS_HTTP_${response.status}`);
          }

          const snapshot = (await response.json()) as ServerProgressSnapshot;
          lastSnapshot = snapshot;
          this.pendingEvents.splice(0, sentCount);
          this.lastFailedBatchCount = 0;
          this.failureCount = 0;
          this.blockedError = null;
          this.onUpdate?.({
            snapshot,
            saving: this.pendingEvents.length > 0,
            error: false,
            errorInfo: null,
            pendingCount: this.pendingEvents.length,
          });
        }
        return lastSnapshot;
      } catch (err) {
        if (err instanceof NonRetryableTelemetryError) {
          this.blockedError = { retryable: false, status: err.status, code: err.code };
          this.clearRetryTimer();
          this.onUpdate?.({
            saving: false,
            error: true,
            errorInfo: this.blockedError,
            pendingCount: this.pendingEvents.length,
          });
          throw err;
        }
        this.failureCount += 1;
        const retryInfo: TelemetryErrorInfo = { retryable: true };
        this.onUpdate?.({
          saving: false,
          error: true,
          errorInfo: retryInfo,
          pendingCount: this.pendingEvents.length,
        });
        this.scheduleRetry();
        throw err;
      } finally {
        this.inFlightFlush = null;
      }
    })();

    this.inFlightFlush = run.catch(() => null);
    return run;
  }

  suppressInitialRestoreSeek() {
    this.suppressNextSeek = true;
  }

  consumeSuppressedSeek() {
    if (!this.suppressNextSeek) return false;
    this.suppressNextSeek = false;
    return true;
  }

  onPlay(currentTime: number): Promise<ServerProgressSnapshot | null> {
    this.seeking = false;
    this.lastMediaTime = Number.isFinite(currentTime) ? currentTime : 0;
    this.bufferedDeltaSeconds = 0;
    return this.enqueue({
      positionSeconds: Math.max(0, Math.round(this.lastMediaTime)),
      playbackDeltaSeconds: 0,
      event: "play",
    });
  }

  beginSeek(): Promise<ServerProgressSnapshot | null> | null {
    if (this.suppressNextSeek) return null;
    let flushPromise: Promise<ServerProgressSnapshot | null> | null = null;
    if (!this.seeking && this.lastMediaTime !== null && this.bufferedDeltaSeconds >= 0.5) {
      const delta = roundDeltaSeconds(this.bufferedDeltaSeconds);
      const pos = Math.max(0, Math.round(this.lastMediaTime));
      this.bufferedDeltaSeconds = 0;
      flushPromise = this.enqueue({
        positionSeconds: pos,
        playbackDeltaSeconds: delta,
        event: "heartbeat",
      });
    } else {
      this.bufferedDeltaSeconds = 0;
    }
    this.seeking = true;
    this.lastMediaTime = null;
    return flushPromise;
  }

  onSeeking(): Promise<ServerProgressSnapshot | null> | null {
    if (this.suppressNextSeek) return null;
    return this.beginSeek();
  }

  onSeeked(currentTime: number, isPaused: boolean): Promise<ServerProgressSnapshot | null> | null {
    const safeTime = Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
    if (this.consumeSuppressedSeek()) {
      this.seeking = false;
      this.bufferedDeltaSeconds = 0;
      this.lastMediaTime = isPaused ? null : safeTime;
      return null;
    }

    this.seeking = false;
    this.bufferedDeltaSeconds = 0;
    this.lastMediaTime = isPaused ? null : safeTime;
    return this.enqueue({
      positionSeconds: Math.round(safeTime),
      playbackDeltaSeconds: 0,
      event: "seek",
    });
  }

  onTimeUpdate(
    currentTime: number,
    videoSeeking: boolean,
    heartbeatThresholdSeconds: number,
  ): Promise<ServerProgressSnapshot | null> | null {
    const safeTime = Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
    if (videoSeeking || this.seeking) {
      this.lastMediaTime = null;
      return null;
    }

    if (this.lastMediaTime === null) {
      this.lastMediaTime = safeTime;
      return null;
    }

    const step = safeTime - this.lastMediaTime;
    if (step > 0 && step <= 3.5) {
      this.bufferedDeltaSeconds += step;
      this.lastMediaTime = safeTime;
    } else if (step < -0.25 || step > 3.5) {
      this.lastMediaTime = safeTime;
      this.bufferedDeltaSeconds = 0;
      return null;
    }

    if (this.bufferedDeltaSeconds >= heartbeatThresholdSeconds) {
      const delta = roundDeltaSeconds(this.bufferedDeltaSeconds);
      this.bufferedDeltaSeconds = 0;
      return this.enqueue({
        positionSeconds: Math.round(safeTime),
        playbackDeltaSeconds: delta,
        event: "heartbeat",
      });
    }

    return null;
  }

  onPause(currentTime: number, ended: boolean): Promise<ServerProgressSnapshot | null> | null {
    if (ended) return null;
    const safeTime = Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
    if (!this.seeking && this.lastMediaTime !== null) {
      const step = safeTime - this.lastMediaTime;
      if (step > 0 && step <= 3.5) {
        this.bufferedDeltaSeconds += step;
      }
    }
    const delta = roundDeltaSeconds(this.bufferedDeltaSeconds);
    this.bufferedDeltaSeconds = 0;
    this.lastMediaTime = null;
    return this.enqueue({
      positionSeconds: Math.round(safeTime),
      playbackDeltaSeconds: delta,
      event: "pause",
    });
  }

  onEnded(currentTime: number): Promise<ServerProgressSnapshot | null> {
    const safeTime = Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
    if (!this.seeking && this.lastMediaTime !== null) {
      const step = safeTime - this.lastMediaTime;
      if (step > 0 && step <= 3.5) {
        this.bufferedDeltaSeconds += step;
      }
    }
    const delta = roundDeltaSeconds(this.bufferedDeltaSeconds);
    this.bufferedDeltaSeconds = 0;
    this.lastMediaTime = null;
    this.seeking = false;
    return this.enqueue({
      positionSeconds: Math.round(safeTime),
      playbackDeltaSeconds: delta,
      event: "ended",
      completed: true,
    });
  }

  onCompleteAction(currentTime: number): Promise<ServerProgressSnapshot | null> {
    const safeTime = Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
    return this.enqueue({
      positionSeconds: Math.round(safeTime),
      playbackDeltaSeconds: 0,
      event: "complete",
      completed: true,
    });
  }
}
