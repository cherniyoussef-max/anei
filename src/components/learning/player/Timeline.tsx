import { useState, useSyncExternalStore, type PointerEvent } from "react";
import { clamp, formatTime, type createClock } from "./playback";
import styles from "./player.module.css";

export type Mark = { id: string; time: number; title: string; label?: string; checkpoint?: boolean; answered?: boolean };

export function Timeline({ clock, duration, label, seek, marks, onDrag }: {
  clock: ReturnType<typeof createClock>;
  duration: number;
  label: string;
  seek: (time: number) => void;
  marks: Mark[];
  onDrag: (active: boolean) => void;
}) {
  const current = useSyncExternalStore(clock.subscribe, clock.read, () => 0);
  const [preview, setPreview] = useState<{ time: number; title?: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const shown = dragging && preview ? preview.time : current;
  const percent = (time: number) => duration ? clamp(time / duration) * 100 : 0;

  function pointerTime(event: PointerEvent) {
    const rect = event.currentTarget.getBoundingClientRect();
    return duration * clamp((event.clientX - rect.left) / rect.width);
  }

  function release() {
    setDragging(false);
    setPreview(null);
    onDrag(false);
  }

  return <div className={styles.timeline} dir="ltr">
    <time>{formatTime(shown)}</time>
    <div className={styles.track}>
      <div
        data-testid="video-seek-slider" className={styles.slider} role="slider" tabIndex={0}
        aria-label={label} aria-valuemin={0} aria-valuemax={duration} aria-valuenow={clamp(shown, duration)}
        aria-valuetext={formatTime(shown)}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0 || !duration) return;
          event.stopPropagation();
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging(true);
          onDrag(true);
          setPreview({ time: pointerTime(event) });
        }}
        onPointerMove={event => {
          if (dragging || event.pointerType === "mouse") setPreview({ time: pointerTime(event) });
        }}
        onPointerUp={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          seek(pointerTime(event));
          release();
        }}
        onPointerCancel={release}
        onLostPointerCapture={release}
        onPointerLeave={() => { if (!dragging) setPreview(null); }}
        onKeyDown={event => {
          if (event.key !== "Home" && event.key !== "End") return;
          event.preventDefault();
          seek(event.key === "Home" ? 0 : duration);
        }}
      >
        <div className={styles.rail}>
          <div className={styles.fill} data-testid="video-timeline-fill" style={{ width: percent(shown) + "%" }} />
        </div>
      </div>
      {duration > 0 && marks.map(mark => <button
        key={mark.id} type="button" title={mark.title} aria-label={mark.label ?? mark.title + " · " + formatTime(mark.time)}
        data-testid={mark.checkpoint ? "video-timeline-checkpoint" : "video-timeline-chapter"}
        className={`${styles.mark} ${mark.checkpoint ? "lesson-timeline-checkpoint" : "lesson-timeline-chapter"}`}
        style={{ left: percent(mark.time) + "%" }} data-answered={mark.answered}
        onFocus={() => setPreview(mark)} onBlur={() => setPreview(null)}
        onMouseEnter={() => setPreview(mark)} onMouseLeave={() => setPreview(null)}
        onClick={() => seek(mark.time)}
      />)}
      {preview && <div className={styles.bubble} data-testid="video-timeline-tooltip"
        style={{ left: `clamp(24px, ${percent(preview.time)}%, 100% - 24px)` }}>
        {preview.title && <span dir="auto">{preview.title}</span>}
        <span className="lesson-timeline-tooltip-time">{formatTime(preview.time)}</span>
      </div>}
    </div>
    <time>−{formatTime(Math.max(0, duration - shown))}</time>
  </div>;
}
