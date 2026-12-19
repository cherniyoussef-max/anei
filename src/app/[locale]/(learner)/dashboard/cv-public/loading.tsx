import { Placeholder, RouteSkeleton } from "../../../RouteSkeleton";

export default function Loading() {
  return (
    <RouteSkeleton className="min-h-screen">
      <Placeholder className="mb-6 h-28 w-[34rem]" />
      <div className="grid gap-6 xl:grid-cols-12">
        <div className="space-y-6 xl:col-span-7">
          <Placeholder className="h-64" />
          <Placeholder className="h-52" />
        </div>
        <Placeholder className="h-[32rem] xl:col-span-5" />
      </div>
    </RouteSkeleton>
  );
}
