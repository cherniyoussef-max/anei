import { SpaceListSkeleton } from "@/components/spaces/SpaceListSkeleton";

export default function ParentSpecialistsLoading() {
  return <SpaceListSkeleton rows={6} withFilterBar columns={2} />;
}
