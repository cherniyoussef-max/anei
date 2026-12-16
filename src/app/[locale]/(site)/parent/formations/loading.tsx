import { SpaceListSkeleton } from "@/components/spaces/SpaceListSkeleton";

export default function ParentFormationsLoading() {
  return <SpaceListSkeleton rows={6} withFilterBar columns={2} />;
}
