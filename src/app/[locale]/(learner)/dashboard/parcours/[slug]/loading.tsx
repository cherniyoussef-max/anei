import { Placeholder, RouteSkeleton } from "../../../../RouteSkeleton";

export default function Loading() {
  return (
    <RouteSkeleton className="min-h-screen">
      <Placeholder className="mb-6 h-11 w-44" />
      <Placeholder className="mb-6 h-80" />
      <Placeholder className="h-64" />
    </RouteSkeleton>
  );
}
