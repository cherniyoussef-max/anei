import type { ReactNode } from "react";

export function RouteSkeleton({ children, className }: { children: ReactNode; className: string }) {
  return (
    <div data-route-loading role="status" className={className}>
      <span className="sr-only route-loading-label">
        <span lang="fr">Chargement de la page…</span>
        <span lang="ar">جارٍ تحميل الصفحة…</span>
        <span lang="en">Loading page…</span>
      </span>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

export function Placeholder({ className }: { className: string }) {
  return <div className={`max-w-full rounded-lg bg-[#E2E8F0] motion-safe:animate-pulse ${className}`} />;
}
