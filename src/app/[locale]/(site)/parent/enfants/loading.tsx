import { SpaceListSkeleton } from "@/components/spaces/SpaceListSkeleton";

export default function ParentChildrenLoading() {
  return <SpaceListSkeleton rows={3} withFilterBar={false} columns={1} />;
}
