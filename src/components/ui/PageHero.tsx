import type { ReactNode } from "react";
import Link from "next/link";

export type BreadcrumbItem = {
  label: string;
  href?: string;
};

export function PageHero({
  breadcrumbLabel = "Fil d’Ariane",
  eyebrow,
  title,
  description,
  breadcrumbs,
  children,
}: {
  breadcrumbLabel?: string;
  eyebrow?: string;
  title: string;
  description?: string;
  breadcrumbs?: BreadcrumbItem[];
  children?: ReactNode;
}) {
  return (
    <section className="subpage-hero-root relative overflow-hidden bg-white border-b border-[var(--border-warm)] pt-8 pb-9 sm:pt-11 sm:pb-12">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 subpage-hero-container relative z-10">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label={breadcrumbLabel} className="subpage-hero-breadcrumbs">
            <ol className="flex items-center gap-2 flex-wrap text-[13px] text-[var(--text-muted-warm)] mb-3.5">
              {breadcrumbs.map((crumb, idx) => (
                <li key={idx} className="flex items-center gap-2">
                  {idx > 0 && <span className="text-[var(--border-control)] text-[11px]" aria-hidden="true">/</span>}
                  {crumb.href ? (
                    <Link href={crumb.href} className="inline-flex min-h-[44px] items-center underline underline-offset-4 hover:text-[var(--brand-navy)] transition-colors">
                      {crumb.label}
                    </Link>
                  ) : (
                    <span className="text-[var(--brand-navy)] font-semibold" aria-current="page">{crumb.label}</span>
                  )}
                </li>
              ))}
            </ol>
          </nav>
        )}
        <div className="subpage-hero-copy">
          {eyebrow ? (
            <div className="inline-flex items-center gap-2.5 mb-3">
              <span className="w-6 h-[1.5px] bg-[var(--brand-gold-accent)] shrink-0" aria-hidden="true" />
              <span className="font-sans text-xs font-bold uppercase tracking-[0.09em] rtl:tracking-normal text-[var(--brand-gold-accent)]">{eyebrow}</span>
            </div>
          ) : null}
          <h1 className="font-sans font-bold text-[1.875rem] leading-[1.2] md:text-[2.5rem] md:leading-[1.12] tracking-[-0.02em] rtl:tracking-normal rtl:leading-[1.32] text-[var(--brand-navy)] max-w-[26ch]">
            {title}
          </h1>
          {description ? (
            <p className="text-[15.5px] sm:text-base text-[var(--text-secondary-warm)] leading-relaxed max-w-[64ch] mt-3 font-normal">
              {description}
            </p>
          ) : null}
          {children ? <div className="subpage-hero-actions mt-5 flex items-center gap-3 flex-wrap">{children}</div> : null}
        </div>
      </div>
    </section>
  );
}

