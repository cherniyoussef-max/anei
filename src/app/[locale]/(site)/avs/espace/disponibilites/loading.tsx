import { SpaceListSkeleton } from "@/components/spaces/SpaceListSkeleton";

export default function AvsAvailabilityLoading() {
  return <SpaceListSkeleton rows={5} withFilterBar columns={1} />;
}
