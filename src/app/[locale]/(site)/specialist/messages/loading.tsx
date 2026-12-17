import { SpaceListSkeleton } from "@/components/spaces/SpaceListSkeleton";

export default function SpecialistMessagesLoading() {
  return <SpaceListSkeleton rows={4} withFilterBar={false} columns={1} />;
}
