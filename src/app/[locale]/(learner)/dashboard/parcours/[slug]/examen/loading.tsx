import { Placeholder, RouteSkeleton } from "../../../../../RouteSkeleton";

export default function Loading() {
  return (
    <RouteSkeleton className="course-assessment-room">
      <Placeholder className="mb-6 h-11 w-64" />
      <Placeholder className="mb-5 h-28" />
      <Placeholder className="h-80" />
    </RouteSkeleton>
  );
}
