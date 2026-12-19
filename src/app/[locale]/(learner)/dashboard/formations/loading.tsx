export default function LoadingCourses() {
  return (
    <div className="learner-page space-y-5" aria-busy="true" aria-label="Chargement des formations">
      <span className="student-skeleton learner-skeleton-title" />
      <div className="student-skeleton min-h-96 rounded-xl md:min-h-64" />
      <div className="student-skeleton min-h-11 max-w-md rounded-lg" />
      <div className="learner-skeleton-grid">
        <span className="student-skeleton" />
        <span className="student-skeleton" />
      </div>
    </div>
  );
}
