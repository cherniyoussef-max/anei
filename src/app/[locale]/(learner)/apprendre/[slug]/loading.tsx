import { LessonStageSkeleton } from "./stage-skeleton";
import "./course-room.css";

export default function CourseRoomLoading() {
  return (
    <div className="course-room course-room-loading" aria-busy="true" aria-label="Chargement de la formation">
      <div className="course-room-loading-hero" />
      <div className="course-workspace-grid course-room-loading-body">
        <LessonStageSkeleton />
        <div className="course-room-loading-programme" />
      </div>
    </div>
  );
}
