/**
 * Placeholder with the same boxes as the lesson stage: stage switcher, 16:9 player,
 * lesson header, then the section tabs. Used by loading.tsx and while a lesson streams in,
 * so nothing moves when the real content arrives.
 */
export function LessonStageSkeleton({ label = "Chargement de la leçon" }: { label?: string }) {
  return (
    <div className="course-stage-skeleton" role="status" aria-busy="true" aria-label={label}>
      <div className="course-room-loading-lesson">
        <div className="course-room-loading-tabs" />
        <div className="course-room-loading-stage" />
        <div className="course-room-loading-title" />
      </div>
      <div className="course-room-loading-sections" />
      <div className="course-room-loading-panel" />
    </div>
  );
}
