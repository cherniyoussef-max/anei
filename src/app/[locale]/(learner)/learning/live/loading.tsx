import { SpaceListSkeleton } from "@/components/spaces/SpaceListSkeleton";

export default function LearnerLiveLoading() {
  return <SpaceListSkeleton rows={4} withFilterBar={false} columns={2} />;
}
