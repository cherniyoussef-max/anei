export default function PublicRouteLoading() {
  return (
    <div className="public-route-loading" role="status" aria-live="polite" aria-label="Chargement de la page">
      <div className="public-route-loading-bar" aria-hidden="true" />
      <div className="v5-container public-route-loading-shell" aria-hidden="true">
        <span className="public-route-loading-kicker" />
        <strong className="public-route-loading-title" />
        <p className="public-route-loading-copy" />
        <div className="public-route-loading-grid">
          <span className="public-route-loading-card" />
          <span className="public-route-loading-card" />
          <span className="public-route-loading-card" />
        </div>
      </div>
    </div>
  );
}
