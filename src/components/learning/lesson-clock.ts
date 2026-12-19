// Plain module (no React) so it can be unit tested and imported from any environment.
// Keep frequent player ticks local to subscribers. The stage and player context stay stable.
export function createLessonClock(initialSeconds = 0) {
  let time = initialSeconds;
  const listeners = new Set<() => void>();
  return {
    read: () => time,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    report(seconds: number) {
      if (!Number.isFinite(seconds) || seconds < 0 || seconds === time) return;
      time = seconds;
      listeners.forEach(listener => listener());
    },
  };
}
