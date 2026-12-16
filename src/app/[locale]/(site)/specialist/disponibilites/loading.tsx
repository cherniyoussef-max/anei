import { SpaceListSkeleton } from "@/components/spaces/SpaceListSkeleton";

export default function SpecialistAvailabilityLoading() {
  return <SpaceListSkeleton rows={5} withFilterBar columns={1} />;
}
