export const speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export function clamp(value: number, max = 1) {
  return Number.isFinite(value) ? Math.max(0, Math.min(value, max)) : 0;
}

export function speedFor(preference: number, holding = false) {
  return holding ? 2 : speeds.includes(preference) ? preference : 1;
}

export function stepSpeed(rate: number, direction: -1 | 1) {
  return speeds[clamp(speeds.indexOf(speedFor(rate)) + direction, speeds.length - 1)];
}

/**
 * Maps a pointer drag on the video surface to an action. Vertical swipes only
 * adjust brightness (left edge zone) or volume (right edge zone) when
 * `vertical` is allowed (full screen); inline, they must keep scrolling the
 * page. The middle zone and horizontal swipes are left to the course room
 * (swipe down closes full screen, horizontal swipes change stage).
 */
export function gestureAction(xFraction: number, dx: number, dy: number, vertical = true) {
  if (Math.hypot(dx, dy) < 12) return "pending";
  if (!vertical || Math.abs(dy) < Math.abs(dx) * 1.2) return "ignore";
  return xFraction < 0.3 ? "brightness" : xFraction > 0.7 ? "volume" : "ignore";
}

export function tapSide(xFraction: number) {
  return xFraction < 1 / 3 ? "left" : xFraction > 2 / 3 ? "right" : "center";
}

export function shortcut(key: string) {
  if (/^[0-9]$/.test(key)) return { action: "jump", fraction: Number(key) / 10 } as const;
  switch (key.toLowerCase()) {
    case " ": case "k": return { action: "play" } as const;
    case "j": return { action: "seek", seconds: -10 } as const;
    case "l": return { action: "seek", seconds: 10 } as const;
    case "arrowleft": return { action: "seek", seconds: -5 } as const;
    case "arrowright": return { action: "seek", seconds: 5 } as const;
    case "arrowup": return { action: "volume", delta: 0.05 } as const;
    case "arrowdown": return { action: "volume", delta: -0.05 } as const;
    case "f": return { action: "fullscreen" } as const;
    case "m": return { action: "mute" } as const;
    case "c": return { action: "captions" } as const;
    case "<": return { action: "speed", direction: -1 } as const;
    case ">": return { action: "speed", direction: 1 } as const;
    case "?": return { action: "help" } as const;
    case "n": return { action: "note" } as const;
    default: return null;
  }
}

export function formatTime(seconds: number) {
  const time = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(time / 3600);
  const minutes = Math.floor(time / 60) % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return (hours ? hours + ":" + pad(minutes) : minutes) + ":" + pad(time % 60);
}

export function resumePosition(server: number, local: number, duration: number) {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  const position = Number.isFinite(server) && server > 0 ? server : local;
  return position > 0 && position < duration - 0.5 ? position : 0;
}

/** Only same-origin, path-absolute links may be followed from the player. */
export function isSafeLessonHref(href: string | undefined): href is string {
  return typeof href === "string" && href.startsWith("/") && !href.startsWith("//") && !href.includes("\\");
}

/** Distinct HLS renditions, highest first, labelled by height ("720p"). */
export function qualityChoices(levels: ReadonlyArray<{ height?: number }>) {
  const byHeight = new Map<number, number>();
  levels.forEach((level, index) => {
    const height = Number(level.height);
    if (Number.isFinite(height) && height > 0 && !byHeight.has(height)) byHeight.set(height, index);
  });
  return [...byHeight].sort(([a], [b]) => b - a).map(([height, index]) => ({ label: height + "p", index }));
}

export type EpisodeLesson = { id: string; title: string; href?: string; locked?: boolean; completed?: boolean };
export type EpisodeModule = { title: string; lessons: EpisodeLesson[] };

/**
 * Lessons for the episodes panel. Uses the course outline when the page passes
 * one; otherwise falls back to "this lesson, then the next one" so the panel is
 * still useful without extra data. Returns undefined when there is nothing to list.
 */
export function episodeModules(input: {
  modules?: EpisodeModule[];
  lessonId: string;
  title: string;
  completed?: boolean;
  courseTitle?: string;
  fallbackTitle: string;
  nextLessonHref?: string;
  nextLessonTitle?: string;
}): EpisodeModule[] | undefined {
  const modules = input.modules?.filter(module => module.lessons.length);
  if (modules?.length) return modules;
  if (!isSafeLessonHref(input.nextLessonHref) || !input.nextLessonTitle) return undefined;
  return [{
    title: input.courseTitle || input.fallbackTitle,
    lessons: [
      { id: input.lessonId, title: input.title, completed: input.completed },
      { id: input.nextLessonHref, title: input.nextLessonTitle, href: input.nextLessonHref },
    ],
  }];
}

/** A lesson row is only clickable when it is not the current one, not locked and has a safe link. */
export function episodeState(lesson: EpisodeLesson, currentId: string) {
  const current = lesson.id === currentId;
  const locked = Boolean(lesson.locked) || (!current && !isSafeLessonHref(lesson.href));
  return { current, locked, playable: !current && !locked };
}

export function storageKeys(learnerId: string | undefined, lessonId: string) {
  const prefix = "anei:player:" + (learnerId ? "user:" + encodeURIComponent(learnerId) : "device");
  return { speed: prefix + ":speed", position: prefix + ":resume:" + encodeURIComponent(lessonId) };
}

export function readNumber(key: string) {
  try { return Number(window.localStorage.getItem(key)); } catch { return 0; }
}

export function saveNumber(key: string, value: number) {
  try {
    if (value > 0 && Number.isFinite(value)) window.localStorage.setItem(key, String(value));
    else window.localStorage.removeItem(key);
  } catch { /* Playback also works with storage disabled. */ }
}

// Only the timeline subscribes to these updates. Keep synchronous reads for
// successive seeks, and publish the last sample at most once per paint.
export function createClock() {
  let time = 0;
  let frame: number | undefined;
  const listeners = new Set<() => void>();
  return {
    read: () => time,
    update(next: number) {
      if (!Number.isFinite(next) || time === next) return;
      time = next;
      if (frame !== undefined || !listeners.size) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        listeners.forEach((listener) => listener());
      });
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (!listeners.size && frame !== undefined) {
          cancelAnimationFrame(frame);
          frame = undefined;
        }
      };
    },
  };
}
