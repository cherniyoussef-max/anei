import { Placeholder, RouteSkeleton } from "../../../RouteSkeleton";

export default function Loading() {
  return (
    <RouteSkeleton className="min-h-screen">
      <Placeholder className="mb-6 h-28 w-[34rem]" />
      <div className="space-y-3">
        {Array.from({ length: 5 }, (_, index) => <Placeholder key={index} className="h-24" />)}
      </div>
    </RouteSkeleton>
  );
}
