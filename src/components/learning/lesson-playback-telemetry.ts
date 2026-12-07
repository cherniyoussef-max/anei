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
};

type ProgressPayload = {
  lessonId: string;
  positionSeconds: number;
  playbackDeltaSeconds: number;
  event: PlaybackTelemetryEvent;
  completed?: boolean;
};

function roundDeltaSeconds(value: number) {
  return Math.max(0, Math.round(value * 1000) / 1000);
}

/**
 * Tracks continuous, un-seeked HTML5 media playback and serializes all
 * `/api/progress` mutations per player instance so `play`, `seek`, `heartbeat`,
 * `pause`, and `ended` events always commit on PostgreSQL in exact causal order.
 */
export class LessonPlaybackTelemetry {
  private readonly lessonId: string;
  private queue: Promise<ServerProgressSnapshot | null> = Promise.resolve(null);
  private lastMediaTime: number | null = null;
  private bufferedDeltaSeconds = 0;
  private seeking = false;
  private suppressNextSeek = false;

  constructor(lessonId: string) {
    this.lessonId = lessonId;
  }

  private enqueue(payload: ProgressPayload): Promise<ServerProgressSnapshot> {
    const requestPromise = this.queue.then(async () => {
      const response = await fetch("/api/progress", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw new Error(`PROGRESS_HTTP_${response.status}`);
      }
      return (await response.json()) as ServerProgressSnapshot;
    });

    this.queue = requestPromise.catch(() => null);
    return requestPromise;
  }

  suppressInitialRestoreSeek() {
    this.suppressNextSeek = true;
  }

  consumeSuppressedSeek() {
    if (!this.suppressNextSeek) return false;
    this.suppressNextSeek = false;
    return true;
  }

  onPlay(currentTime: number): Promise<ServerProgressSnapshot> {
    this.seeking = false;
    this.lastMediaTime = Number.isFinite(currentTime) ? currentTime : 0;
    this.bufferedDeltaSeconds = 0;
    return this.enqueue({
      lessonId: this.lessonId,
      positionSeconds: Math.max(0, Math.round(this.lastMediaTime)),
      playbackDeltaSeconds: 0,
      event: "play",
    });
  }

  beginSeek(): Promise<ServerProgressSnapshot> | null {
    if (this.suppressNextSeek) return null;
    let flushPromise: Promise<ServerProgressSnapshot> | null = null;
    if (!this.seeking && this.lastMediaTime !== null && this.bufferedDeltaSeconds >= 0.5) {
      const delta = roundDeltaSeconds(this.bufferedDeltaSeconds);
      const pos = Math.max(0, Math.round(this.lastMediaTime));
      this.bufferedDeltaSeconds = 0;
      flushPromise = this.enqueue({
        lessonId: this.lessonId,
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

  onSeeking(): Promise<ServerProgressSnapshot> | null {
    if (this.suppressNextSeek) return null;
    return this.beginSeek();
  }

  onSeeked(currentTime: number, isPaused: boolean): Promise<ServerProgressSnapshot> | null {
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
      lessonId: this.lessonId,
      positionSeconds: Math.round(safeTime),
      playbackDeltaSeconds: 0,
      event: "seek",
    });
  }

  onTimeUpdate(
    currentTime: number,
    videoSeeking: boolean,
    heartbeatThresholdSeconds: number,
  ): Promise<ServerProgressSnapshot> | null {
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
      // Treat sudden unannounced jumps as seeks rather than earned playback.
      this.lastMediaTime = safeTime;
      this.bufferedDeltaSeconds = 0;
      return null;
    }

    if (this.bufferedDeltaSeconds >= heartbeatThresholdSeconds) {
      const delta = roundDeltaSeconds(this.bufferedDeltaSeconds);
      this.bufferedDeltaSeconds = 0;
      return this.enqueue({
        lessonId: this.lessonId,
        positionSeconds: Math.round(safeTime),
        playbackDeltaSeconds: delta,
        event: "heartbeat",
      });
    }

    return null;
  }

  onPause(currentTime: number, ended: boolean): Promise<ServerProgressSnapshot> | null {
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
      lessonId: this.lessonId,
      positionSeconds: Math.round(safeTime),
      playbackDeltaSeconds: delta,
      event: "pause",
    });
  }

  onEnded(currentTime: number): Promise<ServerProgressSnapshot> {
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
      lessonId: this.lessonId,
      positionSeconds: Math.round(safeTime),
      playbackDeltaSeconds: delta,
      event: "ended",
      completed: true,
    });
  }

  onCompleteAction(currentTime: number): Promise<ServerProgressSnapshot> {
    const safeTime = Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
    return this.enqueue({
      lessonId: this.lessonId,
      positionSeconds: Math.round(safeTime),
      playbackDeltaSeconds: 0,
      event: "complete",
      completed: true,
    });
  }
}
