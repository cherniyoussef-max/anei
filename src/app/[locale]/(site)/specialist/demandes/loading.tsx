import { SpaceListSkeleton } from "@/components/spaces/SpaceListSkeleton";

export default function SpecialistRequestsLoading() {
  return <SpaceListSkeleton rows={4} withFilterBar columns={1} />;
}
