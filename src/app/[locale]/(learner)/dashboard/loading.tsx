export default function StudentDashboardLoading() {
  return (
    <div className="student-dashboard-skeleton" aria-busy="true" aria-label="Chargement du tableau de bord">
      <div className="student-skeleton student-skeleton-heading" />
      <div className="student-skeleton h-20 rounded-2xl" />
      <div className="student-skeleton student-skeleton-continue" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="student-skeleton h-28 rounded-xl" />
        <div className="student-skeleton h-28 rounded-xl" />
        <div className="student-skeleton h-28 rounded-xl" />
        <div className="student-skeleton h-28 rounded-xl" />
      </div>
      <div className="student-skeleton-grid">
        <div className="student-skeleton student-skeleton-panel" />
        <div className="student-skeleton student-skeleton-panel" />
      </div>
      <div className="student-skeleton-grid">
        <div className="student-skeleton h-56 rounded-2xl" />
        <div className="student-skeleton h-56 rounded-2xl" />
      </div>
    </div>
  );
}
