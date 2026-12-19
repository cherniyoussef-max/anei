type Lesson = { id: string; moduleId: string | null };

export function groupOutline<M extends { id: string }, L extends Lesson>(modules: M[], lessons: L[]) {
  // Both inputs are already ordered by position. Preserve that order, including orphan lessons.
  const buckets = new Map(modules.map(module => [module.id, [] as L[]]));
  const extra: L[] = [];
  for (const lesson of lessons) {
    const bucket = lesson.moduleId ? buckets.get(lesson.moduleId) : undefined;
    (bucket ?? extra).push(lesson);
  }
  const groups: { module: M | null; lessons: L[] }[] = [];
  for (const courseModule of modules) {
    const items = buckets.get(courseModule.id);
    if (items?.length) groups.push({ module: courseModule, lessons: items });
  }
  if (extra.length) groups.push({ module: null, lessons: extra });
  return groups;
}

export function lessonProgressSummary(lessons: { id: string }[], completed: ReadonlySet<string>) {
  const total = lessons.length;
  const done = lessons.reduce((sum, lesson) => sum + Number(completed.has(lesson.id)), 0);
  return { total, done, percent: total ? Math.round(100 * done / total) : 0 };
}

export function nextLessonAfter<L extends { id: string }>(
  lessons: L[], index: number, completed: ReadonlySet<string>,
): L | undefined {
  if (index < 0 || index >= lessons.length) return;
  // Continue unfinished work first. In review mode, follow the syllabus in order.
  const ahead = lessons.slice(index + 1);
  const unfinished = (lesson: L) => !completed.has(lesson.id);
  return ahead.find(unfinished) ?? lessons.slice(0, index).find(unfinished) ?? ahead[0];
}

export function formatLessonTime(seconds: number) {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor(value / 60) % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return [hours || null, hours ? pad(minutes) : minutes, pad(value % 60)]
    .filter(part => part !== null).join(":");
}

export function remainingMinutes(durationSeconds: number, resumeSeconds: number) {
  return Math.ceil(Math.max(0, durationSeconds - Math.max(0, resumeSeconds)) / 60);
}

export type LessonMediaKind = "youtube" | "stream" | "native" | "none";

/** Which player a lesson uses. Embedded providers need a media reference; otherwise a file URL plays natively. */
export function lessonMediaKind(lesson: {
  mediaProvider: string | null;
  mediaRef: string | null;
  videoUrl: string | null;
}): LessonMediaKind {
  if (lesson.mediaRef && lesson.mediaProvider === "youtube") return "youtube";
  if (lesson.mediaRef && lesson.mediaProvider === "cloudflare_stream") return "stream";
  return lesson.videoUrl ? "native" : "none";
}

/** "2 sur 5 leçons" in the learner's language. Arabic and English keep their existing wording. */
export function lessonCountLabel(locale: string, done: number, total: number) {
  if (locale === "ar") return `${done} من ${total} دروس`;
  if (locale === "en") return `${done} of ${total} ${total === 1 ? "lesson" : "lessons"}`;
  return `${done} sur ${total} ${total === 1 ? "leçon" : "leçons"}`;
}

