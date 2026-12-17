import { SpaceListSkeleton } from "@/components/spaces/SpaceListSkeleton";

export default function ParentMessagesLoading() {
  return <SpaceListSkeleton rows={4} withFilterBar={false} columns={1} />;
}
