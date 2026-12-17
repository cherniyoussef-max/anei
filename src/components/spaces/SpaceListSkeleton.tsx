export function SpaceListSkeleton({
  rows = 4,
  withFilterBar = true,
  columns = 1,
}: {
  rows?: number;
  withFilterBar?: boolean;
  columns?: 1 | 2;
}) {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Chargement">
      <div className="space-y-2 border-b border-[#DFE5EE] pb-4">
        <div className="h-3 w-28 rounded bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
        <div className="h-7 w-60 max-w-full rounded-[8px] bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
        <div className="h-4 w-96 max-w-full rounded bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
      </div>

      {withFilterBar ? (
        <div className="flex flex-wrap items-center gap-3">
          <div className="h-11 w-64 max-w-full rounded-[8px] bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
          <div className="h-11 w-48 max-w-full rounded-[8px] bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
        </div>
      ) : null}

      <div className={columns === 2 ? "grid grid-cols-1 gap-4 md:grid-cols-2" : "space-y-3"}>
        {Array.from({ length: rows }).map((_, idx) => (
          <div
            key={idx}
            className="flex items-center gap-4 rounded-[12px] border border-[#DFE5EE] bg-white p-4"
          >
            <div className="h-12 w-12 shrink-0 rounded-[10px] bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-4 w-48 max-w-full rounded bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
              <div className="h-3 w-72 max-w-full rounded bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
            </div>
            <div className="hidden sm:block h-10 w-24 shrink-0 rounded-[8px] bg-[#E2E8F0] animate-pulse motion-reduce:animate-none" />
          </div>
        ))}
      </div>
    </div>
  );
}
