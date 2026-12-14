export default function AdminAnalyticsLoading() {
  return (
    <div className="admin-page-skeleton" aria-busy="true" aria-label="Chargement des analyses">
      <span className="admin-page-skeleton-header" />
      <div className="admin-page-skeleton-kpis">
        <span />
        <span />
        <span />
        <span />
      </div>
      <span className="admin-page-skeleton-block" />
    </div>
  );
}
