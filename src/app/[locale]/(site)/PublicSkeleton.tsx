import { Placeholder, RouteSkeleton } from "../RouteSkeleton";

const container = "mx-auto max-w-7xl px-4 sm:px-6 lg:px-8";

export function HomeSkeleton() {
  return (
    <RouteSkeleton className="public-route-loading">
      <div className="prototype-home-hero">
        <div className="prototype-home-inner">
          <div className="prototype-home-copy-track space-y-6">
            <Placeholder className="h-32 w-full lg:h-44" />
            <Placeholder className="h-16 w-5/6" />
            <Placeholder className="h-12 w-52" />
          </div>
          <Placeholder className="prototype-home-media" />
        </div>
      </div>
    </RouteSkeleton>
  );
}

type Listing = "courses" | "resources" | "directory" | "news" | "webinars" | "search" | "contact" | "article" | "sitemap";

function Listing({ kind }: { kind: Listing }) {
  if (kind === "article") return <Placeholder className="mx-auto h-96 max-w-4xl" />;
  if (kind === "contact") return (
    <div className="grid items-start gap-6 min-[720px]:grid-cols-[1.8fr_1fr]">
      <Placeholder className="h-[32rem]" />
      <Placeholder className="h-72" />
    </div>
  );
  if (kind === "webinars") return (
    <div className="webinar-page-grid">
      <div className="space-y-5"><Placeholder className="h-52" /><Placeholder className="h-52" /></div>
      <Placeholder className="h-80" />
    </div>
  );
  if (kind === "news") return <Placeholder className="h-[26rem] min-[850px]:h-80" />;
  const grid = kind === "resources" ? "lg:grid-cols-2" : "md:grid-cols-2 lg:grid-cols-3";
  return (
    <div className={`grid grid-cols-1 gap-6 ${grid}`}>
      {Array.from({ length: kind === "resources" ? 4 : 6 }, (_, index) => (
        <Placeholder key={index} className={kind === "courses" ? "h-96" : "h-64"} />
      ))}
    </div>
  );
}

export function PublicSkeleton({ kind }: { kind: Listing }) {
  const filters = kind !== "article" && kind !== "contact" && kind !== "sitemap";
  return (
    <RouteSkeleton className="public-route-loading">
      <div className="subpage-hero-root border-b border-[var(--border-warm)] bg-white pt-8 pb-9 sm:pt-11 sm:pb-12">
        <div className={container}>
          <div className="mb-3.5 flex h-11 items-center"><Placeholder className="h-4 w-44" /></div>
          <Placeholder className="mb-3 h-4 w-32" />
          <Placeholder className={kind === "courses" ? "h-28 w-[23ch] md:h-32" : "h-[4.5rem] w-96 sm:h-11"} />
          <Placeholder className="mt-3 h-12 w-[58ch] md:h-6" />
          {kind === "search" && <Placeholder className="mt-5 h-12 w-[40rem]" />}
        </div>
      </div>
      <div className={`${container} space-y-6 py-6 sm:py-10`}>
        {filters && <Placeholder className="h-11 w-full sm:w-3/4" />}
        {kind === "courses" && <Placeholder className="h-16" />}
        <Listing kind={kind} />
      </div>
    </RouteSkeleton>
  );
}

export function PractitionerSkeleton() {
  return (
    <RouteSkeleton className="public-route-loading">
      <div className={`${container} space-y-6 pt-6 sm:pt-8`}>
        <Placeholder className="h-5 w-80" />
        <div className="grid gap-7 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-7"><Placeholder className="h-72" /><Placeholder className="h-48" /></div>
          <Placeholder className="h-96 lg:col-span-5" />
        </div>
      </div>
    </RouteSkeleton>
  );
}

export function ArticleSkeleton() {
  return (
    <RouteSkeleton className="public-route-loading">
      <div className="mx-auto max-w-4xl space-y-8 px-4 pt-8 sm:px-6 lg:px-8">
        <Placeholder className="h-5 w-48" />
        <Placeholder className="h-24" />
        <Placeholder className="h-14 w-5/6" />
        <Placeholder className="aspect-video" />
      </div>
    </RouteSkeleton>
  );
}

export function CourseSkeleton() {
  return (
    <RouteSkeleton className="public-route-loading prototype-course-detail">
      <div className="course-detail-hero">
        <div className="container course-detail-grid">
          <div className="course-detail-copy space-y-6">
            <Placeholder className="h-6 w-44" />
            <Placeholder className="h-28 w-11/12" />
            <Placeholder className="h-16 w-4/5" />
            <Placeholder className="h-11 w-60" />
          </div>
          <Placeholder className="enroll-card h-[28rem]" />
        </div>
      </div>
    </RouteSkeleton>
  );
}

export function WebinarSkeleton() {
  return (
    <RouteSkeleton className="public-route-loading">
      <div className="bg-[var(--brand-navy)] px-4 py-12">
        <div className="mx-auto max-w-[1140px] space-y-5">
          <Placeholder className="h-5 w-56" />
          <Placeholder className="h-24 w-3/4" />
          <Placeholder className="h-6 w-96" />
        </div>
      </div>
      <div className="mx-auto grid max-w-[1140px] gap-6 px-4 py-8 lg:grid-cols-[2fr_1fr]">
        <Placeholder className="h-80" /><Placeholder className="h-64" />
      </div>
    </RouteSkeleton>
  );
}

export function ConfirmationSkeleton() {
  return (
    <RouteSkeleton className="public-route-loading px-4 py-12 sm:py-16">
      <Placeholder className="mx-auto h-96 w-full max-w-xl" />
    </RouteSkeleton>
  );
}
